// Screenshot a shot URL with headless Chromium over CDP.
// Usage: node shot.mjs <url> <out.png> <timeoutMs>
// Waits for window.__shotReady before capturing (the shot sim runs first).
// Chrome binary: Playwright-bundled build. No npm deps (Node >= 22 global
// WebSocket). Kept in the work dir so /tmp wipes cannot delete it.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [url, out, timeoutMs = '30000'] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node shot.mjs <url> <out.png> [timeoutMs]');
  process.exit(2);
}
const chrome = join(homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
const PORT = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevTools() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('devtools did not come up');
}

const child = spawn(chrome, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${PORT}`,
  '--window-size=1280,720', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  await waitForDevTools();
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new`, {
    method: 'PUT',
    body: '',
  })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url });
  const deadline = Date.now() + Number(timeoutMs);
  let ready = false;
  while (Date.now() < deadline) {
    const r = await send('Runtime.evaluate', { expression: 'window.__shotReady === true', returnByValue: true });
    if (r.result && r.result.result && r.result.result.value) { ready = true; break; }
    await sleep(250);
  }
  if (!ready) throw new Error('__shotReady never became true');
  await sleep(400);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('wrote ' + out);
} finally {
  if (ws) ws.close();
  child.kill('SIGKILL');
}
