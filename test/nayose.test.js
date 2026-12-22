import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nameKey, matchName, reconcile, similarity } from '../src/nayose.js';

test('法人格・半角カナ・小書き文字の差を吸収する', () => {
  const a = nameKey('カ）ヤマダシヨウジ').key;
  const b = nameKey('ﾔﾏﾀﾞｼｮｳｼﾞ(ｶ').key;
  const c = nameKey('やまだしょうじ株式会社 御中').key;
  assert.equal(a, 'ヤマダシヨウジ');
  assert.equal(b, a);
  assert.equal(c, a);
});

test('漢字の法人格表記と記号', () => {
  assert.equal(nameKey('（株）ABCソリューションズ').key, nameKey('ＡＢＣソリューションズ株式会社').key);
  assert.equal(nameKey('合同会社 サクラ・デザイン').key, 'サクラデザイン');
});

test('長音とハイフンのゆれ', () => {
  assert.equal(nameKey('スーパーマーケット').key, nameKey('ス-パ-マ-ケツト').key);
});

test('カナの振込名義をフリガナ付きの顧客と照合する', () => {
  const r = matchName('ﾀﾅｶ ｺｳﾑﾃﾝ', [
    { id: 1, name: '田中工務店', kana: 'タナカコウムテン' },
    { id: 2, name: '中田工業', kana: 'ナカタコウギョウ' },
  ]);
  assert.equal(r.results[0].id, 1);
  assert.equal(r.results[0].score, 1);
});

test('フリガナがないときはヒントを返す', () => {
  const r = matchName('ﾀﾅｶ ｺｳﾑﾃﾝ', [{ id: 1, name: '田中工務店' }]);
  assert.ok(r.hint);
});

test('類似度は0〜1', () => {
  assert.equal(similarity('アイウ', 'アイウ'), 1);
  assert.ok(similarity('ヤマダ', 'ヤマモト') < 0.7);
});

test('入金消込: 完全一致・手数料差引・まとめ払い・未入金・該当なし', () => {
  const invoices = [
    { id: 'INV-001', name: '山田商事株式会社', kana: 'ヤマダショウジ', amount: 55000 },
    { id: 'INV-002', name: '有限会社 佐藤建設', kana: 'サトウケンセツ', amount: 132000 },
    { id: 'INV-003', name: '鈴木デザイン事務所', kana: 'スズキデザインジムショ', amount: 22000 },
    { id: 'INV-004', name: '鈴木デザイン事務所', kana: 'スズキデザインジムショ', amount: 33000 },
    { id: 'INV-005', name: '高橋商店', kana: 'タカハシショウテン', amount: 8800 },
  ];
  const payments = [
    { id: 'P1', name: 'カ）ヤマダシヨウジ', amount: 55000 },
    { id: 'P2', name: 'ﾕ)ｻﾄｳｹﾝｾﾂ', amount: 131340 },
    { id: 'P3', name: 'スズキデザインジムシヨ', amount: 55000 },
    { id: 'P4', name: 'ワタナベ タロウ', amount: 10000 },
  ];
  const r = reconcile(payments, invoices);
  const byP = Object.fromEntries(r.payments.map((p) => [p.payment_id, p]));
  assert.equal(byP.P1.result, '入金済');
  assert.equal(byP.P2.result, '入金済（振込手数料の差引）');
  assert.equal(byP.P2.diff, -660);
  assert.equal(byP.P3.result, '入金済（2件まとめ払い）');
  assert.deepEqual(byP.P3.invoice_ids.sort(), ['INV-003', 'INV-004']);
  assert.equal(byP.P4.result, '該当なし');
  const unpaid = r.invoices.filter((i) => i.status === '未入金').map((i) => i.invoice_id);
  assert.deepEqual(unpaid, ['INV-005']);
});

test('MCP stdio: initialize → tools/list → tools/call', async () => {
  const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const p = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  let buf = '';
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const w = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  w({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  w({ jsonrpc: '2.0', method: 'notifications/initialized' });
  w({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  w({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'normalize_name', arguments: { names: ['ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ'] } } });
  w({ jsonrpc: '2.0', id: 4, method: 'nope' });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), 3000); const iv = setInterval(() => { if (lines.length >= 4) { clearInterval(iv); clearTimeout(t); res(); } }, 20); });
  p.kill();
  assert.equal(lines[0].result.serverInfo.name, 'nayose-mcp');
  assert.equal(lines[1].result.tools.length, 3);
  assert.equal(JSON.parse(lines[2].result.content[0].text)[0].key, 'ヤマダシヨウジ');
  assert.equal(lines[3].error.code, -32601);
});
