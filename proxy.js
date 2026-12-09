// Proxy support with zero dependencies: SOCKS5, SOCKS4 and HTTP CONNECT tunnels,
// protocol auto-detection, and a pool that fails over (or rotates) between proxies.
const net = require('net');
const tls = require('tls');
const dns = require('dns');
const https = require('https');

const HOST = process.env.MT_HOST || 'api.itoon.org';
const HTTP_FIRST_PORTS = new Set([80, 3128, 3129, 8000, 8080, 8081, 8888, 9090]);
const MAX_PROXIES = 500;

/* ------------------------------------------------------------------ parsing */

function parseLine(raw) {
  let s = String(raw || '').trim();
  if (!s || s.startsWith('#')) return null;
  let proto = 'auto';
  const m = s.match(/^(socks5h?|socks4a?|https?|http):\/\//i);
  if (m) {
    const p = m[1].toLowerCase();
    proto = p.startsWith('socks5') ? 'socks5' : p.startsWith('socks4') ? 'socks4' : 'http';
    s = s.slice(m[0].length);
  }
  s = s.replace(/\/+$/, '');
  const isPort = (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535;
  const isHost = (v) => /^[a-z0-9.-]+$/i.test(v);
  let host, port, user = '', pass = '';

  const at = s.lastIndexOf('@');
  if (at > -1) {
    // user:pass@host:port
    const cred = s.slice(0, at);
    const i = cred.indexOf(':');
    user = i > -1 ? cred.slice(0, i) : cred;
    pass = i > -1 ? cred.slice(i + 1) : '';
    s = s.slice(at + 1);
    const j = s.lastIndexOf(':');
    if (j < 1) return null;
    host = s.slice(0, j).trim();
    port = s.slice(j + 1);
  } else {
    const parts = s.split(':');
    if (parts.length === 2) {
      [host, port] = parts;                                   // host:port
    } else if (parts.length >= 3 && isHost(parts[0]) && isPort(parts[1])) {
      host = parts[0]; port = parts[1];                       // host:port:user[:pass]
      user = parts[2];
      pass = parts.slice(3).join(':');
    } else if (parts.length >= 4 && isPort(parts[parts.length - 1]) && isHost(parts[parts.length - 2])) {
      host = parts[parts.length - 2];                         // user:pass:host:port
      port = parts[parts.length - 1];
      user = parts[0];
      pass = parts.slice(1, -2).join(':');
    } else {
      return null;
    }
  }
  if (!isHost(host) || !isPort(port)) return null;
  return { host, port: Number(port), proto, user, pass };
}

function parseList(text) {
  const seen = new Set();
  const list = [];
  let invalid = 0;
  for (const line of String(text || '').split(/[\r\n,;\s]+/)) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) { invalid++; continue; }
    const key = keyOf(p);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(p);
    if (list.length >= MAX_PROXIES) break;
  }
  return { list, invalid };
}

// Same gateway with different logins (e.g. per-country usernames) counts as distinct proxies.
function keyOf(p) { return `${p.user ? p.user + '@' : ''}${p.host}:${p.port}`; }

/* ---------------------------------------------------------------- handshakes */

// Reads exact byte counts off a socket, one chunk at a time.
function makeReader(sock) {
  let buf = Buffer.alloc(0);
  let waiter = null;
  let error = null;
  const wake = () => { if (waiter) { const w = waiter; waiter = null; w(); } };
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); wake(); });
  sock.on('error', (e) => { error = e; wake(); });
  sock.on('close', () => { error = error || new Error('proxy closed the connection'); wake(); });
  return {
    async take(n) {
      while (buf.length < n) {
        if (error) throw error;
        await new Promise((r) => { waiter = r; });
      }
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      return out;
    },
    async until(marker, limit = 8192) {
      for (;;) {
        const i = buf.indexOf(marker);
        if (i > -1) {
          const out = buf.subarray(0, i + marker.length);
          buf = buf.subarray(i + marker.length);
          return out;
        }
        if (buf.length > limit) throw new Error('bad proxy reply');
        if (error) throw error;
        await new Promise((r) => { waiter = r; });
      }
    },
    leftover() { return buf; },
    detach() { sock.removeAllListeners('data'); sock.removeAllListeners('close'); }
  };
}

async function socks5(sock, rd, p, host, port) {
  const useAuth = Boolean(p.user);
  sock.write(useAuth ? Buffer.from([5, 2, 0, 2]) : Buffer.from([5, 1, 0]));
  const sel = await rd.take(2);
  if (sel[0] !== 5) throw new Error('not a SOCKS5 proxy');
  if (sel[1] === 2) {
    const u = Buffer.from(p.user);
    const w = Buffer.from(p.pass || '');
    sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([w.length]), w]));
    const ar = await rd.take(2);
    if (ar[1] !== 0) throw new Error('proxy login rejected');
  } else if (sel[1] !== 0) {
    throw new Error('proxy needs a login');
  }
  const h = Buffer.from(host);
  const req = Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]);
  sock.write(req);
  const head = await rd.take(4);
  if (head[1] !== 0) throw new Error(`SOCKS5 refused (code ${head[1]})`);
  const atyp = head[3];
  await rd.take(atyp === 1 ? 6 : atyp === 4 ? 18 : (await rd.take(1))[0] + 2);
}

async function socks4(sock, rd, p, host, port) {
  const ip = await new Promise((res, rej) =>
    dns.lookup(host, { family: 4 }, (e, a) => (e ? rej(e) : res(a))));
  const parts = ip.split('.').map(Number);
  sock.write(Buffer.concat([
    Buffer.from([4, 1, port >> 8, port & 255, ...parts]),
    Buffer.from(p.user || ''), Buffer.from([0])
  ]));
  const r = await rd.take(8);
  if (r[0] !== 0 || r[1] !== 0x5a) throw new Error('SOCKS4 refused');
}

async function httpConnect(sock, rd, p, host, port) {
  let req = `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n`;
  if (p.user) req += `Proxy-Authorization: Basic ${Buffer.from(`${p.user}:${p.pass}`).toString('base64')}\r\n`;
  sock.write(`${req}\r\n`);
  const head = (await rd.until('\r\n\r\n')).toString('latin1');
  if (!/^HTTP\/1\.[01] 200/.test(head)) throw new Error(`HTTP proxy refused (${head.slice(9, 12) || '?'})`);
}

const HANDSHAKES = { socks5, socks4, http: httpConnect };

function tcpConnect(p, timeout) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: p.host, port: p.port });
    const fail = (e) => { sock.destroy(); const err = e instanceof Error ? e : new Error(String(e)); err.tcp = true; reject(err); };
    sock.setTimeout(timeout, () => fail(new Error('connect timeout')));
    sock.once('error', fail);
    sock.once('connect', () => {
      sock.removeListener('error', fail);
      sock.setTimeout(0);
      sock.setNoDelay(true);
      resolve(sock);
    });
  });
}

function protoOrder(p) {
  if (p.proto && p.proto !== 'auto') return [p.proto];
  return HTTP_FIRST_PORTS.has(p.port) ? ['http', 'socks5', 'socks4'] : ['socks5', 'socks4', 'http'];
}

// Opens a raw tunnel to host:port through proxy p. Tries each protocol until one answers.
// A real proxy handshakes in well under a second, so the handshake window is kept short:
// that stops a half-dead proxy (accepts TCP, then ignores us) from wasting the full
// timeout on every protocol in turn.
async function openTunnel(p, host, port, timeout = 6000) {
  const handshakeTimeout = Math.min(timeout, 3500);
  let lastErr = new Error('proxy failed');
  for (const proto of protoOrder(p)) {
    let sock;
    try {
      sock = await tcpConnect(p, timeout);
    } catch (e) {
      e.proxyFail = true;
      throw e; // proxy unreachable: no point trying other protocols
    }
    const rd = makeReader(sock);
    const timer = setTimeout(() => sock.destroy(new Error('handshake timeout')), handshakeTimeout);
    try {
      await HANDSHAKES[proto](sock, rd, p, host, port);
      clearTimeout(timer);
      rd.detach();
      p.detected = proto;
      return sock;
    } catch (e) {
      clearTimeout(timer);
      sock.destroy();
      lastErr = e;
    }
  }
  lastErr.proxyFail = true;
  throw lastErr;
}

/* --------------------------------------------------------------- https agent */

class ProxyAgent extends https.Agent {
  constructor(proxy, opts = {}) {
    super({ keepAlive: true, maxSockets: Infinity, keepAliveMsecs: 30000, ...opts });
    this.proxy = proxy;
  }
  createConnection(options, cb) {
    const host = options.hostname || options.host || HOST;
    const port = Number(options.port) || 443;
    openTunnel(this.proxy, host, port)
      .then((raw) => {
        const secure = tls.connect({ socket: raw, servername: host });
        const onErr = (e) => { e.proxyFail = true; cb(e); };
        secure.once('error', onErr);
        secure.once('secureConnect', () => { secure.removeListener('error', onErr); cb(null, secure); });
      })
      .catch((e) => cb(e));
  }
}

/* ---------------------------------------------------------------------- pool */

const STRIKE_LIMIT = 2;

class ProxyPool {
  // cfg: { mode: 'failover' | 'rotate', fallbackDirect: bool, list: [{host, port, proto, user, pass}] }
  constructor(cfg) {
    this.mode = cfg.mode === 'rotate' ? 'rotate' : 'failover';
    this.fallbackDirect = Boolean(cfg.fallbackDirect);
    this.items = (cfg.list || []).map((p) => ({
      key: keyOf(p),
      p: { ...p, proto: p.detected || p.proto || 'auto' },
      agent: null,
      strikes: 0,
      downs: 0,
      until: 0,
      ok: 0,
      fail: 0
    }));
    this.cursor = this.items.length ? Math.floor(Math.random() * this.items.length) : 0;
    this.switches = 0;
    this.last = null;
  }

  get size() { return this.items.length; }

  alive() {
    const now = Date.now();
    return this.items.filter((x) => x.until <= now).length;
  }

  agentOf(it) {
    if (!it.agent) it.agent = new ProxyAgent(it.p);
    return it.agent;
  }

  // Returns the proxy entry to use for the next request, or null for "go direct".
  pick() {
    const n = this.items.length;
    if (!n) return null;
    const now = Date.now();
    let chosen = null;
    const start = this.mode === 'rotate' ? (this.cursor + 1) % n : this.cursor;
    for (let k = 0; k < n; k++) {
      const it = this.items[(start + k) % n];
      if (it.until <= now) { chosen = it; this.cursor = (start + k) % n; break; }
    }
    if (!chosen) {
      if (this.fallbackDirect) return null;
      // Everything is cooling down: retry whichever recovers first rather than stalling.
      chosen = this.items.reduce((a, b) => (a.until <= b.until ? a : b));
      this.cursor = this.items.indexOf(chosen);
    }
    if (this.last && this.last !== chosen) this.switches++;
    this.last = chosen;
    return chosen;
  }

  good(it) {
    it.ok++;
    it.strikes = 0;
    it.downs = 0;
    it.until = 0;
  }

  // hard = the proxy itself failed. soft = the target pushed back through it (429/5xx).
  bad(it, hard = true) {
    it.fail++;
    it.strikes += hard ? STRIKE_LIMIT : 1;
    const soft = !hard;
    if (it.strikes >= STRIKE_LIMIT) {
      it.downs++;
      const secs = soft ? 8 : Math.min(180, 6 * 2 ** Math.min(it.downs - 1, 5));
      it.until = Date.now() + secs * 1000;
      it.strikes = 0;
    }
    if (this.mode === 'failover' && this.items[this.cursor] === it) {
      this.cursor = (this.cursor + 1) % this.items.length; // move off a struggling proxy
    }
  }

  snapshot() {
    const now = Date.now();
    return this.items.map((x) => ({
      key: x.key,
      ok: x.ok,
      fail: x.fail,
      state: x.until > now ? 'down' : 'up',
      proto: x.p.proto === 'auto' ? '' : x.p.proto
    }));
  }

  destroy() {
    for (const it of this.items) if (it.agent) it.agent.destroy();
  }
}

/* ------------------------------------------------------------------- testing */

// Checks one proxy end to end: tunnel + TLS handshake with the real API host.
async function testProxy(p, timeout = 7000) {
  const t0 = Date.now();
  let raw;
  try {
    raw = await openTunnel(p, HOST, 443, timeout);
    await new Promise((resolve, reject) => {
      const s = tls.connect({ socket: raw, servername: HOST });
      const timer = setTimeout(() => { s.destroy(); reject(new Error('TLS timeout')); }, timeout);
      s.once('secureConnect', () => { clearTimeout(timer); s.destroy(); resolve(); });
      s.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
    return { ok: true, ms: Date.now() - t0, proto: p.detected || p.proto };
  } catch (e) {
    if (raw) raw.destroy();
    return { ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 60) };
  }
}

async function testAll(proxies, concurrency = 12) {
  const out = new Array(proxies.length);
  let next = 0;
  async function lane() {
    while (next < proxies.length) {
      const i = next++;
      const p = { ...proxies[i] };
      const r = await testProxy(p);
      out[i] = { ...r, detected: r.ok ? p.detected : undefined };
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, proxies.length) }, lane));
  return out;
}


// Best of 3, but stop as soon as the answer is clear: pass+pass keeps it, fail+fail drops it,
// and only a split result needs the third test. Many proxies are tested at the same time.
async function cleanAll(proxies, { concurrency = 60, timeout = 5000, onProgress, stopped } = {}) {
  const out = new Array(proxies.length);
  let next = 0, finished = 0;
  async function lane() {
    while (next < proxies.length && !(stopped && stopped())) {
      const i = next++;
      const p = { ...proxies[i] };
      let pass = 0, fail = 0, ms = 0, error = '';
      for (let n = 0; n < 3 && pass < 2 && fail < 2 && !(stopped && stopped()); n++) {
        const r = await testProxy(p, timeout);
        if (r.ok) { pass++; ms += r.ms; } else { fail++; error = r.error || error; }
      }
      if (stopped && stopped() && pass + fail < 3 && pass < 2 && fail < 2) continue;   // cut short: this one is not judged
      out[i] = { ok: pass >= 2, passed: pass, tests: pass + fail, ms: pass ? Math.round(ms / pass) : 0, proto: p.detected, error: pass >= 2 ? undefined : (error || 'did not work') };
      finished++;
      if (onProgress) { try { onProgress(finished, proxies.length); } catch {} }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, proxies.length) }, lane));
  return out;
}

module.exports = { cleanAll, parseList, parseLine, keyOf, ProxyPool, ProxyAgent, testProxy, testAll, openTunnel };
