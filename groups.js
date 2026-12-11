// Groups: list the groups an account is in, list the ranked groups to join, join one / many / all with one or more
// accounts, read the history Mobi still serves (a cache about a day old, REST has no live chat) and send a message.
const mt = require('./mt');

const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let getAccounts = () => [];                          // set by the server: (emails | 'all') => [{ email, token, device, password, nickname, main }]
const setAccountProvider = (fn) => { getAccounts = fn; };

const authBad = (r) => r && r.status === 'error' && /login|token|auth/i.test(String(r.message || ''));
async function call(a, p, extra, body) {
  const go = async () => (await mt.call(p, { _token: a.token, ...(extra || {}) }, body === undefined ? null : body, undefined, a.device)).data || {};
  const tk = a.token; let r = await go();
  if (authBad(r) && a.password) {
    if (a.token === tk) { try { const l = await mt.login(a.email, a.password, undefined, a.device); if (l.ok) a.token = l.token; } catch {} }
    r = await go();
  }
  return r;
}
const pick = (emails) => { const list = getAccounts(emails); return list[0] || null; };

// ----- lists (short server cache so scrolling the app does not hit Mobi every time)
const cache = new Map();
const fresh = async (key, ttl, fn) => {
  const c = cache.get(key); if (c && Date.now() - c.at < ttl) return c.v;
  const v = await fn(); cache.set(key, { at: Date.now(), v }); return v;
};

async function list(email) {
  const a = pick(email ? [email] : 'all'); if (!a) throw new Error('That account is not logged in.');
  return fresh('list:' + a.email, 30000, async () => {
    const gl = await call(a, '/api/feeds/getGroupChatList', {});
    if (gl.status === 'error') throw new Error(gl.message || 'Could not read the groups.');
    const joined = []; (Array.isArray(gl.data) ? gl.data : []).forEach((s) => (s.list || []).forEach((g) => joined.push({ id: g.conversation_id, name: g.name, image: g.image_url || '', at: g.created_at || 0 })));
    const ids = new Set(joined.map((g) => g.id));
    // the ranking comes in pages of 50 (page 0, 1, ...); keep going until a page is empty
    const rows = [];
    for (let p = 0; p < 8; p++) {
      const rk = await call(a, '/api/groupChat/groupChatRank', { page: String(p) });
      const part = Array.isArray(rk.data) ? rk.data : [];
      if (!part.length) break;
      rows.push(...part);
    }
    const seen = new Set();
    const rank = rows.filter((x) => x.group_id && !seen.has(x.group_id) && seen.add(x.group_id)).map((x) => ({ id: x.group_id, rank: Number(x.index || 0), name: String(x.name || '').trim(), image: x.image_url || '', members: Number(x.chat_user_count || 0), full: !!x.is_full, joined: !!x.is_joined || ids.has(x.group_id) }));
    return { account: a.email, joined, rank, at: Date.now() };
  });
}

// ----- joining (a background job: it keeps going when the app is closed)
const job = { running: false, total: 0, done: 0, ok: 0, failed: 0, already: 0, log: [], startedAt: 0, note: '' };
const jlog = (e) => { job.log.unshift({ at: Date.now(), ...e }); if (job.log.length > 60) job.log.length = 60; };

async function joinOne(a, id) {
  const r = await call(a, '/api/feeds/join', {}, `conversation_id=${enc(id)}&remarks=`);
  if (r.status === 'success') return { ok: true };
  const msg = String(r.message || '');
  if (/already/i.test(msg)) return { already: true, msg };
  return { ok: false, msg: msg || 'Rejected' };
}

async function startJoin({ ids, emails }) {
  if (job.running) throw new Error('A join is already running.');
  const accts = getAccounts(emails === 'all' || !emails ? 'all' : emails);
  if (!accts.length) throw new Error('Pick at least one logged-in account.');
  // which groups: given ids, or every ranked group the account is not in yet
  const plans = [];
  for (const a of accts) {
    let gids = Array.isArray(ids) && ids.length ? ids.slice() : null;
    const l = await list(a.email).catch(() => null);
    if (!gids) gids = ((l && l.rank) || []).filter((g) => !g.joined && !g.full).map((g) => g.id);
    else if (l) { const have = new Set(l.joined.map((g) => g.id)); gids = gids.filter((g) => !have.has(g)); }
    plans.push({ a, gids });
  }
  Object.assign(job, { running: true, total: plans.reduce((n, p) => n + p.gids.length, 0), done: 0, ok: 0, failed: 0, already: 0, log: [], startedAt: Date.now(), note: '' });
  (async () => {
    // accounts run side by side, each account joins one group at a time (gentle on Mobi)
    await Promise.all(plans.map(async ({ a, gids }) => {
      for (const id of gids) {
        try {
          const r = await joinOne(a, id);
          if (r.ok) { job.ok++; jlog({ account: a.email, id, ok: true }); }
          else if (r.already) { job.already++; }
          else { job.failed++; jlog({ account: a.email, id, ok: false, msg: String(r.msg || '').slice(0, 80) }); }
        } catch (e) { job.failed++; jlog({ account: a.email, id, ok: false, msg: e.message }); }
        job.done++;
        await sleep(450);
      }
      cache.delete('list:' + a.email);
    }));
    job.running = false;
  })().catch((e) => { job.running = false; job.note = e.message; });
  return jobStatus();
}
const jobStatus = () => ({ ...job });

// ----- history and sending
async function history(id, email) {
  const a = pick(email ? [email] : 'all'); if (!a) throw new Error('That account is not logged in.');
  return fresh('chat:' + a.email + ':' + id, 20000, async () => {
    const r = await call(a, '/api/feeds/syncMessage', {}, `conversation_id=${enc(id)}&min_id=0`);
    const ms = (Array.isArray(r.data) ? r.data : []).map((m) => ({ id: Number(m.message_id || 0), at: Number(m.created_at || 0), type: Number(m.type || 0), from: String(m.from_user_id || ''), text: String(m.title || ''), image: m.image_url || m.original_image_url || '' }));
    ms.sort((x, y) => x.id - y.id);
    return { id, account: a.email, messages: ms.slice(-200), at: Date.now() };
  });
}

async function send(id, text, email) {
  const a = pick(email ? [email] : 'all'); if (!a) throw new Error('That account is not logged in.');
  const t = String(text || '').trim(); if (!t) throw new Error('Write a message first.');
  const r = await call(a, '/api/feeds/sendMessage', {}, `conversation_id=${enc(id)}&type=2&title=${enc(t)}`);
  if (r.status !== 'success') throw new Error(r.message || 'Mobi did not send it.');
  cache.delete('chat:' + a.email + ':' + id);
  return { ok: true };
}

// ----- notices: invites and join requests that wait for an answer carry buttons (actions)
async function notices(email) {
  const a = pick(email ? [email] : 'all'); if (!a) throw new Error('That account is not logged in.');
  return fresh('notices:' + a.email, 15000, async () => {
    const r = await call(a, '/api/feeds/groupChatNotices', {});
    const rows = (Array.isArray(r.data) ? r.data : []).map((x) => ({
      id: Number(x.id || 0), conv: x.conversation_id || '', title: String(x.title || ''), text: String(x.description || ''), remarks: String(x.remarks || ''), status: String(x.status_name || ''),
      at: Number(x.created_at || 0), image: x.image_url || '', user: x.user ? { id: x.user.id, name: x.user.nickname || '', image: x.user.image_url || '' } : null,
      actions: (Array.isArray(x.actions) ? x.actions : []).map((b) => ({ action: Number(b.action), label: String(b.name || b.text || b.title || b.label || b.txt || '') })),
    }));
    return { account: a.email, notices: rows, pending: rows.filter((n) => n.actions.length).length, at: Date.now() };
  });
}
async function review(conv, id, action, email) {
  const a = pick(email ? [email] : 'all'); if (!a) throw new Error('That account is not logged in.');
  const r = await call(a, '/api/feeds/review', {}, `conversation_id=${enc(conv)}&id=${enc(id)}&action=${enc(action)}`);
  cache.delete('notices:' + a.email); cache.delete('list:' + a.email);
  if (r.status !== 'success') throw new Error(r.message || 'Mobi did not accept that.');
  return { ok: true, message: r.message || '' };
}

module.exports = { notices, review, setAccountProvider, list, startJoin, jobStatus, history, send };
