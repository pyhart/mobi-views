// Talks to the local instaddr app (../instaddr) to get a throwaway address and read its OTP.
// Start it separately (npm start in the instaddr folder) and log in once in the Chrome window it opens.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = (process.env.INSTADDR_URL || 'http://127.0.0.1:8801').replace(/\/$/, '');
const KEY = process.env.INSTADDR_KEY || '';
const CFG = path.join(__dirname, '.create.json'); // holds the shared password; git-ignored


// npm start brings instaddr up too, if it sits next to this folder (or INSTADDR_DIR points to it)
// and is not running yet. It keeps running on its own, so Chrome and the kuku login stay put.
async function ensureInstaddr() {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(BASE)) return 'remote';
  try { const r = await fetch(BASE + '/api/status', { signal: AbortSignal.timeout(2000) }); if (r.status) return 'running'; } catch {}
  const dir = process.env.INSTADDR_DIR || path.join(__dirname, '..', 'instaddr');
  const entry = path.join(dir, 'server.js');
  if (!fs.existsSync(entry)) return 'missing';
  try {
    const child = require('child_process').spawn(process.execPath, [entry], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return 'started';
  } catch { return 'failed'; }
}

async function call(p, opt = {}, ms = 15000) {
  const headers = { 'content-type': 'application/json' };
  if (KEY) headers.authorization = `Bearer ${KEY}`;
  let r;
  try {
    r = await fetch(BASE + p, { ...opt, headers, signal: AbortSignal.timeout(ms) });
  } catch {
    throw new Error(`Can't reach instaddr at ${BASE}. Start it (npm start in the instaddr folder) first.`);
  }
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

const DEFAULTS = { prefix: 'cindrella029', next: 1, off: [], last: '', box: '', proxy: true, randomProfile: true };
function config() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch {}
  let dirty = false;
  if (!c.password) { c.password = crypto.randomBytes(9).toString('base64url') + 'a1'; dirty = true; }
  for (const k of Object.keys(DEFAULTS)) if (c[k] === undefined) { c[k] = DEFAULTS[k]; dirty = true; }
  if (dirty) { try { fs.writeFileSync(CFG, JSON.stringify(c, null, 2)); } catch {} }
  return c;
}

// Change prefix / next number / switched-off domains / last-used domain. Saved locally and in MongoDB.
function saveSettings(patch) {
  const c = config();
  if (patch.prefix !== undefined) {
    const p = String(patch.prefix).trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,24}$/.test(p)) throw new Error('Prefix: letters, numbers, dot, dash or underscore (up to 25).');
    c.prefix = p;
  }
  if (patch.next !== undefined) {
    const n = Math.floor(Number(patch.next));
    if (!(n >= 0 && n <= 99999)) throw new Error('Next number must be between 0 and 99999.');
    c.next = n;
  }
  if (Array.isArray(patch.off)) c.off = [...new Set(patch.off.map((d) => String(d).toLowerCase()))];
  if (patch.last !== undefined) c.last = String(patch.last).toLowerCase();
  if (patch.randomProfile !== undefined) c.randomProfile = Boolean(patch.randomProfile);
  if (patch.proxy !== undefined) c.proxy = Boolean(patch.proxy);
  if (patch.box !== undefined) c.box = String(patch.box);
  fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
  cloud.push('config', () => [config()], () => 'create');
  return c;
}

const cloud = require('./cloud');
const BOXES = path.join(__dirname, '.mailboxes.json'); // kuku accounts you chose to remember (git-ignored)

// Saves the shared password and keeps the last few you used, newest first.
function setPassword(pw) {
  const c = config();
  c.password = String(pw);
  c.history = [c.password, ...(c.history || []).filter((x) => x !== c.password)].slice(0, 8);
  fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
  cloud.push('config', () => [config()], () => 'create');
  return c;
}

/* ---- remembered kuku accounts (ID + password), mirrored to MongoDB ---- */
function readBoxes() { try { const l = JSON.parse(fs.readFileSync(BOXES, 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
function writeBoxes(list) {
  fs.writeFileSync(BOXES, JSON.stringify(list, null, 2));
  cloud.push('mailbox', readBoxes, (b) => b.id);
}
const listMailboxes = () => readBoxes().map((b) => ({ id: b.id }));
const passwordOf = (id) => (readBoxes().find((b) => b.id === id) || {}).password || '';
function rememberMailbox(id, password) {
  const list = readBoxes();
  const hit = list.find((b) => b.id === id);
  if (hit) hit.password = password; else list.push({ id, password });
  writeBoxes(list);
}
function forgetMailbox(id) { writeBoxes(readBoxes().filter((b) => b.id !== id)); }

// Merge with what your license holds in MongoDB, then push the result. Runs once the license is valid.
async function syncFromCloud() {
  const boxes = readBoxes();
  for (const r of await cloud.pull('mailbox')) if (r && r.id && !boxes.find((b) => b.id === r.id)) boxes.push(r);
  fs.writeFileSync(BOXES, JSON.stringify(boxes, null, 2));
  cloud.markReady('mailbox');
  await cloud.pushNow('mailbox', boxes, (b) => b.id);

  const remote = (await cloud.pull('config'))[0];
  if (remote && remote.password) {
    const local = config();
    const history = [...new Set([...(remote.history || []), ...(local.history || [])])].slice(0, 8);
    const off = remote.off || local.off;
    fs.writeFileSync(CFG, JSON.stringify({ ...local, password: remote.password, history, prefix: remote.prefix || local.prefix, next: Math.max(Number(remote.next) || 0, Number(local.next) || 0), off, last: remote.last || local.last, box: remote.box || local.box }, null, 2));
  }
  cloud.markReady('config');
  await cloud.pushNow('config', [config()], () => 'create');
}

async function info() {
  const c = config();
  const out = { password: c.password, history: c.history || [], prefix: c.prefix, next: c.next, off: c.off, last: c.last, box: c.box, proxy: c.proxy !== false, randomProfile: c.randomProfile !== false, instaddr: BASE, ready: false, domains: [], problem: '', saved: listMailboxes() };
  try {
    const s = await call('/api/status');
    if (s.status !== 200) throw new Error('instaddr refused the request (API key needed? set INSTADDR_KEY)');
    if (!s.body.loggedIn) { out.problem = 'instaddr is running but not logged in. Open its page and log in in the Chrome window.'; return out; }
    const who = await call('/api/account').catch(() => null);
    if (who && who.status === 200 && who.body.id) { out.account = { id: who.body.id, recovery: who.body.recovery || '', twofa: who.body.twofa || '' }; out.box = who.body.id; if (c.box !== who.body.id) saveSettings({ box: who.body.id }); }
    const d = await call('/api/domains');
    out.domains = d.body.domains || [];
    out.ready = out.domains.length > 0;
    if (!out.ready) out.problem = 'instaddr returned no domains.';
  } catch (e) { out.problem = e.message; }
  return out;
}

// Create name@domain. Throws with the site's own message when the name is taken.
async function createAddress(user, domain) {
  const r = await call('/api/addresses', { method: 'POST', body: JSON.stringify({ mode: 'manual', user, domain }) }, 30000);
  const a = r.body.created && r.body.created[0];
  if (!a) {
    const e = new Error((r.body.errors && r.body.errors[0]) || r.body.error || 'Could not create the address');
    e.taken = Boolean(r.body.taken);
    throw e;
  }
  return a.address;
}

// Start waiting before the mail is sent; resolves with the code. Await it after sending.
function waitOtp(address, { from = 'mangatoon', timeout = 120 } = {}) {
  return call(`/api/otp?address=${encodeURIComponent(address)}&from=${encodeURIComponent(from)}&timeout=${timeout}`, {}, (timeout + 15) * 1000)
    .then((r) => {
      if (!r.body.otp) throw new Error(r.body.error || 'No code arrived');
      return r.body.otp;
    });
}

// Log the mailbox (kuku) account in or out, or list the accounts remembered by instaddr.
async function login({ id, password, remember, confirmcode }) {
  const cur = await account().catch(() => null);
  if (cur && cur.id && cur.id === String(id).trim()) return { ok: true, already: true };
  const r = await call('/api/login', { method: 'POST', body: JSON.stringify({ id, password, remember: Boolean(remember), confirmcode: confirmcode || '' }) }, 40000);
  if (r.status === 200 || r.status === 202) return r.body;
  throw new Error(r.body.error || 'Login failed');
}
async function account() {
  const r = await call('/api/account');
  if (r.status !== 200 || !r.body.id) throw new Error(r.body.error || 'Not logged in');
  return r.body;
}
async function logout() {
  const r = await call('/api/logout', { method: 'POST' }, 30000);
  if (r.status !== 200) throw new Error(r.body.error || 'Could not log out');
  return r.body;
}
module.exports = { ensureInstaddr, account, saveSettings, info, createAddress, waitOtp, setPassword, config, login, logout, listMailboxes, passwordOf, rememberMailbox, forgetMailbox, syncFromCloud };
