const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const mt = require('./mt');
const { ViewRunner } = require('./runner');
const proxyLib = require('./proxy');
const accountsLib = require('./accounts');
const likesLib = require('./likes');

const PORT = Number(process.env.PORT || 8799);
const SESSION_FILE = path.join(__dirname, '.session.json');
const PROXY_FILE = path.join(__dirname, '.proxies.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};
const HISTORY_FILE = path.join(__dirname, '.history.json');
const pendingRegisterDevices = new Map();

function loadHistory() {
  try {
    const h = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(h) ? h : [];
  } catch {
    return [];
  }
}

function addHistory(s) {
  if (!s || !s.done) return;
  const list = loadHistory();
  list.unshift({
    at: s.endedAt || Date.now(),
    episodeId: s.episodeId,
    title: s.novel?.title || '',
    cover: s.novel?.cover || '',
    total: s.total,
    ok: s.ok,
    fail: s.fail,
    retried: s.retried || 0,
    elapsedMs: s.elapsedMs,
    rate: s.rate,
    lanes: s.processes
  });
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(list.slice(0, 100), null, 2));
  } catch {}
}

/* ---------------- proxy config ---------------- */
// Shape on disk: { enabled, mode: 'failover'|'rotate', fallbackDirect, proxies: [{host,port,proto,user,pass}] }
function loadProxyConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(PROXY_FILE, 'utf8'));
    return {
      enabled: Boolean(c.enabled),
      mode: c.mode === 'rotate' ? 'rotate' : 'failover',
      fallbackDirect: Boolean(c.fallbackDirect),
      proxies: Array.isArray(c.proxies) ? c.proxies : []
    };
  } catch {
    // fallbackDirect defaults OFF: the point of proxies is to never expose the real IP.
    return { enabled: false, mode: 'failover', fallbackDirect: false, proxies: [] };
  }
}

function saveProxyConfig(c) {
  try { fs.writeFileSync(PROXY_FILE, JSON.stringify(c, null, 2)); } catch {}
}

// A proxy line as the user sees it, with any password hidden.
function proxyLabel(p) {
  const scheme = p.proto && p.proto !== 'auto' ? `${p.proto}://` : '';
  const cred = p.user ? `${p.user}:••@` : '';
  return `${scheme}${cred}${p.host}:${p.port}`;
}

// The UI shows saved proxies with the password masked (user:••@host:port). When that text is
// sent back, restore the real password from the saved entry instead of storing the mask.
const MASK = '••';
function parseProxyText(text) {
  const saved = loadProxyConfig().proxies;
  const res = proxyLib.parseList(String(text || ''));
  res.list = res.list.map((p) => {
    if (p.pass !== MASK) return p;
    const old = saved.find((s) => s.host === p.host && s.port === p.port && s.user === p.user);
    return { ...p, pass: old ? old.pass : '' };
  });
  return res;
}

// The payload workers need to run a proxied job, or null when direct.
function activeProxyPayload() {
  const c = loadProxyConfig();
  if (!c.enabled || !c.proxies.length) return null;
  return { mode: c.mode, fallbackDirect: c.fallbackDirect, list: c.proxies };
}

// One real request before a run so a bad token / episode fails fast.
// When proxies are on, this probes them (never the real IP). The bar to start is the
// same one "Test all" uses — a proxy whose tunnel reaches the host — so a green proxy
// always lets you start, and the run's own retry/failover handles per-view flakiness.
// It still blocks on a dead session, and when NOTHING connects at all.
async function preflight(token, episodeId, proxy) {
  if (!proxy) return mt.readPage(token, episodeId, {}, undefined);

  const list = proxy.list.slice();
  let cursor = 0;
  let good = null;       // a proxy returned a healthy page (best case)
  let authErr = null;    // a definitive account error (e.g. expired session): more proxies won't help
  let reachable = false; // at least one proxy tunnel reaches the host — same bar as "Test all"

  async function lane() {
    while (cursor < list.length && !good && !authErr) {
      const p = list[cursor++];
      // 1) Full page read: catches a healthy page or a dead session fast.
      const ag = new proxyLib.ProxyAgent({ ...p });
      let read = null;
      try { read = await mt.readPage(token, episodeId, {}, ag); }
      catch { /* flaky at the page read; fall through to a plain reachability check */ }
      finally { ag.destroy(); }
      if (read) {
        if (read.ok) { good = read; break; }
        reachable = true; // a reply came back, so the tunnel works
        if (read.errorCode === -1000) { authErr = read; break; }
        continue;
      }
      // 2) The page read threw. Is the tunnel itself reachable (what Test all checks)?
      if (!reachable) {
        const t = await proxyLib.testProxy({ ...p }).catch(() => ({ ok: false }));
        if (t.ok) reachable = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, lane));

  if (good) return good;
  if (authErr) return authErr;
  // A green proxy can reach the host: let the run start and retry per view.
  if (reachable) return { ok: true, status: 200, viaProxyTunnel: true };
  // Nothing connected. Only touch the real IP if the user explicitly opted in.
  if (proxy.fallbackDirect) return mt.readPage(token, episodeId, {}, undefined);
  return {
    ok: false,
    status: 0,
    proxyAllDown: true,
    message: 'None of your proxies could reach the server right now. Re-test them in Settings — free proxies drop in and out.'
  };
}

const runner = new ViewRunner();
const clients = new Set();
let broadcastTimer = null;

function loadSession() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(data) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify(data, null, 2));
}

function clearSession() {
  try {
    fs.unlinkSync(SESSION_FILE);
  } catch {}
}

function maskToken(t) {
  const x = String(t || '');
  return x.length <= 10 ? '••••' : `${x.slice(0, 4)}••••••••${x.slice(-4)}`;
}

function pushEvent(state) {
  const payload = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) {
    res.write(payload);
  }
}

runner.on('start', (s) => pushEvent(s));
runner.on('done', (s) => {
  addHistory(s);
  if (broadcastTimer) {
    clearTimeout(broadcastTimer);
    broadcastTimer = null;
  }
  pushEvent(s);
});
runner.on('update', () => {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    pushEvent(runner.getState());
  }, 50);
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(full);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.png' ? 'public, max-age=86400' : 'no-cache'
  });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    if (req.method === 'GET' && url.pathname === '/api/session') {
      const s = loadSession();
      if (!s || !s.token) return json(res, 200, { loggedIn: false });
      return json(res, 200, {
        loggedIn: true,
        email: s.email || '',
        nickname: s.nickname || '',
        uid: s.uid || ''
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/login') {
      const body = await readBody(req);
      // Sign-in goes direct: it is a one-off, low-rate call that must be reliable.
      // Only the high-volume view requests are rate-limited, so only those use proxies.
      if (body.token) {
        const tk = String(body.token).trim();
        const p = await mt.profile(tk);
        if (p.status !== 'success') return json(res, 401, { ok: false, message: 'Invalid token' });
        const s = {
          token: tk,
          email: p.data?.email || '',
          nickname: p.data?.nickname || '',
          uid: String(p.data?.id || '')
        };
        saveSession(s);
        return json(res, 200, { ok: true, email: s.email, nickname: s.nickname, uid: s.uid });
      }
      const mail = String(body.email || '').trim();
      const password = String(body.password || '');
      if (!mail || !password) return json(res, 400, { ok: false, message: 'Email and password required' });
      const loginRes = await mt.login(mail, password);
      if (!loginRes.ok) return json(res, 401, { ok: false, message: loginRes.message || 'Sign in failed' });
      const p = await mt.profile(loginRes.token);
      const s = {
        token: loginRes.token,
        email: mail,
        nickname: p.data?.nickname || '',
        uid: loginRes.uid || String(p.data?.id || '')
      };
      saveSession(s);
      return json(res, 200, { ok: true, email: s.email, nickname: s.nickname, uid: s.uid });
    }

    if (req.method === 'POST' && url.pathname === '/api/register/send-code') {
      const body = await readBody(req);
      const email = String(body.email || '').trim();
      if (!email || !email.includes('@')) {
        return json(res, 400, { ok: false, message: 'Valid email required' });
      }
      const device = mt.randomDevice();
      pendingRegisterDevices.set(email.toLowerCase(), device);
      const r = await mt.sendCode(email, device);
      if (!r.ok) return json(res, 400, { ok: false, message: r.message || 'Could not send OTP' });
      return json(res, 200, { ok: true, message: r.message || 'OTP sent' });
    }

    if (req.method === 'POST' && url.pathname === '/api/register') {
      const body = await readBody(req);
      const email = String(body.email || '').trim();
      const password = String(body.password || '');
      const code = String(body.code || '').trim();
      if (!email || !password || !code) {
        return json(res, 400, { ok: false, message: 'Email, OTP code and password required' });
      }
      const key = email.toLowerCase();
      const device = pendingRegisterDevices.get(key) || mt.randomDevice();
      pendingRegisterDevices.delete(key);
      const reg = await mt.register(email, password, code, device);
      if (!reg.ok) return json(res, 400, { ok: false, message: reg.message || 'Registration failed' });
      const p = await mt.profile(reg.token, undefined, reg.device);
      const s = {
        token: reg.token,
        email,
        nickname: p.data?.nickname || '',
        uid: reg.uid || String(p.data?.id || ''),
        udid: reg.udid,
        device: reg.device
      };
      saveSession(s);
      return json(res, 200, { ok: true, email: s.email, nickname: s.nickname, uid: s.uid });
    }

    if (req.method === 'POST' && url.pathname === '/api/logout') {
      runner.stop();
      clearSession();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/search') {
      const s = loadSession();
      if (!s?.token) return json(res, 401, { error: 'Not signed in' });
      const q = (url.searchParams.get('q') || '').trim();
      const page = Number(url.searchParams.get('page') || 0);
      if (!q) return json(res, 200, { items: [] });
      const items = await mt.search(s.token, q, page);
      return json(res, 200, { items });
    }

    if (req.method === 'GET' && url.pathname === '/api/detail') {
      const s = loadSession();
      if (!s?.token) return json(res, 401, { error: 'Not signed in' });
      const id = (url.searchParams.get('id') || '').trim();
      if (!id) return json(res, 400, { error: 'Missing id' });
      const item = await mt.detail(s.token, id);
      return json(res, 200, { item });
    }

    if (req.method === 'GET' && url.pathname === '/api/profile') {
      const s = loadSession();
      if (!s?.token) return json(res, 401, { error: 'Not signed in' });
      const p = await mt.profile(s.token).catch(() => ({ status: 'error' }));
      if (p.status !== 'success') {
        // Upstream hiccup: show the cached identity instead of failing the page
        return json(res, 200, {
          nickname: s.nickname, email: s.email, uid: s.uid, avatar: '',
          tokenMasked: maskToken(s.token), stale: true
        });
      }
      const d = p.data || {};
      return json(res, 200, {
        nickname: d.nickname || s.nickname || '',
        email: d.email || s.email || '',
        uid: String(d.id || s.uid || ''),
        avatar: d.image_url || d.avatar_url || d.avatar || '',
        tokenMasked: maskToken(s.token),
        stale: false
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/history') {
      return json(res, 200, { items: loadHistory() });
    }

    if (req.method === 'POST' && url.pathname === '/api/history/clear') {
      try { fs.unlinkSync(HISTORY_FILE); } catch {}
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/proxy') {
      const c = loadProxyConfig();
      return json(res, 200, {
        enabled: c.enabled,
        mode: c.mode,
        fallbackDirect: c.fallbackDirect,
        count: c.proxies.length,
        proxies: c.proxies.map(proxyLabel)
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/proxy') {
      const body = await readBody(req);
      const { list, invalid } = parseProxyText(body.text);
      const c = {
        enabled: Boolean(body.enabled),
        mode: body.mode === 'rotate' ? 'rotate' : 'failover',
        fallbackDirect: Boolean(body.fallbackDirect),
        proxies: list
      };
      saveProxyConfig(c);
      return json(res, 200, {
        ok: true,
        enabled: c.enabled,
        mode: c.mode,
        fallbackDirect: c.fallbackDirect,
        count: list.length,
        invalid,
        proxies: list.map(proxyLabel)
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/proxy/test') {
      const body = await readBody(req);
      let list;
      if (typeof body.text === 'string' && body.text.trim()) {
        list = parseProxyText(body.text).list;
      } else {
        list = loadProxyConfig().proxies;
      }
      if (!list.length) return json(res, 200, { results: [] });
      const results = await proxyLib.testAll(list);
      return json(res, 200, {
        results: list.map((p, i) => ({ proxy: proxyLabel(p), ...results[i] }))
      });
    }

    /* ---------------- accounts + likes ---------------- */
    if (req.method === 'GET' && url.pathname === '/api/accounts') {
      return json(res, 200, { ...accountsLib.summary(), accounts: accountsLib.view() });
    }

    if (req.method === 'POST' && url.pathname === '/api/accounts/import') {
      const body = await readBody(req);
      const { list, invalid } = accountsLib.parseText(body.text);
      if (!list.length) {
        return json(res, 400, { error: invalid.length ? 'No valid lines. Use one email:password per line.' : 'Nothing to import' });
      }
      const { added, updated } = accountsLib.addMany(list);
      if (body.login !== false) accountsLib.startLogin('pending');
      return json(res, 200, { ok: true, added, updated, invalid, ...accountsLib.summary() });
    }

    if (req.method === 'POST' && url.pathname === '/api/accounts/login') {
      const body = await readBody(req);
      const scope = ['all', 'failed', 'pending'].includes(body.scope) ? body.scope : 'pending';
      const started = accountsLib.startLogin(scope);
      return json(res, 200, { ok: true, started, ...accountsLib.summary() });
    }

    if (req.method === 'POST' && url.pathname === '/api/accounts/stop') {
      accountsLib.stopLogin();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/accounts/remove') {
      const body = await readBody(req);
      const scope = Array.isArray(body.emails) ? body.emails : body.scope;
      const removed = accountsLib.remove(scope);
      return json(res, 200, { ok: true, removed, ...accountsLib.summary() });
    }

    if (req.method === 'GET' && url.pathname === '/api/likes/status') {
      return json(res, 200, likesLib.getState());
    }

    if (req.method === 'POST' && url.pathname === '/api/likes/start') {
      const body = await readBody(req);
      const novel = body.novel || {};
      const firstEpisodeId = String(novel.firstEpisodeId || body.episodeId || '').trim();
      if (!firstEpisodeId) return json(res, 400, { error: 'Pick a book first' });
      if (likesLib.getState().running) return json(res, 409, { error: 'A like run is already active' });
      const accts = accountsLib.usable(body.emails);
      if (!accts.length) return json(res, 400, { error: 'No logged-in accounts. Add accounts first.' });
      const mode = body.mode === 'first' ? 'first' : 'all';
      likesLib.start({
        novel: {
          id: String(novel.id || ''),
          title: String(novel.title || ''),
          cover: novel.cover || null,
          firstEpisodeId
        },
        mode,
        accounts: accts,
        proxy: activeProxyPayload()
      });
      return json(res, 200, likesLib.getState());
    }

    if (req.method === 'POST' && url.pathname === '/api/likes/stop') {
      likesLib.stop();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return json(res, 200, runner.getState());
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive'
      });
      res.write(`retry: 1000\ndata: ${JSON.stringify(runner.getState())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/start') {
      const s = loadSession();
      if (!s?.token) return json(res, 401, { error: 'Not signed in' });
      const body = await readBody(req);
      const episodeId = String(body.episodeId || '').trim();
      const totalViews = Number(body.totalViews || 0);
      const processes = Number(body.processes || 1);
      if (!episodeId || totalViews < 1) {
        return json(res, 400, { error: 'Valid episodeId and totalViews required' });
      }
      if (runner.getState().running) return json(res, 409, { error: 'A run is already active' });
      const retries = Math.max(0, Math.min(8, Math.floor(Number(body.retries ?? 4))));
      const proxy = activeProxyPayload();
      // Preflight: one real request so a bad token / episode fails fast, not after N failures.
      // When proxies are on, probe through a working one so a direct block does not stop the run.
      const probe = await preflight(s.token, episodeId, proxy).catch((e) => ({ ok: false, status: 0, message: e.message }));
      if (!probe.ok) {
        const why = probe.proxyAllDown ? 'None of your proxies could reach the server. Test them in Settings.'
          : probe.status === 0 ? 'Cannot reach the MangaToon server'
          : probe.status >= 500 ? `MangaToon server error (HTTP ${probe.status}), try again shortly`
          : probe.errorCode === -1000 ? 'Session expired - please sign in again'
          : probe.message || `Episode rejected (HTTP ${probe.status})`;
        return json(res, 400, { error: why });
      }
      const state = runner.start({
        token: s.token,
        episodeId,
        totalViews,
        processes,
        retries,
        proxy,
        novel: body.novel || null
      });
      return json(res, 200, state);
    }

    if (req.method === 'POST' && url.pathname === '/api/stop') {
      return json(res, 200, runner.stop());
    }

    if (req.method === 'GET') {
      serveStatic(res, url.pathname);
      return;
    }

    res.writeHead(404);
    res.end();
  } catch (err) {
    json(res, 500, { error: err.message || 'Server error' });
  }
});

// The LAN IPv4 addresses so another device on the same Wi-Fi can open the page.
function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

// Listen on 0.0.0.0 so the page is reachable from phones/other devices on the network.
server.listen(PORT, '0.0.0.0', () => {
  const lines = [
    '',
    `  mobi-views  ready`,
    '',
    `  Local:    http://localhost:${PORT}`
  ];
  const lan = lanAddresses();
  if (lan.length) {
    for (const ip of lan) lines.push(`  Network:  http://${ip}:${PORT}`);
  } else {
    lines.push(`  Network:  (no LAN address found — are you connected to Wi-Fi?)`);
  }
  lines.push('');
  lines.push('  Open a Network URL on another device on the same Wi-Fi.');
  lines.push('');
  process.stdout.write(lines.join('\n') + '\n');
});