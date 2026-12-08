// App login: one owner, an ID and a password. The password is never stored, only a scrypt hash,
// kept in .auth.json (git-ignored) and mirrored to MongoDB so a new computer knows you.
// Sessions are a signed cookie (HttpOnly, SameSite=Strict), so they survive a restart and other websites cannot use them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const license = require('./license');

const FILE = path.join(__dirname, '.auth.json');
const COOKIE = 'mv_auth';
const MAX_AGE = 30 * 24 * 3600; // seconds

function read() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function write(d) { fs.writeFileSync(FILE, JSON.stringify(d, null, 2)); }
function secret() {
  const d = read();
  if (!d.secret) { d.secret = crypto.randomBytes(32).toString('hex'); write(d); }
  return d.secret;
}
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const norm = (id) => String(id || '').trim().toLowerCase();

const user = () => read().user || null;
const hasUser = () => Boolean(user());

// On a new computer there is no local file yet: ask MongoDB whether an owner exists.
async function ensureLoaded() {
  if (hasUser()) return;
  try {
    const d = await license.db();
    const u = await d.collection('mobi_users').findOne({});
    if (u) write({ ...read(), user: { id: u.id, salt: u.salt, hash: u.hash } });
  } catch {}
}

const viaRelay = (req) => Boolean(req.headers['x-mv-relay']);
const isLocal = (req) => !viaRelay(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

async function setup(id, password) {
  id = norm(id);
  if (!/^[a-z0-9._@-]{3,40}$/.test(id)) throw new Error('ID: 3 to 40 letters, numbers or . _ - @');
  if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters.');
  await ensureLoaded();
  if (hasUser()) throw new Error('A login already exists.');
  const salt = crypto.randomBytes(16).toString('hex');
  const u = { id, salt, hash: hashPw(password, salt) };
  write({ ...read(), user: u });
  try { const d = await license.db(); await d.collection('mobi_users').updateOne({ id }, { $set: { ...u, createdAt: new Date() } }, { upsert: true }); } catch {}
  return u.id;
}

/* ---- brute-force guard: 6 wrong tries from one address = 2 minute pause ---- */
const fails = new Map();
function throttled(ip) { const f = fails.get(ip); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
function noteFail(ip) { const f = fails.get(ip) || { n: 0, until: 0 }; f.n++; if (f.n >= 6) { f.until = Date.now() + 120000; f.n = 0; } fails.set(ip, f); }

function login(req, id, password) {
  const ip = (viaRelay(req) ? 'r:' + (req.headers['x-mv-ip'] || '?') : req.socket.remoteAddress) || '?';
  const wait = throttled(ip);
  if (wait) throw new Error(`Too many tries. Wait ${wait}s.`);
  const u = user();
  const ok = u && norm(id) === u.id && safeEq(hashPw(password, u.salt), u.hash);
  if (!ok) { noteFail(ip); throw new Error('Wrong ID or password.'); }
  fails.delete(ip);
  return cookieFor(u.id, viaRelay(req));
}

function sign(payload) { return crypto.createHmac('sha256', secret()).update(payload).digest('base64url'); }
function cookieFor(id, secure) {
  const p = Buffer.from(JSON.stringify({ u: id, e: Date.now() + MAX_AGE * 1000 })).toString('base64url');
  return `${COOKIE}=${p}.${sign(p)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${MAX_AGE}${secure ? '; Secure' : ''}`;
}
const clearCookie = () => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

// Who is making this request? Returns the user id, or null.
function who(req) {
  const m = /(?:^|;\s*)mv_auth=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const [p, s] = m[1].split('.');
  if (!p || !s || !safeEq(sign(p), s)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    const u = user();
    return d.e > Date.now() && u && d.u === u.id ? d.u : null;
  } catch { return null; }
}

// The license key is kept with the login in the database, so a new computer gets it back after you sign in.
async function saveLicenseKey(id, key) {
  if (!id || !key) return;
  try { const d = await license.db(); await d.collection('mobi_users').updateOne({ id }, { $set: { licenseKey: String(key) } }); } catch {}
}
async function restoreLicense(id) {
  try {
    const d = await license.db();
    const u = await d.collection('mobi_users').findOne({ id: norm(id) });
    const key = u && u.licenseKey;
    if (!key || license.savedKey() === key) return false;
    if (license.savedKey() && await license.isValid()) return false;   // this computer already has a working key
    const r = await license.activate(key);
    return Boolean(r && r.ok);
  } catch { return false; }
}

async function changePassword(id, current, next) {
  const u = user();
  if (!u || !safeEq(hashPw(current, u.salt), u.hash)) throw new Error('Current password is wrong.');
  if (String(next || '').length < 8) throw new Error('New password must be at least 8 characters.');
  const salt = crypto.randomBytes(16).toString('hex');
  const nu = { id: u.id, salt, hash: hashPw(next, salt) };
  write({ ...read(), user: nu });
  try { const d = await license.db(); await d.collection('mobi_users').updateOne({ id: u.id }, { $set: { ...nu, updatedAt: new Date() } }, { upsert: true }); } catch {}
}

module.exports = { saveLicenseKey, restoreLicense, hasUser, ensureLoaded, setup, login, who, clearCookie, changePassword, isLocal, user };
