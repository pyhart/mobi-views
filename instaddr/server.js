const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kuku = require('./kuku');
const { launch } = require('./browser');

const PORT = Number(process.env.PORT || 8801);
const HOST = process.env.HOST || '127.0.0.1';
const DATA = path.join(__dirname, '.data.json');
const PUB = path.join(__dirname, 'public');

let data = { keys: [], seen: {}, saved: [] };
try { data = { ...data, ...JSON.parse(fs.readFileSync(DATA, 'utf8')) }; } catch {}
const save = () => fs.writeFileSync(DATA, JSON.stringify(data, null, 2));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const send = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
};

const readBody = (req) => new Promise((resolve) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
});

// Keys: if you made none, the API is open (it only listens on this PC).
// Once a key exists, anything outside this web page must send it.
function authorized(req) {
  if (!data.keys.length) return true;
  if (req.headers['sec-fetch-site'] === 'same-origin') return true;
  const h = req.headers.authorization || '';
  const k = h.startsWith('Bearer ') ? h.slice(7) : req.headers['x-api-key'];
  if (!k) return false;
  const hash = crypto.createHash('sha256').update(k).digest('hex');
  const hit = data.keys.find((x) => x.hash === hash);
  if (hit) { hit.lastUsed = Date.now(); return true; }
  return false;
}

// Stops other websites from driving this API through your browser (cross-site requests, DNS rebinding).
// Only requests whose Host is this machine, and that are not cross-site, get through.
function sameMachine(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  const okHost = ['localhost', '127.0.0.1', '[::1]'].includes(host) || (HOST === '0.0.0.0' && !!host);
  if (!okHost) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) return false;
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return false; } catch { return false; } }
  return true;
}

async function api(req, res, url) {
  const p = url.pathname;
  const q = url.searchParams;
  if (!sameMachine(req)) return send(res, 403, { error: 'Blocked: cross-site request' });
  if (!authorized(req)) return send(res, 401, { error: 'Missing or wrong API key' });

  if (p === '/api/status' && req.method === 'GET') return send(res, 200, { ...(await kuku.status()), version: 2 });
  if (p === '/api/session/export' && req.method === 'GET') { const s = await kuku.exportSession(true); return send(res, s ? 200 : 404, s || { error: 'No logged-in kuku session yet. Log in once in the Chrome window.' }); }
  if (p === '/api/session/import' && req.method === 'POST') { try { kuku.importSession(await readBody(req)); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); } }
  if (p === '/api/account' && req.method === 'GET') return send(res, 200, await kuku.account());

  // Log in to another InstAddr account. remember:true keeps ID+password in .data.json (local, gitignored)
  // so the account shows up under "Saved accounts" for one-click switching.
  if (p === '/api/login' && req.method === 'POST') {
    const b = await readBody(req);
    let { id, password } = b;
    if (!password && id) password = (data.saved.find((s) => s.id === id) || {}).password;
    const r = await kuku.login({ id, password, confirmcode: b.confirmcode || '', sync: b.sync === 'no' ? 'no' : 'yes' });
    if (r.ok && b.remember) {
      const hit = data.saved.find((s) => s.id === id);
      if (hit) hit.password = password; else data.saved.push({ id, password });
      save();
    }
    return send(res, r.ok ? 200 : 202, r);
  }
  if (p === '/api/logout' && req.method === 'POST') return send(res, 200, await kuku.logout());
  if (p === '/api/saved' && req.method === 'GET') return send(res, 200, { saved: data.saved.map((s) => ({ id: s.id })) });
  const sv = p.match(/^\/api\/saved\/(.+)$/);
  if (sv && req.method === 'DELETE') {
    data.saved = data.saved.filter((s) => s.id !== decodeURIComponent(sv[1]));
    save();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/open' && req.method === 'POST') {
    await launch();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/domains' && req.method === 'GET') return send(res, 200, { domains: await kuku.domains() });

  if (p === '/api/addresses' && req.method === 'GET') return send(res, 200, { addresses: q.get('all') === '1' ? await kuku.listAllAddresses() : await kuku.listAddresses() });

  if (p === '/api/addresses' && req.method === 'POST') {
    const b = await readBody(req);
    const count = Math.min(Math.max(Number(b.count) || 1, 1), 20);
    const created = [];
    const errors = [];
    let taken = false;
    for (let i = 0; i < count; i++) {
      try {
        created.push(await kuku.createAddress({ mode: b.mode, user: b.user, domain: b.domain }));
      } catch (e) {
        errors.push(e.message);
        if (e.taken) taken = true;
        if (b.mode === 'manual') break;
      }
    }
    return send(res, created.length ? 200 : 400, { created, errors, taken, limit: errors.some((m) => /exceeded the maximum permitted number|maximum number of (e-?mail )?addresses/i.test(m)) });
  }

  if (p === '/api/addresses' && req.method === 'DELETE') {
    const b = await readBody(req);
    if (Array.isArray(b.addresses) && b.addresses.length) return send(res, 200, await kuku.deleteByAddress(b.addresses));
    const ids = Array.isArray(b.ids) ? b.ids : [];
    if (!ids.length) return send(res, 400, { error: 'ids is required' });
    return send(res, 200, await kuku.deleteAddresses(ids));
  }

  if (p === '/api/mails' && req.method === 'GET') {
    const out = await kuku.listMails({ page: Number(q.get('page') || 0), address: q.get('address') || '' });
    out.mails.forEach((m) => { m.isNew = !data.seen[m.id]; });
    if (q.get('markSeen') === '1') { out.mails.forEach((m) => { data.seen[m.id] = 1; }); save(); }
    return send(res, 200, out);
  }

  const one = p.match(/^\/api\/mails\/([A-Za-z0-9_-]+)$/);
  if (one && req.method === 'GET') {
    const key = q.get('key');
    if (!key) return send(res, 400, { error: 'key is required (it comes with each item from /api/mails)' });
    const m = await kuku.readMail(one[1], key);
    if (q.get('html') !== '1') delete m.html;
    return send(res, 200, m);
  }

  // Wait until a mail arrives (handy for scripts): GET /api/wait?address=...&timeout=60
  if (p === '/api/wait' && req.method === 'GET') {
    const address = q.get('address') || '';
    const until = Date.now() + Math.min(Number(q.get('timeout') || 60), 300) * 1000;
    const known = new Set((await kuku.listMails({ address })).mails.map((m) => m.id));
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 4000));
      const now = (await kuku.listMails({ address })).mails.filter((m) => !known.has(m.id));
      if (now.length) {
        const m = now[0];
        return send(res, 200, { mail: m, content: q.get('read') === '0' ? undefined : { ...(await kuku.readMail(m.id, m.key)), html: undefined } });
      }
    }
    return send(res, 408, { error: 'No new mail before the timeout' });
  }

  // Just the code: GET /api/otp?address=...&timeout=90&from=mangatoon&digits=6
  if (p === '/api/otp' && req.method === 'GET') {
    const address = q.get('address') || '';
    const from = (q.get('from') || '').toLowerCase();
    const digits = Number(q.get('digits') || 0);
    const until = Date.now() + Math.min(Number(q.get('timeout') || 90), 300) * 1000;
    const known = new Set((await kuku.listMails({ address })).mails.map((m) => m.id));
    while (Date.now() < until) {
      const fresh = (await kuku.listMails({ address })).mails.filter((m) => !known.has(m.id));
      for (const m of fresh) {
        known.add(m.id);
        if (from && !(m.from + ' ' + m.subject).toLowerCase().includes(from)) continue;
        const c = await kuku.readMail(m.id, m.key);
        if (address && !/[a-z0-9._%+-]+@[a-z0-9.-]+/i.test(m.to || '') && !c.text.toLowerCase().includes(address.trim().toLowerCase())) continue;   // unknown recipient: the text must name this address
        const codes = digits ? c.codes.filter((x) => x.length === digits) : c.codes;
        if (codes.length) return send(res, 200, { otp: codes[0], codes, from: m.from, subject: m.subject, id: m.id });
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    return send(res, 408, { error: 'No code arrived before the timeout' });
  }

  if (p === '/api/keys' && req.method === 'GET') {
    return send(res, 200, { keys: data.keys.map((k) => ({ id: k.id, name: k.name, created: k.created, lastUsed: k.lastUsed || null, preview: k.preview })) });
  }
  if (p === '/api/keys' && req.method === 'POST') {
    const b = await readBody(req);
    const key = 'ia_' + crypto.randomBytes(24).toString('hex');
    const rec = {
      id: crypto.randomBytes(4).toString('hex'),
      name: String(b.name || 'key').slice(0, 40),
      hash: crypto.createHash('sha256').update(key).digest('hex'),
      preview: key.slice(0, 7) + '…' + key.slice(-4),
      created: Date.now()
    };
    data.keys.push(rec);
    save();
    return send(res, 200, { id: rec.id, name: rec.name, key, note: 'Copy it now. It is not shown again.' });
  }
  const del = p.match(/^\/api\/keys\/([a-f0-9]+)$/);
  if (del && req.method === 'DELETE') {
    data.keys = data.keys.filter((k) => k.id !== del[1]);
    save();
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'Not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = url.pathname === '/' ? '/index.html' : url.pathname;
    f = path.normalize(path.join(PUB, f));
    if (!f.startsWith(PUB) || !fs.existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}).listen(PORT, HOST, () => console.log(`instaddr running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
