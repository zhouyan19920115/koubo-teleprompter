#!/usr/bin/env node
/**
 * 提词器 · 本机桥（零依赖，只监听 127.0.0.1）
 *
 * 作用：让「口播提词器.html」能直接读
 *   1) 飞书文档链接   https://xxx.feishu.cn/docx/...
 *   2) 本地文件路径   D:\稿子\口播稿.docx
 *
 * 用法：
 *   双击 启动提词器桥.cmd
 *   或   node 提词器桥.mjs
 *   参数 --no-open  只启动、不自动打开浏览器
 */
import http from 'node:http';
import os from 'node:os';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(ROOT, '口播提词器.html');
const PORT_START = Number(process.env.PORT || 8791);
const OPEN_BROWSER = !process.argv.includes('--no-open');

/* ---------------- 文本清洗 ---------------- */

function xmlToText(xml) {
  return String(xml)
    .replace(/<w:tab[^>]*\/>/g, ' ')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, ' ')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function mdToText(md) {
  let s = String(md).replace(/\r\n?/g, '\n');
  s = s.replace(/<title>[\s\S]*?<\/title>/gi, '');
  s = s.replace(/<cite\b[^>]*>/gi, '').replace(/<\/cite>/gi, '');
  s = s.replace(/<source\b[^>]*\/?>/gi, '');
  s = s.replace(/<sheet\b[^>]*\/?>/gi, '');
  s = s.replace(/<bitable\b[^>]*\/?>/gi, '');
  s = s.replace(/^---\n[\s\S]*?\n---\n/, '');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s{0,3}>\s?/gm, '');
  s = s.replace(/^\s*([-*+]|\d+[.)])\s+/gm, '');
  s = s.replace(/^\s*\|.*\|\s*$/gm, (m) => m.replace(/\|/g, ' ').replace(/^\s+|\s+$/g, ''));
  s = s.replace(/^\s*[-:| ]{3,}\s*$/gm, '');
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/\*([^*\n]+)\*/g, '$1');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  s = s.replace(/`{1,3}([^`\n]*)`{1,3}/g, '$1');
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/* ---------------- .docx → 文本 ---------------- */

function docxToText(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip / docx 文件');

  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const entries = new Map();

  for (let i = 0; i < count; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const cmtLen = dv.getUint16(off + 32, true);
    const name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nameLen));
    entries.set(name, {
      method: dv.getUint16(off + 10, true),
      csize: dv.getUint32(off + 20, true),
      lho: dv.getUint32(off + 42, true)
    });
    off += 46 + nameLen + extraLen + cmtLen;
  }

  const entry = entries.get('word/document.xml');
  if (!entry) throw new Error('缺少 word/document.xml，可能不是 .docx');

  const nameLen = dv.getUint16(entry.lho + 26, true);
  const extraLen = dv.getUint16(entry.lho + 28, true);
  const start = entry.lho + 30 + nameLen + extraLen;
  const data = u8.subarray(start, start + entry.csize);
  const xml = entry.method === 8 ? zlib.inflateRawSync(data) : data;
  return xmlToText(new TextDecoder().decode(xml));
}

/* ---------------- 飞书文档 ---------------- */

/* 找 lark-cli 的入口脚本。
   不能只认 APPDATA：被别的工具（IDE / agent 沙箱）拉起时，环境变量常被清掉，
   那样就会误判「没装 lark-cli」，飞书链接自然读不出来。 */
function findLarkRun() {
  const cands = [];
  if (process.env.LARK_CLI) cands.push(process.env.LARK_CLI);

  const npmDir = (base) => path.join(base, 'npm', 'node_modules', '@larksuite', 'cli', 'scripts', 'run.js');
  if (process.env.APPDATA) cands.push(npmDir(process.env.APPDATA));
  if (process.env.USERPROFILE) cands.push(npmDir(path.join(process.env.USERPROFILE, 'AppData', 'Roaming')));
  if (process.env.LOCALAPPDATA) cands.push(npmDir(process.env.LOCALAPPDATA));
  if (process.env.HOME) {
    cands.push(path.join(process.env.HOME, '.npm-global', 'lib', 'node_modules', '@larksuite', 'cli', 'scripts', 'run.js'));
    cands.push(path.join(process.env.HOME, 'node_modules', '@larksuite', 'cli', 'scripts', 'run.js'));
  }
  cands.push(path.join(path.dirname(process.execPath), 'node_modules', '@larksuite', 'cli', 'scripts', 'run.js'));

  return cands.find((p) => p && fsSync.existsSync(p)) || '';
}

const LARK_RUN = findLarkRun();

function parseJsonLoose(s) {
  if (!s) return null;
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function runLark(args, timeout = 40000) {
  return new Promise((resolve) => {
    /* Electron 里 process.execPath 是 app 本身，要加 ELECTRON_RUN_AS_NODE 才能当 node 用 */
    const env = process.versions.electron
      ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      : process.env;
    const opts = { timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env };
    const cb = (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    if (LARK_RUN) {
      execFile(process.execPath, [LARK_RUN, ...args], opts, cb);
    } else {
      execFile('lark-cli', args, { ...opts, shell: true }, cb);
    }
  });
}

async function fromFeishu(url) {
  if (!/feishu\.(cn|com)|larksuite\.com|larkoffice\.com/i.test(url)) {
    return { ok: false, error: '这个链接不是飞书文档' };
  }
  const { err, stdout, stderr } = await runLark([
    'docs', '+fetch', '--api-version', 'v2', '--as', 'user', '--doc', url,
    '--doc-format', 'markdown', '--format', 'json'
  ]);
  const j = parseJsonLoose(stdout) || parseJsonLoose(stderr);
  if (!j) {
    const raw = (stderr || stdout || String(err || '')).trim().slice(0, 500);
    const noCli = (err && err.code === 'ENOENT') || /不是内部或外部命令|command not found|No such file/i.test(raw);
    if (noCli) {
      return {
        ok: false,
        error: '找不到 lark-cli',
        hint: '先装：npm i -g @larksuite/cli，然后 lark-cli auth login --domain docx；' +
              '装好后仍找不到就把 LARK_CLI 指向 ...\\npm\\node_modules\\@larksuite\\cli\\scripts\\run.js'
      };
    }
    return { ok: false, error: '没拿到飞书返回', hint: raw || '检查 lark-cli 是否可用' };
  }
  if (!j.ok) {
    const e = j.error || {};
    const msg = String(e.message || '飞书读取失败');
    if (/need_user_authorization|token_missing|expired/i.test(msg)) {
      return { ok: false, error: '飞书授权过期了', hint: '在终端跑一次 lark-cli auth login --domain docx 重新授权' };
    }
    return { ok: false, error: msg, hint: String(e.hint || '') };
  }
  const content = (j.data && j.data.document && j.data.document.content) || '';
  const text = mdToText(content);
  return { ok: true, title: '飞书文档', text, chars: text.replace(/\s/g, '').length };
}

/* ---------------- 网页 / 公众号文章（公开页，不需要授权） ---------------- */

function htmlToText(html) {
  let s = String(html);

  /* 微信公众号：正文在 id="js_content" 里，靠 script 边界截断，
     因为正文内部有一堆嵌套 div，非贪婪匹配 </div> 会截早 */
  const wx = s.match(/<div[^>]*\bid="js_content"[^>]*>([\s\S]*?)<script/i);
  if (wx) {
    s = wx[1];
  } else {
    const art = s.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    if (art) s = art[1];
    else {
      /* 兜底：去掉整页的壳 */
      s = s.replace(/<head[\s\S]*?<\/head>/i, '');
      s = s.replace(/<(nav|header|footer|aside)[^>]*>[\s\S]*?<\/\1>/gi, '');
    }
  }

  return s
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function fromWeb(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
                      '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
    const html = await r.text();
    const text = htmlToText(html);

    if (text.replace(/\s/g, '').length < 40) {
      return {
        ok: false,
        error: '这个页面没抓到正文',
        hint: '可能是需要登录、被反爬拦截，或者不是文章页（公众号文章偶尔会校验来源）'
      };
    }
    const t = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    return {
      ok: true,
      title: t.replace(/\s+/g, ' ').trim() || url,
      text: mdToText(text) || text,
      chars: text.replace(/\s/g, '').length
    };
  } catch (e) {
    return { ok: false, error: '抓取失败：' + ((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 本地文件 ---------------- */

async function fromPath(p) {
  const raw = String(p).replace(/^file:\/{2,3}/i, '').replace(/^"|"$/g, '').trim();
  const abs = path.resolve(raw);
  const st = await fs.stat(abs).catch(() => null);
  if (!st || !st.isFile()) return { ok: false, error: '找不到文件：' + abs };

  const ext = path.extname(abs).toLowerCase();
  const title = path.basename(abs);

  if (ext === '.docx') {
    const buf = await fs.readFile(abs);
    const text = docxToText(buf);
    return { ok: true, title, text, chars: text.replace(/\s/g, '').length };
  }
  if (ext === '.doc') return { ok: false, error: '老版 .doc 读不了', hint: '用 Word 另存为 .docx 再来' };
  if (ext === '.md' || ext === '.markdown') {
    const text = mdToText(await fs.readFile(abs, 'utf8'));
    return { ok: true, title, text, chars: text.replace(/\s/g, '').length };
  }
  if (['.txt', '.text', '.csv'].includes(ext)) {
    const text = (await fs.readFile(abs, 'utf8')).replace(/^\uFEFF/, '');
    return { ok: true, title, text, chars: text.replace(/\s/g, '').length };
  }
  if (ext === '.pdf') return { ok: false, error: 'PDF 先转成 .docx / .md 再导入' };
  return { ok: false, error: '不支持 ' + ext, hint: '认 .docx / .md / .txt' };
}

/* ---------------- HTTP ---------------- */

/* ---------------- 手机端：局域网地址 + 稿子共享 ---------------- */

function lanAddresses() {
  const nets = os.networkInterfaces();
  const out = [];
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  /* 电脑可能同时开着「热点」(192.168.137.x) 和「WiFi」(192.168.1.x)，
     手机连哪个就用哪个，所以这里全给出去，别只挑一个 */
  const score = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : 2);
  return [...new Set(out)].sort((a, b) => score(a) - score(b));
}

function lanAddress() {
  return lanAddresses()[0] || '';
}

function isLoopback(req) {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '';
}

/* 电脑上「发到手机」的稿子，存在内存 + 一个本地文件里 */
const share = { text: '', title: '', at: 0 };

/* ---------------- 飞书一次性授权（扫码） ---------------- */
let lastAuth = null;

async function authStart() {
  const { stdout, stderr } = await runLark([
    'auth', 'login', '--scope', 'docx:document:readonly', '--no-wait', '--json'
  ]);
  const j = parseJsonLoose(stdout) || parseJsonLoose(stderr);
  if (!j || !j.verification_url) {
    return { ok: false, error: '没拿到飞书授权链接', hint: (stderr || stdout || '').trim().slice(0, 300) };
  }
  lastAuth = { device_code: j.device_code, url: j.verification_url, at: Date.now() };

  let qr = '';
  const png = path.join(os.tmpdir(), 'tp-lark-qr-' + Date.now() + '.png');
  try {
    await runLark(['auth', 'qrcode', j.verification_url, '--output', png]);
    qr = 'data:image/png;base64,' + (await fs.readFile(png)).toString('base64');
  } catch (e) { /* 没二维码也能用链接 */ }
  try { await fs.unlink(png); } catch (e) {}

  return {
    ok: true,
    verification_url: j.verification_url,
    qr,
    expires_in: j.expires_in || 600
  };
}

/* 以「用户身份是否真的可用」为准，而不是以 CLI 的退出码为准 */
async function userReady() {
  const { stdout, stderr } = await runLark(['auth', 'status', '--json'], 25000);
  const j = parseJsonLoose(stdout) || parseJsonLoose(stderr);
  const u = j && j.identities && j.identities.user;
  return !!(u && (u.status === 'ready' || u.tokenStatus === 'valid'));
}

async function authFinish() {
  /* 先看真实状态：用户可能早就扫完了，只是 CLI 那边还挂着 */
  if (await userReady()) { lastAuth = null; return { ok: true, note: '已经授权好了' }; }

  if (!lastAuth) return { ok: false, error: '没有进行中的授权，请先获取二维码' };
  if (Date.now() - lastAuth.at > 9 * 60 * 1000) {
    lastAuth = null;
    return { ok: false, error: '授权码已过期，重新生成一个' };
  }

  const { stdout, stderr } = await runLark(['auth', 'login', '--device-code', lastAuth.device_code], 180000);

  /* 再确认一次：device-code 超时/解析失败都不作数，状态为 ready 就算成功 */
  if (await userReady()) { lastAuth = null; return { ok: true }; }

  const j = parseJsonLoose(stdout) || parseJsonLoose(stderr);
  return {
    ok: false,
    error: (j && j.error && j.error.message) || '授权还没完成',
    hint: (stderr || '').trim().slice(0, 200)
  };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Access-Control-Request-Private-Network',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  /* Chrome/Electron 的 Private Network Access：某些内嵌 webview 里，
     页面访问 127.0.0.1 需要这个响应头，否则请求直接被拦成 CORS 失败 */
  'Access-Control-Allow-Private-Network': 'true'
};

function sendJson(res, code, obj) {
  res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) { reject(new Error('请求体太大')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;

  try {
    if (urlPath === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        bridge: '提词器桥',
        page: fsSync.existsSync(PAGE),
        lan: lanAddress(),
        lanList: lanAddresses(),
        canImport: isLoopback(req),
        share: share.at ? { chars: share.text.replace(/\s/g, '').length, title: share.title, at: share.at } : null
      });
    }

    /* 手机端同步稿子：电脑 POST 上来，手机 GET 下去 */
    if (urlPath === '/api/share' && req.method === 'POST') {
      if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: '只能在电脑本机发布' });
      let payload = {};
      try { payload = JSON.parse(await readBody(req) || '{}'); } catch {
        return sendJson(res, 400, { ok: false, error: '请求体不是 JSON' });
      }
      share.text = String(payload.text || '');
      share.title = String(payload.title || '');
      share.at = Date.now();
      try { await fs.writeFile(path.join(ROOT, '草稿.md'), share.text, 'utf8'); } catch (e) {}
      return sendJson(res, 200, { ok: true, chars: share.text.replace(/\s/g, '').length });
    }
    if (urlPath === '/api/share' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, text: share.text, title: share.title, at: share.at });
    }

    if (urlPath === '/api/auth/start') {
      if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: '授权只能在电脑本机发起' });
      return sendJson(res, 200, await authStart());
    }
    if (urlPath === '/api/auth/finish') {
      if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: '授权只能在电脑本机完成' });
      return sendJson(res, 200, await authFinish());
    }

    if (urlPath === '/api/import' && req.method === 'POST') {
      if (!isLoopback(req)) {
        return sendJson(res, 403, { ok: false, error: '手机上不能读文件，请在电脑上导入再「发到手机」' });
      }
      let payload = {};
      try { payload = JSON.parse(await readBody(req) || '{}'); } catch {
        return sendJson(res, 400, { ok: false, error: '请求体不是 JSON' });
      }
      const value = String(payload.value || '').trim();
      if (!value) return sendJson(res, 400, { ok: false, error: 'value 为空' });

      const result = payload.kind === 'url'
        ? (/feishu\.(cn|com)|larksuite\.com|larkoffice\.com/i.test(value)
            ? await fromFeishu(value)
            : await fromWeb(value))
        : await fromPath(value);
      return sendJson(res, 200, result);
    }

    if (urlPath === '/' || urlPath === '/index.html') {
      if (!fsSync.existsSync(PAGE)) {
        return sendJson(res, 500, { ok: false, error: '同目录下没找到 口播提词器.html' });
      }
      const html = await fs.readFile(PAGE, 'utf8');
      res.writeHead(200, { ...CORS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    res.writeHead(404, { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (e) {
    sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
  }
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const onError = (e) => { server.off('listening', onListening); reject(e); };
    const onListening = () => { server.off('error', onError); resolve(port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

let port = PORT_START;
for (let i = 0; i < 10; i++) {
  try { await listen(port); break; }
  catch (e) {
    if (e && e.code === 'EADDRINUSE') { port++; continue; }
    console.error('启动失败：', e);
    process.exit(1);
  }
}

const addr = `http://127.0.0.1:${port}/`;
const lans = lanAddresses();
console.log('');
console.log('  提词器桥已启动');
console.log('  电脑上打开：' + addr);
if (lans.length) {
  lans.forEach((ip, i) => {
    console.log('  手机上打开：http://' + ip + ':' + port + '/' +
      (lans.length > 1 ? (i === 0 ? '   （同一个 WiFi；打不开就试下面那行）' : '') : '   （同一个 WiFi）'));
  });
}
console.log('  健康检查  ：' + addr + 'api/health');
console.log('');
console.log('  支持：飞书文档链接 / 本地 .docx .md .txt 路径');
console.log('  手机上不能读文件，先在电脑导入，再点「发到手机」');
console.log('  关掉这个窗口就停止（Ctrl+C 也行）。');
console.log('');

if (OPEN_BROWSER && process.platform === 'win32') {
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', addr], { windowsHide: true }, () => {});
}