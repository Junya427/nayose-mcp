#!/usr/bin/env node
// nayose-mcp: 日本語の名寄せ・入金消込を行う MCP サーバー（stdio / 依存ゼロ）
import { createInterface } from 'node:readline';
import { nameKey, normalizeDisplay, matchName, reconcile } from './nayose.js';

const SERVER_INFO = { name: 'nayose-mcp', version: '0.1.0' };
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const candidateSchema = {
  type: 'object',
  properties: { id: { type: ['string', 'number'] }, name: { type: 'string' }, kana: { type: 'string', description: 'フリガナ（あると振込名義との照合精度が上がる）' } },
  required: ['name'],
};

const TOOLS = [
  {
    name: 'normalize_name',
    description: '会社名・振込名義・人名を照合用に正規化する。全角半角、ひらがな/カタカナ、小書き文字（ｼﾖｳｼﾞ/ショウジ）、長音、法人格（株式会社/(株)/カ)/（カ）、敬称（様・御中）の差を吸収したキーを返す。',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' } } }, required: ['names'] },
  },
  {
    name: 'match_name',
    description: '1つの名前を候補リストと照合し、似ている順にスコア（0〜1）付きで返す。顧客マスタからの名寄せ、重複チェックに使う。',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, candidates: { type: 'array', items: candidateSchema }, limit: { type: 'integer', default: 5 } },
      required: ['query', 'candidates'],
    },
  },
  {
    name: 'reconcile_payments',
    description: '入金明細と請求一覧を突き合わせる（入金消込）。振込名義の表記ゆれ、振込手数料の差引、複数請求のまとめ払い、金額ちがいを判定し、要確認のものに印を付ける。',
    inputSchema: {
      type: 'object',
      properties: {
        payments: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, amount: { type: 'number' }, date: { type: 'string' } }, required: ['name', 'amount'] } },
        invoices: { type: 'array', items: { type: 'object', properties: { id: { type: ['string', 'number'] }, name: { type: 'string' }, kana: { type: 'string' }, amount: { type: 'number' } }, required: ['id', 'name', 'amount'] } },
        name_threshold: { type: 'number', default: 0.72 },
      },
      required: ['payments', 'invoices'],
    },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case 'normalize_name':
      return (args.names || []).map((n) => ({ input: n, display: normalizeDisplay(n), ...nameKey(n) }));
    case 'match_name':
      return matchName(args.query, args.candidates, { limit: args.limit ?? 5 });
    case 'reconcile_payments':
      return reconcile(args.payments, args.invoices, { nameThreshold: args.name_threshold ?? 0.72 });
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

function handle(msg) {
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize': {
      const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      return { protocolVersion: v, capabilities: { tools: {} }, serverInfo: SERVER_INFO };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call': {
      try {
        const data = callTool(params?.name, params?.arguments);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: Array.isArray(data) ? { items: data } : data };
      } catch (e) {
        if (e.code === -32602) throw e;
        return { content: [{ type: 'text', text: `エラー: ${e.message}` }], isError: true };
      }
    }
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (msg.id === undefined) return; // notification
  try {
    send({ jsonrpc: '2.0', id: msg.id, result: handle(msg) });
  } catch (e) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: e.code || -32603, message: e.message } });
  }
});
