const fs = require('fs');
const path = require('path');
const http = require('http');
const mt = require('./mt');
const { ViewRunner } = require('./runner');

const PORT = Number(process.env.PORT || 8799);
const SESSION_FILE = path.join(__dirname, '.session.json');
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
      if (body.token) {
        const p = await mt.profile(String(body.token).trim());
        if (p.status !== 'success') return json(res, 401, { ok: false, message: 'Invalid token' });
        const s = {
          token: String(body.token).trim(),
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
      const r = await mt.sendCode(email);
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
      const reg = await mt.register(email, password, code);
      if (!reg.ok) return json(res, 400, { ok: false, message: reg.message || 'Registration failed' });
      const p = await mt.profile(reg.token);
      const s = {
        token: reg.token,
        email,
        nickname: p.data?.nickname || '',
        uid: reg.uid || String(p.data?.id || '')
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
      const p = await mt.profile(s.token);
      if (p.status !== 'success') {
        // Upstream hiccup: fall back to the cached identity instead of failing the page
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
      // Preflight: one real request so a bad token / episode fails fast, not after N failures
      const probe = await mt.readPage(s.token, episodeId, {}, undefined).catch((e) => ({ ok: false, status: 0, message: e.message }));
      if (!probe.ok) {
        const why = probe.status === 0 ? 'Cannot reach the MangaToon server'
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

server.listen(PORT, () => {
  process.stdout.write(`mobi-views running on http://localhost:${PORT}\n`);
});