// Like job: one book, many accounts, one page or every page.
// Pages are collected once (each page links to the next), then every account likes them.
const mt = require('./mt');
const { ProxyPool } = require('./proxy');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const blank = () => ({
  running: false,
  phase: 'idle', // collecting | liking | done | stopped | error
  novel: null,
  mode: 'all',
  pages: 0,
  accountsTotal: 0,
  accountsActive: 0,
  accountsDone: 0,
  actionsTotal: 0,
  actionsDone: 0,
  liked: 0,
  already: 0,
  failed: 0,
  reasons: {},
  accounts: [],
  error: '',
  startedAt: 0,
  finishedAt: 0
});

let state = blank();
let stopFlag = false;
const chainCache = new Map(); // firstEpisodeId -> { ids, contentId }

function getState() {
  const s = { ...state, accounts: state.accounts.map((a) => ({ ...a })) };
  s.reasons = Object.entries(state.reasons)
    .sort((x, y) => y[1] - x[1])
    .map(([label, count]) => ({ label, count }));
  s.elapsedMs = state.startedAt ? (state.finishedAt || Date.now()) - state.startedAt : 0;
  return s;
}

function bump(label) { state.reasons[label] = (state.reasons[label] || 0) + 1; }

function reasonOf(r) {
  const m = String(r.message || '').toLowerCase();
  if (r.network) return 'Network error or timeout';
  if (r.status === 429 || /too many|frequent|rate/.test(m)) return 'Rate limited';
  if (r.status >= 500) return `Server error (HTTP ${r.status})`;
  if (/token|login|permission|auth|expired|sign in/.test(m)) return 'Session rejected (log this account in again)';
  return r.message ? `Rejected: ${r.message.slice(0, 70)}` : 'Rejected by the server';
}

// Runs fn(agent) through the proxy pool when one is configured, direct otherwise.
async function withRoute(pool, fn) {
  if (!pool) return fn(undefined);
  const it = pool.pick();
  if (!it) return fn(undefined); // pool only yields null when the user allowed a direct fallback
  try {
    const out = await fn(pool.agentOf(it));
    pool.good(it);
    return out;
  } catch (e) {
    pool.bad(it, true);
    e.proxyFail = true;
    throw e;
  }
}

async function likeWithRetry(pool, acct, contentId, episodeId) {
  let last = { network: true, message: '' };
  for (let attempt = 0; attempt < 4 && !stopFlag; attempt++) {
    try {
      last = await withRoute(pool, (agent) => mt.like(acct.token, contentId, episodeId, agent, acct.device));
    } catch (e) {
      last = { ok: false, network: true, message: e.message };
    }
    if (last.ok) return last;
    const retry = last.network || last.status === 429 || last.status >= 500;
    if (!retry) break;
    await sleep(500 * 2 ** attempt + Math.random() * 400);
  }
  return last;
}

async function runAccount(pool, entry, acct, contentId, ids) {
  entry.state = 'running';
  state.accountsActive++;
  try {
    for (const id of ids) {
      if (stopFlag) { entry.state = 'stopped'; return; }
      const r = await likeWithRetry(pool, acct, contentId, id);
      state.actionsDone++;
      if (r.ok && r.already) { entry.already++; state.already++; }
      else if (r.ok) { entry.liked++; state.liked++; }
      else {
        entry.failed++; state.failed++;
        entry.reason = reasonOf(r);
        bump(entry.reason);
        if (entry.failed === 1) require('./logs').add('likes', entry.reason, { email: entry.email });
        // A rejected session fails every page the same way: skip the rest of this account.
        if (/Session rejected/.test(entry.reason)) {
          const left = ids.length - ids.indexOf(id) - 1;
          entry.failed += left; state.failed += left; state.actionsDone += left;
          break;
        }
      }
      await sleep(60 + Math.random() * 90);
    }
    entry.state = entry.failed && !entry.liked && !entry.already ? 'failed' : 'done';
  } finally {
    state.accountsActive--;
    state.accountsDone++;
  }
}

// opts: { novel: {id, title, cover, firstEpisodeId}, mode: 'all'|'first', accounts: [entry], proxy, concurrency }
async function start(opts) {
  if (state.running) return false;
  const { novel, mode, accounts, proxy } = opts;
  stopFlag = false;
  state = blank();
  Object.assign(state, {
    running: true, phase: 'collecting', novel, mode,
    accountsTotal: accounts.length, startedAt: Date.now()
  });
  state.accounts = accounts.map((a) => ({
    email: a.email, state: 'queued', liked: 0, already: 0, failed: 0, reason: ''
  }));

  const pool = proxy && proxy.list && proxy.list.length ? new ProxyPool(proxy) : null;
  (async () => {
    try {
      // 1) Which pages are there?
      let chain = chainCache.get(novel.firstEpisodeId);
      if (mode === 'first') chain = { ids: [novel.firstEpisodeId], contentId: novel.id };
      if (!chain) {
        let err = null;
        for (const a of accounts.slice(0, 3)) {
          try {
            chain = await withRoute(pool, (agent) => mt.episodeChain(a.token, novel.firstEpisodeId, agent));
            break;
          } catch (e) { err = e; }
        }
        if (!chain) throw err || new Error('Could not read the book');
        chainCache.set(novel.firstEpisodeId, chain);
      }
      const contentId = chain.contentId || novel.id;
      state.pages = chain.ids.length;
      state.actionsTotal = chain.ids.length * accounts.length;
      state.phase = 'liking';

      // 2) Every account likes every page.
      const queue = accounts.map((acct, i) => ({ acct, entry: state.accounts[i] }));
      const lanes = Math.min(opts.concurrency || 8, queue.length);
      await Promise.all(Array.from({ length: lanes }, async () => {
        while (queue.length && !stopFlag) {
          const { acct, entry } = queue.shift();
          await runAccount(pool, entry, acct, contentId, chain.ids);
        }
      }));
      state.phase = stopFlag ? 'stopped' : 'done';
    } catch (e) {
      state.phase = 'error';
      state.error = e.message || 'Failed';
    } finally {
      state.running = false;
      state.finishedAt = Date.now();
      if (pool) pool.destroy();
      if (typeof opts.onDone === 'function') { try { opts.onDone(getState()); } catch {} }
    }
  })();
  return true;
}

function stop() { stopFlag = true; }

module.exports = { start, stop, getState };
