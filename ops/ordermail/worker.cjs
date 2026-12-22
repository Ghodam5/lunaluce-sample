'use strict';
// 数分おきに伝票台帳を読み、新しい番号の発送メールを作る。
// 単体で動かすと preview 専用：送らず、1通ずつ out/ に .eml を作る（同じ便は作り直さない）。
const fs = require('node:fs');
const path = require('node:path');
const { createOutbox } = require('./outbox.cjs');
const { sendSaved } = require('./ledger.cjs');
const { toEml } = require('./eml.cjs');

// 前の回が終わってから次を待つので重ならない。1回失敗しても止まらない。
function startPolling(run, everyMs, report) {
  let timer = null;
  let stopped = false;
  const tick = async () => {
    try {
      report(null, await run());
    } catch (error) {
      report(error);
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  const first = tick();
  return { first, stop: () => { stopped = true; clearTimeout(timer); } };
}

// 見本を1通だけ作る。すでにあれば何もしない。
function saveDrafts(results, dir) {
  fs.mkdirSync(dir, { recursive: true });
  return results.filter(({ key, mail }) => {
    if (!mail) return false;
    try {
      fs.writeFileSync(path.join(dir, `${key.replace(/:/g, '-')}.eml`), toEml(mail), { flag: 'wx' });
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
  }).map((r) => r.key);
}

// load() は毎回 { orders, plans, confirmed } を返す（本番の受注からの受け渡しはまだない）。
function previewRun({ file, site, load, config, dir, templates = require('./templates.json') }) {
  if (config.mode !== 'preview') throw new Error('このまま動かせるのは preview だけです');
  return async () => {
    const outbox = createOutbox({ file: ':memory:', config, templates, transport: null });
    try {
      const { results, blocked, held, waiting, unconfirmed } = await sendSaved({ file, site, ...await load(), outbox, config });
      return { created: saveDrafts(results, dir), blocked, held, waiting, unconfirmed };
    } finally { outbox.close(); }
  };
}

module.exports = { startPolling, saveDrafts, previewRun };

if (require.main === module) {
  const [file, site, input] = process.argv.slice(2);
  if (!input) {
    console.error('使い方: node worker.cjs <台帳のファイル> <受注元> <注文と便のJSON>');
    process.exit(1);
  }
  const config = require('./config.json');
  if (!(config.pollMinutes >= 1)) throw new Error('pollMinutes は1以上');
  if (!config.autoSince) console.warn('autoSince が空なので、発送メールは作られません');
  const run = previewRun({ file, site, config, dir: path.join(__dirname, 'out'), load: () => JSON.parse(fs.readFileSync(input, 'utf8')) });
  // 同じ保留を毎回は出さない。
  let last = '';
  startPolling(run, config.pollMinutes * 60_000, (error, result) => {
    const text = error ? `読めなかった: ${error.message}`
      : JSON.stringify({ 作った: result.created, 出せない: result.blocked, 保留: result.held.map((h) => h.reason), 開始前: result.waiting.length, 出荷の確定待ち: result.unconfirmed.length });
    if (text !== last) console.log(new Date().toISOString(), text);
    last = text;
  });
}
