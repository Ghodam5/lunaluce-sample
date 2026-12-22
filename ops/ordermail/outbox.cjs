'use strict';
// 送る前の確認・一括送信・二重送信の防止。送る手段（transport）は外から渡す。本番の送信は作っていない。
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { context, render, oneLine } = require('./template.cjs');

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// どこにも届かない、試験用に決められた名前。
const RESERVED = /@(example\.(com|net|org)|([A-Za-z0-9-]+\.)*(test|invalid|example))$/i;
const isTestAddress = (to, config) => RESERVED.test(to) || config.testRecipients.includes(to);

function createOutbox({ file, config, templates, transport, now = () => new Date().toISOString() }) {
  if (!['preview', 'test'].includes(config.mode)) throw new Error('本番の送信はまだつないでいません（mode は preview か test）');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS mails ('
    + 'key TEXT PRIMARY KEY, scene TEXT NOT NULL, order_id TEXT NOT NULL, tracking TEXT NOT NULL, '
    + 'recipient TEXT NOT NULL, subject TEXT NOT NULL, state TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL) STRICT');
  const find = db.prepare('SELECT * FROM mails WHERE key = ?');
  // 失敗がはっきりしたものだけ取り直せる。送信中・送信済み・不明は取れない。
  const reserve = db.prepare("INSERT INTO mails VALUES (?,?,?,?,?,?,'送信中',?,?,'') ON CONFLICT(key) DO UPDATE SET "
    + "tracking=excluded.tracking, recipient=excluded.recipient, subject=excluded.subject, state='送信中', by=excluded.by, at=excluded.at, note='' WHERE mails.state='失敗'");
  const finish = db.prepare('UPDATE mails SET state = ?, note = ?, at = ? WHERE key = ?');

  // 一部発送の設定を途中で変えても、同じ発送を二度知らせないようにする。
  const sibling = db.prepare("SELECT 1 FROM mails WHERE scene = 'shipped' AND order_id = ? AND key <> ? AND state <> '失敗' AND (? OR key LIKE '%:all')");

  function prepare(job) {
    const { order, key, scene } = job;
    const block = (reason) => ({ key, blocked: reason });
    if (!config.channels.includes(order.channel)) return block('この販路にはこのメールを送らない');
    if (order.cancelled || order.hold) return block('キャンセルか保留の注文');
    const tracking = (job.parcel?.tracking || []).join(',');
    const prior = find.get(key);
    if (prior && prior.state !== '失敗') {
      if (prior.tracking !== tracking) return block('送ったあとで伝票番号が変わった（人が確認）');
      return { key, skipped: prior.state === '送信済み' ? '送信済み' : `${prior.state}（人が確認）` };
    }
    if (scene === 'shipped' && sibling.get(order.id, key, key.endsWith(':all') ? 1 : 0)) return block('一部発送の設定を変える前に送ったメールがある（人が確認）');
    const to = String(order.buyer?.email ?? '');
    if (!ADDRESS.test(to)) return block('メールアドレスがないか、形が違う');
    let mail;
    try {
      mail = render(templates[scene], context(job, config));
    } catch (error) {
      return block(error.message);
    }
    if (mail.missing.length) return block(`差し込む中身がない: ${mail.missing.join('、')}`);
    // 予定日に不安がある注文は、人が見るまで出せない。下書きには日付が入らない。
    if (job.estimate?.staff.length) return { ...block(`スタッフ確認: ${job.estimate.staff.join('、')}`), staff: true, draft: { to, subject: mail.subject, body: mail.body } };
    return { key, scene, orderId: order.id, tracking, mail: { from: config.from, replyTo: config.replyTo, to, subject: mail.subject, body: mail.body } };
  }

  // 「送る前の確認」の中身。token は、見せた宛先と本文そのものの指紋。
  function preview(jobs) {
    const all = [...new Map(jobs.map((j) => [j.key, j])).values()].map(prepare);
    const ready = all.filter((p) => p.mail);
    return {
      token: createHash('sha256').update(JSON.stringify(ready.map((p) => [p.key, p.mail]))).digest('hex'),
      count: ready.length, ready,
      blocked: all.filter((p) => p.blocked), skipped: all.filter((p) => p.skipped),
    };
  }

  async function deliver(item, by) {
    const { key, mail } = item;
    if (config.mode === 'preview') return { key, state: '見本のみ（送っていない）', mail };
    if (!isTestAddress(mail.to, config)) return { key, state: '止めた（試験用でない宛先）' };
    if (!reserve.run(key, item.scene, item.orderId, item.tracking, mail.to, mail.subject, by, now()).changes) return { key, state: '送らなかった（ほかで送信中か送信済み）' };
    try {
      await transport(mail);
    } catch (error) {
      // 相手がはっきり断ったときだけ「失敗」。時間切れなどは届いたかもしれないので、勝手に送り直さない。
      const state = error.definite ? '失敗' : '不明';
      finish.run(state, oneLine(error.message).slice(0, 200), now(), key);
      return { key, state };
    }
    finish.run('送信済み', '', now(), key);
    return { key, state: '送信済み' };
  }

  async function send(jobs, token, by) {
    const current = preview(jobs);
    if (current.token !== token) throw new Error('確認したあとで中身が変わりました。もう一度確認してください');
    const results = [];
    for (const item of current.ready) results.push(await deliver(item, by));
    return results;
  }

  // 自動で出すのは、設定がオンの場面で、autoSince より後に記録された番号だけ（昔の注文にまとめて出さないため）。
  async function runAuto(jobs) {
    const since = config.autoSince;
    const fresh = (job) => config.auto[job.scene] && since && job.recordedAt && Date.parse(job.recordedAt) >= Date.parse(since);
    const current = preview(jobs.filter(fresh));
    const results = [];
    for (const item of current.ready) results.push(await deliver(item, '自動'));
    return { results, blocked: current.blocked, waiting: jobs.filter((j) => !fresh(j)).map((j) => j.key) };
  }

  // 自分に試しで送る。記録しないので、本番の「送信済み」にはならない。
  async function testSend(job, address) {
    if (!ADDRESS.test(address) || !isTestAddress(address, config)) throw new Error('試し送りの宛先は、設定に登録した試験用アドレスだけ');
    const item = prepare({ ...job, key: `test:${job.key}` });
    if (!item.mail) throw new Error(item.blocked);
    const mail = { ...item.mail, to: address, subject: `【試し送り】${item.mail.subject}` };
    if (config.mode === 'test') await transport(mail);
    return mail;
  }

  // 「不明」「送信中」で残ったものを、人が確かめて片づける。
  function resolve(key, result, by) {
    const row = find.get(key);
    if (!row || !['不明', '送信中'].includes(row.state)) throw new Error('確認待ちのメールではありません');
    if (!['送信済み', '失敗'].includes(result)) throw new Error('結果は 送信済み か 失敗');
    finish.run(result, `${by}が確認`, now(), key);
  }

  const history = () => db.prepare('SELECT * FROM mails ORDER BY at, key').all();
  return { prepare, preview, send, runAuto, testSend, resolve, history, close: () => db.close() };
}

module.exports = { createOutbox };
