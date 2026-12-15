'use strict';
// 管理者がVPSの読み取り専用MySQL結果から明細IDを移行する。顧客データは表示しない。
// node migrate-print-assignments.js assignments.json edits.json source.jsonl 56-label-sheet.js [--apply]
// source.jsonl: 1行1明細の {number, orderId, sourceSite, id, quantity, options}
// 元の制作内容と完全一致している明細だけを対応付ける。推測せず不一致なら全件中止。
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const sourceSite = 'methodic-ivory-capybara-47.hostingersite.com';
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function makePlan(assignments, edits, rows, printSheetLines) {
  const byNumber = new Map();
  for (const row of rows) {
    if (row.sourceSite !== sourceSite) continue;
    const key = row.number;
    if (!byNumber.has(key)) byNumber.set(key, new Map());
    const groups = byNumber.get(key), lines = groups.get(row.orderId) || [];
    const options = typeof row.options === 'string' ? JSON.parse(row.options) : row.options;
    lines.push({ id: row.id, quantity: row.quantity, options, personalization: options?.['名入れのお名前'] || '' });
    groups.set(row.orderId, lines);
  }
  const output = structuredClone(assignments);
  let active = 0, migrated = 0, already = 0, blocked = 0;
  const signature = line => JSON.stringify({ quantity: line.quantity, parts: line.parts });
  for (const [number, record] of Object.entries(assignments)) {
    if (!record.worker) continue;
    active++;
    const groups = byNumber.get(number);
    if (!groups || groups.size !== 1 || record.order?.number !== number ||
        !Array.isArray(record.order.lines)) { blocked++; continue; }
    const lines = [...groups.values()][0];
    if (lines.some(line => typeof line.id !== 'string' || !idPattern.test(line.id)) ||
        new Set(lines.map(line => line.id)).size !== lines.length || lines.length !== record.order.lines.length) {
      blocked++; continue;
    }
    const baseline = printSheetLines([{ lines }], { original: true });
    if (Array.isArray(record.lineIds)) {
      const valid = record.lineIds.length === lines.length &&
        new Set(record.lineIds).size === lines.length && record.lineIds.every((id,i) => {
          const j = lines.findIndex(line => line.id === id);
          return j >= 0 && signature(record.order.lines[i]) === signature(baseline[j]);
        });
      if (valid) already++; else blocked++;
      continue;
    }
    // 過去の修正がある場合、元の未修正状態を証明できる場合でも人による確認を優先。
    if (edits[number]?.order) { blocked++; continue; }
    const unused = new Set(lines.map((_, i) => i));
    const ids = [];
    for (const old of record.order.lines) {
      const choices = [...unused].filter(i => signature(baseline[i]) === signature(old));
      // 内容が同じ明細でも、対応する明細IDを一意に復元できない場合は拒否。
      if (choices.length !== 1) break;
      const i = choices[0]; unused.delete(i); ids.push(lines[i].id);
    }
    if (ids.length !== lines.length) { blocked++; continue; }
    output[number].lineIds = ids;
    output[number].revision = randomUUID();
    migrated++;
  }
  return { summary: { active, migrated, already, blocked }, output };
}
function main(args) {
  const [assignmentPath, editsPath, sourcePath, labelPath, flag] = args;
  if (!assignmentPath || !editsPath || !sourcePath || !labelPath || (flag && flag !== '--apply')) throw Error('invalid arguments');
  const raw = fs.readFileSync(assignmentPath, 'utf8'), editsRaw = fs.readFileSync(editsPath, 'utf8');
  const rows = fs.readFileSync(sourcePath, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(labelPath, 'utf8'), ctx, {timeout: 5000});
  const { summary, output } = makePlan(JSON.parse(raw), JSON.parse(editsRaw), rows, ctx.printSheetLines);
  console.log(JSON.stringify(summary));
  if (summary.blocked) { process.exitCode = 2; return; }
  if (flag === '--apply' && summary.migrated) {
    // 本番適用は対象サービスの書き込みが止まっている間に行う。
    if (fs.readFileSync(assignmentPath,'utf8') !== raw || fs.readFileSync(editsPath,'utf8') !== editsRaw) throw Error('assignment changed');
    const backup = assignmentPath + '.before-line-ids-' + new Date().toISOString().replace(/[:.]/g,'-');
    fs.writeFileSync(backup, raw, { mode: 0o600, flag: 'wx' });
    const tmp = path.join(path.dirname(assignmentPath), '.print-assignments-' + randomUUID());
    fs.writeFileSync(tmp, JSON.stringify(output), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, assignmentPath);
  }
}
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch { console.error('移行を中止しました。入力ファイルと形式を確認してください。'); process.exitCode = 1; }
}
module.exports = { makePlan };
