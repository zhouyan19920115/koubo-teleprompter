#!/usr/bin/env node
/**
 * 提词器 · MCP 服务（stdio）
 *
 * 目录内三个文件就是全部依赖：index.js（本文件）、teleprompter-bridge.mjs、口播提词器.html。
 * 零 npm 依赖，Node ≥ 18。
 *
 * 一个进程两件事：
 *   1) 对 agent 说话（MCP over stdio）—— 给它 read_doc / read_file / push_draft 三个工具
 *   2) 顺手把网页用的本机桥拉起来（teleprompter-bridge.mjs），都连上了才叫「一键」
 *
 * 装法：由 DSH bundle 直接 spawn，用户不需要开任何命令行。
 */
import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = path.join(ROOT, 'teleprompter-bridge.mjs');
const PORT_START = Number(process.env.TP_PORT || 8791);
const PORTS = Array.from({ length: 8 }, (_, i) => PORT_START + i);

let BASE = '';
let bridgeChild = null;
let ensurePromise = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(base) {
  try {
    const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(800) });
    const j = await r.json();
    return !!(j && j.ok && j.bridge);
  } catch (e) {
    return false;
  }
}

async function findRunning() {
  for (const p of PORTS) {
    const base = 'http://127.0.0.1:' + p;
    if (await probe(base)) return base;
  }
  return '';
}

/** 保证本机桥在跑：已有就复用，没有就拉起来 */
function ensureBridge() {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const running = await findRunning();
    if (running) { BASE = running; return BASE; }

    try {
      bridgeChild = spawn(process.execPath, [BRIDGE, '--no-open'], {
        cwd: ROOT,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true
      });
      bridgeChild.stderr.on('data', (d) => {
        process.stderr.write('[bridge] ' + String(d));
      });
      bridgeChild.on('exit', () => { bridgeChild = null; ensurePromise = null; });
    } catch (e) {
      process.stderr.write('[mcp] 启动本机桥失败: ' + e.message + '\n');
    }

    for (let i = 0; i < 40; i++) {
      await sleep(250);
      const again = await findRunning();
      if (again) { BASE = again; return BASE; }
    }
    BASE = '';
    return '';
  })();
  return ensurePromise;
}

async function callBridge(pathname, body) {
  const base = await ensureBridge();
  if (!base) throw new Error('本机桥没起来（teleprompter-bridge.mjs 启动失败）');
  const opt = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {};
  const r = await fetch(base + pathname, { ...opt, signal: AbortSignal.timeout(120000) });
  return await r.json();
}

function prompterUrl() {
  return (BASE || 'http://127.0.0.1:' + PORT_START) + '/';
}

/* ---------------- MCP 工具 ---------------- */

const TOOLS = [
  {
    name: 'read_doc',
    description: '把一个在线文档链接读成纯文本稿子（飞书文档；需要先授权，未授权时会返回 need_auth 和授权链接）。返回稿子正文 + 字数。',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: '文档链接，如 https://xxx.feishu.cn/docx/...' } },
      required: ['url']
    }
  },
  {
    name: 'read_article',
    description: '读公开网页/公众号文章成纯文本（不需要授权）。微信公众号文章用 mp.weixin.qq.com 链接。',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: '公开网页或公众号文章链接' } },
      required: ['url']
    }
  },
  {
    name: 'read_file',
    description: '读本地文件成纯文本稿子，支持 .docx / .md / .txt（.docx 不需要装 Office）。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: '绝对路径，如 D:\\稿子\\口播稿.docx' } },
      required: ['path']
    }
  },
  {
    name: 'push_draft',
    description: '把一段稿子推进提词器：写进本机桥的共享稿，用户在浏览器里打开提词器就能看到（手机同理）。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '稿子正文，一段一行' },
        title: { type: 'string', description: '可选标题' }
      },
      required: ['text']
    }
  },
  {
    name: 'open_prompter',
    description: '在默认浏览器里打开提词器页面（并确保本机桥在运行）。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'feishu_auth',
    description: '生成飞书扫码授权二维码（只在确实需要读飞书文档时用）。返回授权链接和一个本机 PNG 路径；用户扫码后必须再调用 feishu_auth_finish 完成。',
    inputSchema: {
      type: 'object',
      properties: { save_png: { type: 'string', description: '可选：把二维码存到这个路径，默认存在插件目录下的「飞书授权二维码.png」' } }
    }
  },
  {
    name: 'feishu_auth_finish',
    description: '用户扫码完成后调用，把授权落地（最多等 90 秒）。成功后可重新调用 read_doc。',
    inputSchema: { type: 'object', properties: {} }
  }
];

function asText(s) {
  return { content: [{ type: 'text', text: String(s) }] };
}
function asError(s) {
  return { content: [{ type: 'text', text: String(s) }], isError: true };
}

async function runTool(name, args) {
  args = args || {};
  if (name === 'read_doc') {
    if (!args.url) return asError('缺少参数 url');
    const j = await callBridge('/api/import', { kind: 'url', value: args.url });
    if (!j.ok) {
      const needAuth = /授权|auth|token|permission/i.test(String(j.error || ''));
      return asError(JSON.stringify({ ok: false, error: j.error, hint: j.hint, need_auth: needAuth }, null, 2));
    }
    return asText(`[ok] ${j.title || '在线文档'} · ${j.chars} 字\n---\n${j.text}`);
  }

  if (name === 'read_article') {
    if (!args.url) return asError('缺少参数 url');
    const j = await callBridge('/api/import', { kind: 'url', value: args.url });
    if (!j.ok) return asError(JSON.stringify({ ok: false, error: j.error, hint: j.hint }, null, 2));
    return asText(`[ok] ${j.title || j.url} · ${j.chars} 字\n---\n${j.text}`);
  }

  if (name === 'read_file') {
    if (!args.path) return asError('缺少参数 path');
    const j = await callBridge('/api/import', { kind: 'path', value: args.path });
    if (!j.ok) return asError(JSON.stringify({ ok: false, error: j.error, hint: j.hint }, null, 2));
    return asText(`[ok] ${j.title} · ${j.chars} 字\n---\n${j.text}`);
  }

  if (name === 'push_draft') {
    if (!args.text) return asError('缺少参数 text');
    const j = await callBridge('/api/share', { text: args.text, title: args.title || '' });
    if (!j.ok) return asError(JSON.stringify(j));
    const j2 = await callBridge('/api/health');
    return asText('已推进提词器：' + prompterUrl() +
      (j2 && j2.lan ? '（手机：http://' + j2.lan + ':' + new URL(prompterUrl()).port + '/）' : '') +
      '\n字数：' + j.chars);
  }

  if (name === 'open_prompter') {
    const base = await ensureBridge();
    if (!base) return asError('本机桥没起来');
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', prompterUrl()], { windowsHide: true }, () => {});
    return asText('已打开：' + prompterUrl());
  }

  if (name === 'feishu_auth') {
    const j = await callBridge('/api/auth/start');
    if (!j.ok) return asError(JSON.stringify(j));
    let png = args.save_png || path.join(ROOT, '飞书授权二维码.png');
    if (j.qr && j.qr.startsWith('data:image/png;base64,')) {
      try {
        const fs = await import('node:fs/promises');
        await fs.writeFile(png, Buffer.from(j.qr.split(',')[1], 'base64'));
      } catch (e) { png = ''; }
    }
    return asText([
      '授权链接（10 分钟内有效，把这张二维码给用户扫）：',
      j.verification_url,
      png ? '二维码图片：' + png : '',
      '扫完让用户告诉你，然后调用 feishu_auth_finish。'
    ].filter(Boolean).join('\n'));
  }

  if (name === 'feishu_auth_finish') {
    const j = await callBridge('/api/auth/finish');
    if (!j.ok) return asError(JSON.stringify(j));
    return asText('授权完成，现在可以重新调用 read_doc 读飞书文档了。');
  }

  return asError('未知工具：' + name);
}

/* ---------------- MCP 协议（stdio, 按行 JSON-RPC） ---------------- */

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'teleprompter', version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'initialized') return;

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    try {
      const out = await runTool(name, args);
      send({ jsonrpc: '2.0', id, result: out });
    } catch (e) {
      send({ jsonrpc: '2.0', id, result: asError('执行失败：' + (e && e.message || e)) });
    }
    return;
  }

  if (method && method.startsWith('notifications/')) return;

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  let msg;
  try { msg = JSON.parse(t); } catch (e) { return; }
  handle(msg).catch((e) => {
    if (msg && msg.id !== undefined) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(e && e.message || e) } });
    }
  });
});

process.on('SIGINT', () => { if (bridgeChild) bridgeChild.kill(); process.exit(0); });
process.on('SIGTERM', () => { if (bridgeChild) bridgeChild.kill(); process.exit(0); });

process.stderr.write('[mcp] teleprompter server ready\n');
ensureBridge().catch(() => {});