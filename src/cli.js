#!/usr/bin/env node
// 使い方: node src/cli.js <入金明細.csv> <請求一覧.csv> [--json]
// 入金明細: name,amount[,date]   請求一覧: id,name,kana,amount
import { readFileSync } from 'node:fs';
import { reconcile } from './nayose.js';

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const [payPath, invPath, ...flags] = process.argv.slice(2);
if (!payPath || !invPath) {
  console.error('使い方: node src/cli.js <入金明細.csv> <請求一覧.csv> [--json]');
  process.exit(1);
}
const payments = parseCsv(readFileSync(payPath, 'utf8')).map((r, i) => ({ id: r.id || `P${i + 1}`, name: r.name, amount: Number(String(r.amount).replace(/[,円]/g, '')), date: r.date }));
const invoices = parseCsv(readFileSync(invPath, 'utf8')).map((r) => ({ id: r.id, name: r.name, kana: r.kana || undefined, amount: Number(String(r.amount).replace(/[,円]/g, '')) }));
const r = reconcile(payments, invoices);

if (flags.includes('--json')) {
  console.log(JSON.stringify(r, null, 2));
} else {
  const w = (s, n) => { const t = String(s ?? ''); const width = [...t].reduce((a, ch) => a + (/[\x00-\x7F\uFF61-\uFF9F]/.test(ch) ? 1 : 2), 0); return t + ' '.repeat(Math.max(0, n - width)); };
  const yen = (n) => (n == null ? '' : n.toLocaleString('ja-JP'));
  console.log('入金明細');
  for (const p of r.payments) {
    const mark = p.needs_check ? '要確認' : '';
    const diff = p.diff ? `（差 ${p.diff > 0 ? '+' : ''}${yen(p.diff)}）` : '';
    console.log(`  ${w(p.name, 24)}${w(yen(p.amount), 10)}→ ${w(p.result, 28)}${w(p.invoice_ids.join(' + '), 20)}${w(mark, 7)}${diff}`);
  }
  console.log('\n未入金');
  for (const iv of r.invoices.filter((x) => x.status === '未入金')) console.log(`  ${w(iv.invoice_id, 10)}${w(iv.name, 24)}${yen(iv.amount)}`);
  console.log(`\n${r.summary.payments}件中 ${r.summary.matched}件を消込 / 要確認 ${r.summary.needs_check}件 / 未入金 ${r.summary.unpaid_invoices}件`);
}
