// License gate. The key is checked against MongoDB (the same `licenses` collection jules-api/jules-admin use),
// locked to this computer (HWID) on first use, and re-checked every few minutes so a revoked key stops working.
// Only licenses with product "mobi-views" open this app. Your other licenses are never read for access.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

const FILE = path.join(__dirname, '.license.json'); // { mongoUri, key }  (git-ignored: holds secrets)
const DB_NAME = 'jules-licensing';
const PRODUCT = 'mobi-views';
const RECHECK_MS = 5 * 60 * 1000;

function readCfg() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function writeCfg(c) { fs.writeFileSync(FILE, JSON.stringify(c, null, 2)); }
const cfg = () => ({ ...readCfg(), mongoUri: process.env.MONGO_URI || readCfg().mongoUri || '' });

/* ----------------------------------------------------------------- device id */
function hwid() {
  const nets = Object.values(os.networkInterfaces()).flat().filter((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00');
  const mac = nets.map((n) => n.mac).sort()[0] || '';
  const cpu = (os.cpus()[0] || {}).model || '';
  return crypto.createHash('sha256').update([os.hostname(), os.platform(), os.arch(), mac, cpu].join('|')).digest('hex').slice(0, 32);
}

/* ------------------------------------------------------------------ database */
let client = null;
let connecting = null;
async function db() {
  const uri = cfg().mongoUri;
  if (!uri) throw new Error('no_database');
  if (!client) {
    if (!connecting) {
      connecting = (async () => {
        const c = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
        await c.connect();
        client = c;
        return c;
      })().finally(() => { connecting = null; });
    }
    await connecting;
  }
  return client.db(DB_NAME);
}

// First run on a new computer: the database address is typed once in the app and kept in .license.json.
async function setDatabase(uri) {
  uri = String(uri || '').trim();
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw new Error('That is not a MongoDB address. It starts with mongodb:// or mongodb+srv://');
  const c = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  try { await c.connect(); await c.db(DB_NAME).command({ ping: 1 }); }
  catch (e) { try { await c.close(); } catch {} throw new Error('Could not connect: ' + String(e.message || e).slice(0, 120)); }
  if (client) { try { await client.close(); } catch {} }
  client = c;
  writeCfg({ ...readCfg(), mongoUri: uri });
}
const hasDatabase = () => Boolean(cfg().mongoUri);
// Public address of the gateway that hands the database address to a computer that knows your ID and password.
function relaySettings() { const c = cfg(); return { key: c.relayKey || '', on: c.relay === true || process.env.MOBI_RELAY === '1' }; }
function saveRelayKey(key) { if (key) writeCfg({ ...readCfg(), relayKey: String(key) }); }
function bootUrl() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'defaults.json'), 'utf8')).bootUrl || ''; } catch { return ''; } }

/* ---------------------------------------------------------------- validation */
const MESSAGES = {
  key_required: 'Enter your license key.',
  key_not_found: 'That license key does not exist.',
  wrong_product: 'That key is not for this app.',
  key_inactive: 'This license has been turned off.',
  key_expired: 'This license has expired.',
  hwid_mismatch: 'This license is already locked to another computer. Reset it first (node license-admin.js reset).',
  no_database: 'No database is set up. Put MONGO_URI in .license.json.',
  db_unreachable: 'Could not reach the license database. Check the internet connection.'
};

async function check(key, { log = false, takeover = false } = {}) {
  key = String(key || '').trim();
  if (!key) return { ok: false, code: 'key_required' };
  let d;
  try { d = await db(); } catch (e) { return { ok: false, code: e.message === 'no_database' ? 'no_database' : 'db_unreachable' }; }
  const licenses = d.collection('licenses');
  const lic = await licenses.findOne({ key });
  if (!lic) return { ok: false, code: 'key_not_found' };
  if (lic.product !== PRODUCT) return { ok: false, code: 'wrong_product' };
  if (!lic.isActive) return { ok: false, code: 'key_inactive' };

  const me = hwid();
  const updates = {};
  if (!lic.hwid) { updates.hwid = me; lic.hwid = me; }
  else if (lic.hwid !== me) {
    // Signing in with the account the key belongs to moves the key to this computer. The other one stops until it signs in again.
    if (!takeover) return { ok: false, code: 'hwid_mismatch' };
    updates.hwid = me; lic.hwid = me;
  }

  const now = new Date();
  let expiry = lic.expiresAt ? new Date(lic.expiresAt) : null;
  if (lic.type === 'timer') {
    if (!lic.firstUsedAt) {
      expiry = new Date(now.getTime() + (Number(lic.durationMinutes) || 1440) * 60000);
      updates.firstUsedAt = now;
      updates.expiresAt = expiry;
    } else if (!expiry || now > expiry) return { ok: false, code: 'key_expired' };
  } else if (expiry && now > expiry) return { ok: false, code: 'key_expired' };

  if (Object.keys(updates).length) await licenses.updateOne({ _id: lic._id }, { $set: updates });
  if (log) {
    try { await d.collection('logs').insertOne({ licenseId: lic._id, action: 'VALIDATE_SUCCESS', details: { app: PRODUCT, hwid: me }, hwid: me, timestamp: now }); } catch {}
  }
  return { ok: true, id: String(lic._id), owner: lic.owner || 'Owner', type: lic.type || 'standard', expiresAt: expiry ? expiry.toISOString() : null };
}

/* ------------------------------------------------------------------- state */
let state = { valid: false, checkedAt: 0 };
let inflight = null;
const listeners = [];
const onValid = (fn) => listeners.push(fn);

async function refresh() {
  const key = cfg().key;
  if (!key) { state = { valid: false, checkedAt: Date.now(), message: '' }; return state; }
  let r;
  try { r = await check(key); } catch { r = { ok: false, code: 'db_unreachable' }; }
  const wasValid = state.valid;
  if (r.ok) state = { valid: true, checkedAt: Date.now(), id: r.id, owner: r.owner, type: r.type, expiresAt: r.expiresAt, hwid: hwid() };
  else if (r.code === 'db_unreachable' && state.valid) state = { ...state, checkedAt: Date.now(), offline: true }; // keep working through a short outage
  else state = { valid: false, checkedAt: Date.now(), code: r.code, message: MESSAGES[r.code] || r.code };
  if (state.valid && !wasValid) for (const fn of listeners) { try { await fn(state); } catch (e) { console.error('license hook:', e.message); } }
  return state;
}

// True when the app may be used. Re-checks the database at most every 5 minutes.
async function isValid() {
  if (state.checkedAt && Date.now() - state.checkedAt < RECHECK_MS) return state.valid;
  if (!inflight) inflight = refresh().finally(() => { inflight = null; });
  await inflight;
  return state.valid;
}

async function activate(key, opts = {}) {
  const r = await check(key, { log: true, takeover: Boolean(opts.takeover) });
  if (!r.ok) return { ok: false, code: r.code, message: MESSAGES[r.code] || r.code };
  writeCfg({ ...readCfg(), key: String(key).trim() });
  state = { valid: false, checkedAt: 0 };
  await refresh();
  return { ok: true, ...publicState() };
}

function deactivate() {
  const c = readCfg();
  delete c.key;
  writeCfg(c);
  state = { valid: false, checkedAt: Date.now() };
}

function publicState() {
  const { valid, owner, type, expiresAt, offline, message, code } = state;
  return { valid, owner, type, expiresAt, offline: Boolean(offline), message, code, device: hwid().slice(0, 8), hasKey: Boolean(cfg().key), hasDatabase: Boolean(cfg().mongoUri) };
}

const current = () => state;

const savedKey = () => String(cfg().key || "");
module.exports = { relaySettings, saveRelayKey, bootUrl, setDatabase, hasDatabase, savedKey, isValid, refresh, activate, deactivate, publicState, current, onValid, db, hwid, check, PRODUCT, DB_NAME };
