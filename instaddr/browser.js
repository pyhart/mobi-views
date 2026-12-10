// Talks to a real Chrome window over its debug port (CDP). No dependencies.
// You solve the Cloudflare captcha and log in in that window; we then run same-origin
// requests inside the page so they carry the browser's own cookies.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SITE = process.env.IA_SITE || 'https://m.kuku.lu';
const PORT = Number(process.env.IA_DEBUG_PORT || 9333);
const PROFILE = path.join(__dirname, '.chrome-profile');
const CHROME_PATHS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  '/usr/bin/microsoft-edge', '/usr/bin/brave-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

async function chromeUp() {
  try { await listTargets(); return true; } catch { return false; }
}

async function launch() {
  if (await chromeUp()) return;
  const exe = CHROME_PATHS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('No Chrome, Chromium or Edge found here. Log in to kuku once on a computer that has one (it is saved and shared through your database), or set CHROME_PATH.');
  const child = spawn(exe, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    SITE + '/'
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 40; i++) { if (await chromeUp()) return; await sleep(500); }
  throw new Error('Chrome did not start');
}

class Page {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = []; }
  static async attach() {
    await launch();
    let t = (await listTargets()).find((x) => x.type === 'page' && x.url.startsWith(SITE));
    if (!t) {
      await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(SITE + '/')}`, { method: 'PUT' });
      await sleep(800);
      t = (await listTargets()).find((x) => x.type === 'page' && x.url.startsWith(SITE));
    }
    if (!t) throw new Error('No kuku.lu tab found');
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP connect failed')); });
    const p = new Page(ws);
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && p.pending.has(m.id)) {
        const { res, rej } = p.pending.get(m.id);
        p.pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      } else if (m.method) p.listeners.forEach((l) => l(m));
    };
    ws.onclose = () => { p.closed = true; };
    await p.send('Runtime.enable');
    await p.send('Network.enable');
    return p;
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.listeners.push(fn); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  // fetch inside the page: same origin, so it carries the logged-in cookies and passes Cloudflare as you.
  fetch(url, { method = 'GET', body = null, headers = {} } = {}) {
    const js = `(async()=>{const r=await fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},credentials:'include',headers:${JSON.stringify(headers)},body:${JSON.stringify(body)}});return {status:r.status,text:await r.text()}})()`;
    return this.eval(js);
  }
}

const chromeExe = () => CHROME_PATHS.find((p) => fs.existsSync(p)) || '';
module.exports = { Page, launch, SITE, sleep, chromeExe };

if (require.main === module) {
  launch().then(() => console.log(`Chrome is open on ${SITE}. Solve the captcha and log in there.`));
}
