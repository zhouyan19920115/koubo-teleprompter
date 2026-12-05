/**
 * 提词器 · Host 半边
 *
 * DSH 启动后把提词器页面拉起来（每次启动一次）。
 * 会先等本机桥 /api/health 通了再开，避免打开一个打不开的页面。
 */
import { execFile } from 'node:child_process';

const URL = process.env.TELEPROMPTER_URL || 'http://127.0.0.1:8791/';

function openInBrowser(url) {
  if (process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

async function waitForBridge(base, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(base + 'api/health', { signal: AbortSignal.timeout(700) });
      const j = await r.json();
      if (j && j.ok) return true;
    } catch (e) { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

export function apply(ctx) {
  let opened = false;

  const timer = setTimeout(async () => {
    if (opened) return;
    opened = true;
    const base = URL.endsWith('/') ? URL : URL + '/';
    const ok = await waitForBridge(base, 20000);
    if (!ok) return;              /* 桥没起来就别开一个空页面 */
    try { openInBrowser(URL); } catch (e) { /* 打不开就算了，不拖累宿主 */ }
  }, 1500);

  ctx.effect(() => () => clearTimeout(timer));
}