// Multi-account store and bulk login. Accounts live in .accounts.json (git-ignored: it holds
// passwords and tokens). The account you signed in with is mirrored in as the "primary" one.
const fs = require('fs');
const path = require('path');
const mt = require('./mt');

const FILE = path.join(__dirname, '.accounts.json');
const SESSION_FILE = path.join(__dirname, '.session.json');
const MAX_ACCOUNTS = 2000;

/* ------------------------------------------------------------------ storage */

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

let accounts = load();
let saveTimer = null;

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(FILE, JSON.stringify(accounts, null, 2)); } catch {}
  }, 300);
}

const norm = (email) => String(email || '').trim().toLowerCase();

// Mirrors the signed-in session into the list so it can be used for likes too.
function syncPrimary() {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch {}
  accounts = accounts.filter((a) => !a.primary || (s && s.token && norm(a.email) === norm(s.email || 'primary')));
  if (!s || !s.token) return;
  const email = s.email || 'primary';
  let a = accounts.find((x) => norm(x.email) === norm(email));
  if (!a) {
    a = { email, password: '' };
    accounts.unshift(a);
  }
  Object.assign(a, {
    primary: true,
    token: s.token,
    uid: s.uid || a.uid || '',
    nickname: s.nickname || a.nickname || '',
    device: s.device || a.device,
    status: 'ok',
    reason: '',
    label: '',
    detail: ''
  });
}

/* ------------------------------------------------------------------ parsing */

// One account per line: email:password (also accepts | ; , tab or a space between them).
// The password is everything after the first separator, so it may contain those characters.
function parseText(text) {
  const out = [];
  const invalid = [];
  const seen = new Set();
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = line.match(/^([^\s:|;,@]+@[^\s:|;,@]+\.[^\s:|;,@]+)[\s:|;,]+(.+)$/);
    if (!m) { invalid.push(i + 1); return; }
    const key = norm(m[1]);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ email: m[1], password: m[2] });
  });
  return { list: out, invalid };
}

/* ----------------------------------------------------------- failure reasons */

function classify(res) {
  const msg = String(res.message || '');
  const m = msg.toLowerCase();
  if (res.network) return { reason: 'network', label: 'Network error or timeout', retry: true };
  if (res.status === 429 || /too many|frequent|try again later|rate limit|too fast/.test(m)) {
    return { reason: 'rate_limited', label: 'Rate limited (too many attempts)', retry: true };
  }
  if (res.status >= 500) return { reason: 'server', label: `Server error (HTTP ${res.status})`, retry: true };
  if (/format/.test(m)) return { reason: 'bad_email', label: 'Invalid email format', retry: false };
  if (/incorrect|wrong|invalid password|not exist|not found|no such|not registered/.test(m)) {
    return { reason: 'bad_credentials', label: 'Wrong email or password', retry: false };
  }
  if (/ban|block|suspend|disabled|frozen|forbidden/.test(m)) {
    return { reason: 'blocked', label: 'Account blocked or disabled', retry: false };
  }
  return { reason: 'other', label: msg ? `Rejected: ${msg.slice(0, 80)}` : 'Rejected by the server', retry: false };
}

/* -------------------------------------------------------------- login engine */

const job = {
  running: false,
  total: 0,
  done: 0,
  ok: 0,
  fail: 0,
  inflight: 0,
  startedAt: 0,
  finishedAt: 0
};
let queue = [];
let stopFlag = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loginOne(a) {
  const device = a.device || mt.randomDevice();
  let last = { network: true, message: '' };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await mt.login(a.email, a.password, undefined, device);
      if (r.ok) {
        let nickname = a.nickname || '';
        try {
          const p = await mt.profile(r.token, undefined, device);
          nickname = p.data?.nickname || nickname;
          if (!r.uid && p.data?.id) r.uid = String(p.data.id);
        } catch {}
        Object.assign(a, {
          device, token: r.token, uid: r.uid, nickname,
          status: 'ok', reason: '', label: '', detail: '', at: Date.now()
        });
        return;
      }
      last = r;
    } catch (e) {
      last = { network: true, message: e.message };
    }
    const c = classify(last);
    if (!c.retry) break;
    await sleep(1200 * (attempt + 1) + Math.random() * 600);
  }
  const c = classify(last);
  Object.assign(a, {
    device, token: '', status: 'failed', reason: c.reason, label: c.label,
    detail: String(last.message || '').slice(0, 160), at: Date.now()
  });
}

async function lane() {
  while (queue.length && !stopFlag) {
    const a = queue.shift();
    job.inflight++;
    a.status = 'working';
    try { await loginOne(a); } finally { job.inflight--; }
    job.done++;
    if (a.status === 'ok') job.ok++; else job.fail++;
    save();
    await sleep(80 + Math.random() * 120);
  }
}

// scope: 'all' | 'failed' | 'pending' | array of emails
function startLogin(scope = 'pending', concurrency = 6) {
  if (job.running) return false;
  const withPw = accounts.filter((a) => a.password);
  const pick = Array.isArray(scope)
    ? withPw.filter((a) => scope.map(norm).includes(norm(a.email)))
    : scope === 'all' ? withPw
    : scope === 'failed' ? withPw.filter((a) => a.status === 'failed')
    : withPw.filter((a) => a.status !== 'ok');
  if (!pick.length) return false;
  queue = pick.slice();
  stopFlag = false;
  Object.assign(job, {
    running: true, total: pick.length, done: 0, ok: 0, fail: 0, inflight: 0,
    startedAt: Date.now(), finishedAt: 0
  });
  for (const a of pick) a.status = 'pending';
  Promise.all(Array.from({ length: Math.min(concurrency, pick.length) }, lane)).then(() => {
    job.running = false;
    job.finishedAt = Date.now();
    for (const a of pick) if (a.status === 'pending' || a.status === 'working') a.status = 'pending';
    save();
  });
  return true;
}

function stopLogin() { stopFlag = true; queue = []; }

/* ----------------------------------------------------------------- public API */

function addMany(list) {
  let added = 0;
  let updated = 0;
  for (const item of list) {
    const found = accounts.find((a) => norm(a.email) === norm(item.email));
    if (found) {
      if (found.password !== item.password) {
        found.password = item.password;
        if (!found.primary) { found.status = 'pending'; found.token = ''; }
        updated++;
      }
    } else if (accounts.length < MAX_ACCOUNTS) {
      accounts.push({ email: item.email, password: item.password, status: 'pending', reason: '', label: '', detail: '' });
      added++;
    }
  }
  save();
  return { added, updated };
}

function remove(scope) {
  const before = accounts.length;
  if (Array.isArray(scope)) {
    const set = new Set(scope.map(norm));
    accounts = accounts.filter((a) => a.primary || !set.has(norm(a.email)));
  } else if (scope === 'failed') accounts = accounts.filter((a) => a.primary || a.status !== 'failed');
  else if (scope === 'all') accounts = accounts.filter((a) => a.primary);
  save();
  return before - accounts.length;
}

function summary() {
  syncPrimary();
  const reasons = {};
  let okN = 0, failN = 0, pendingN = 0;
  for (const a of accounts) {
    if (a.status === 'ok') okN++;
    else if (a.status === 'failed') { failN++; reasons[a.label || 'Unknown'] = (reasons[a.label || 'Unknown'] || 0) + 1; }
    else pendingN++;
  }
  return {
    total: accounts.length,
    active: okN,
    failed: failN,
    pending: pendingN,
    reasons: Object.entries(reasons).sort((x, y) => y[1] - x[1]).map(([label, count]) => ({ label, count })),
    job: { ...job }
  };
}

// What the UI may see: never the password or the token.
function view() {
  return accounts.map((a) => ({
    email: a.email,
    nickname: a.nickname || '',
    uid: a.uid || '',
    primary: Boolean(a.primary),
    status: a.status || 'pending',
    label: a.label || '',
    detail: a.detail || '',
    hasPassword: Boolean(a.password)
  }));
}

function usable(emails) {
  syncPrimary();
  const set = Array.isArray(emails) && emails.length ? new Set(emails.map(norm)) : null;
  return accounts.filter((a) => a.status === 'ok' && a.token && (!set || set.has(norm(a.email))));
}

syncPrimary();

module.exports = { parseText, addMany, remove, startLogin, stopLogin, summary, view, usable, classify };
