const https = require('https');
const { readPage } = require('./mt');
const { ProxyPool } = require('./proxy');

const agent = new https.Agent({
  keepAlive: true,
  maxSockets: Infinity,
  keepAliveMsecs: 30000
});

let pool = null; // a ProxyPool when proxies are configured, otherwise null (direct)
let stopped = false;
let blocked = false; // server said access is restricted (error_code -103)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Retry only what can plausibly succeed on a second try.
function isRetryable(res) {
  if (res.status === 0) return true; // network error / timeout
  if (res.status === 429 || res.status === 408) return true;
  if (res.status >= 500) return true;
  return false;
}

async function attemptView(token, episodeId, cache, retries, ctl) {
  let last = { ok: false, status: 0 };
  for (let attempt = 0; attempt <= retries && !stopped; attempt++) {
    // Pick a lane to go out on: a pooled proxy, or direct when pool.pick() yields null.
    const it = pool ? pool.pick() : null;
    const useAgent = it ? pool.agentOf(it) : agent;
    let proxyBroke = false;
    try {
      last = await readPage(token, episodeId, cache, useAgent);
    } catch (e) {
      proxyBroke = Boolean(it && e && e.proxyFail);
      last = { ok: false, status: 0 };
    }
    if (last.errorCode === -103) {
      blocked = true;
      stopped = true;
      return { ok: false, retried: 0, blocked: true };
    }
    if (last.ok) {
      if (it) pool.good(it);
      ctl.onSuccess();
      return { ok: true, retried: attempt };
    }
    const retryable = isRetryable(last);
    // Fail the proxy itself on a tunnel error; treat target 429/5xx as soft pressure on it.
    if (it) pool.bad(it, proxyBroke || last.status === 0);
    if (retryable) ctl.onPressure();
    // 200 with an error body (e.g. soft rate limit) gets one extra chance
    const softRetry = last.status === 200 && attempt < 1;
    if (!retryable && !softRetry) break;
    if (attempt < retries) {
      const base = Math.max(last.retryAfter * 1000, Math.min(4000, 150 * 2 ** attempt));
      await sleep(base * (0.6 + Math.random() * 0.8));
    }
  }
  return { ok: false, retried: 0 };
}

// Adaptive concurrency: back off when the server pushes back, ramp up when healthy.
function makeController(maxLanes) {
  let limit = maxLanes;
  let streak = 0;
  let lastCut = 0;
  return {
    get limit() {
      return limit;
    },
    onPressure() {
      streak = 0;
      const now = Date.now();
      if (now - lastCut < 400) return;
      lastCut = now;
      limit = Math.max(Math.min(maxLanes, 2), Math.floor(limit * 0.7));
    },
    onSuccess() {
      if (++streak >= 20 && limit < maxLanes) {
        streak = 0;
        limit = Math.min(maxLanes, limit + Math.max(1, Math.ceil(maxLanes * 0.1)));
      }
    }
  };
}

process.on('message', async (msg) => {
  if (!msg) return;
  if (msg.type === 'stop') {
    stopped = true;
    agent.destroy();
    if (pool) pool.destroy();
    return;
  }
  if (msg.type !== 'start') return;

  const { id, token, episodeId, count, lanes = 1, proxy = null } = msg;
  const retries = Math.max(0, Math.min(8, Number(msg.retries ?? 4)));
  if (proxy && Array.isArray(proxy.list) && proxy.list.length) {
    pool = new ProxyPool(proxy);
  }
  let sentSwitches = 0;
  const cache = { kind: msg.kind === 'comic' ? 'comic' : '' };
  const laneCount = Math.max(1, Math.min(count, lanes));
  const ctl = makeController(laneCount);

  let remaining = count;
  let dOk = 0;
  let dFail = 0;
  let dRetry = 0;
  let flushTimer = null;

  function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!dOk && !dFail) return;
    let dSwitch = 0;
    if (pool) { dSwitch = pool.switches - sentSwitches; sentSwitches = pool.switches; }
    if (process.connected) {
      process.send({ type: 'tick', id, ok: dOk, fail: dFail, retried: dRetry, limit: ctl.limit, switches: dSwitch, blocked });
    }
    dOk = 0;
    dFail = 0;
    dRetry = 0;
  }

  function record(r) {
    if (r.ok) dOk++;
    else dFail++;
    if (r.retried) dRetry++;
    if (count <= 20 || dOk + dFail >= 16) flush();
    else if (!flushTimer) flushTimer = setTimeout(flush, 40);
  }

  async function lane(index) {
    while (!stopped && remaining > 0) {
      if (index >= ctl.limit) {
        await sleep(40);
        continue;
      }
      remaining--;
      const r = await attemptView(token, episodeId, cache, retries, ctl);
      if (r.blocked) { flush(); if (process.connected) process.send({ type: 'tick', id, ok: 0, fail: 1, blocked: true }); return; }
      if (stopped && !r.ok) return;
      record(r);
    }
  }

  const tasks = [];
  for (let i = 0; i < laneCount; i++) tasks.push(lane(i));
  await Promise.all(tasks);
  flush();
  agent.destroy();
  if (pool) pool.destroy();

  if (process.connected) process.send({ type: 'done', id });
  process.exit(0);
});

module.exports = { isRetryable, makeController };
