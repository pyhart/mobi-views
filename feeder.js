// Feeder: throwaway accounts take turns dropping small gift boxes in ONE private group you choose, and one collector account
// opens them there. When an account can no longer drop (out of points or a limit), the next account takes over.
const mt = require('./mt');

const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let getAccounts = () => [];                          // set by the server: (emails | 'all') => [{ email, token, device, password, nickname }]
const setAccountProvider = (fn) => { getAccounts = fn; };

const cfg = { enabled: false, group: '', feeders: [], collector: '', amount: 3, count: 3, gapMin: 40, gapMax: 70, dailyCap: 30 };
const stats = { dropped: 0, opened: 0, points: 0, errors: 0, started: 0 };
const state = new Map();                             // email -> { drops, day, off, why }
const log = [];
const note = (e) => { log.unshift({ at: Date.now(), ...e }); if (log.length > 60) log.length = 60; };
let run = 0;

const authBad = (r) => r && r.status === 'error' && /login|token|auth/i.test(String(r.message || ''));
async function call(a, p, extra, body) {
  const go = async () => (await mt.call(p, { _token: a.token, ...(extra || {}) }, body === undefined ? null : body, undefined, a.device)).data || {};
  const tk = a.token; let r = await go();
  if (authBad(r) && a.password && a.token === tk) { try { const l = await mt.login(a.email, a.password, undefined, a.device); if (l.ok) { a.token = l.token; r = await go(); } } catch {} }
  return r;
}
const today = () => new Date().toISOString().slice(0, 10);
const st = (e) => { let s = state.get(e); if (!s || s.day !== today()) { s = { drops: 0, day: today(), off: false, why: '' }; state.set(e, s); } return s; };
const acct = (e) => getAccounts([e])[0] || null;

// Find the box id in the answer of a drop (the shape is not documented, so look for the likely fields).
function boxId(r) {
  const d = r && (r.data || r); if (!d) return '';
  const hit = (o) => o && (o.treasure_box_id || o.box_id || o.id);
  return String(hit(d) || hit(d.treasure_box) || hit(d.box) || '') || '';
}

async function dropOne(a) {
  const body = `type=1&total_amount=${cfg.amount}&total_count=${cfg.count}&conversation_id=${enc(cfg.group)}&desc=${enc('Good luck')}`;
  const r = await call(a, '/api/treasureBox/exchangeAndSend', {}, body);
  if (r.status === 'success') { stats.dropped++; stats.points += cfg.amount; return { ok: true, id: boxId(r), raw: r }; }
  return { ok: false, msg: String(r.message || r.error || 'failed') };
}

async function collect(id) {
  const c = acct(cfg.collector); if (!c) return 0;
  let got = 0;
  for (let i = 0; i < cfg.count; i++) {
    const r = await call(c, '/api/treasureBox/open', {}, `id=${enc(id)}&conversation_id=${enc(cfg.group)}`);
    if (r.status === 'success') { got++; stats.opened++; call(c, '/api/treasureBox/receiveRewards', {}, '').catch(() => {}); } else break;
    await sleep(300 + Math.random() * 400);
  }
  return got;
}

async function loop(gen) {
  stats.started = Date.now();
  while (gen === run && cfg.enabled) {
    const live = cfg.feeders.filter((e) => { const s = st(e); return !s.off && s.drops < cfg.dailyCap; });
    if (!live.length || !cfg.group || !cfg.collector) { await sleep(5000); continue; }
    const email = live[0]; const a = acct(email); const s = st(email);
    if (!a) { s.off = true; s.why = 'not logged in'; note({ email, text: 'skipped, not logged in' }); continue; }
    const r = await dropOne(a);
    if (r.ok) {
      s.drops++;
      const got = r.id ? await collect(r.id) : -1;
      note({ email, text: `dropped ${cfg.amount} points, id ${r.id || '?'}, collected ${got}` });
    } else {
      stats.errors++;
      // A cooldown message is just a wait; anything else means this account is done for now and the next one takes over.
      if (/try again/i.test(r.msg)) { note({ email, text: 'cooldown, waiting' }); }
      else { s.off = true; s.why = r.msg; note({ email, text: 'stopped: ' + r.msg }); }
    }
    // Rotate: put the account just used at the back so the load is shared.
    cfg.feeders.push(cfg.feeders.shift());
    await sleep((cfg.gapMin + Math.random() * Math.max(0, cfg.gapMax - cfg.gapMin)) * 1000);
  }
}

function setConfig(b) {
  b = b || {};
  if (b.group !== undefined) cfg.group = String(b.group);
  if (Array.isArray(b.feeders)) cfg.feeders = b.feeders.map(String);
  if (b.collector !== undefined) cfg.collector = String(b.collector);
  if (b.amount !== undefined) cfg.amount = Math.max(3, Math.min(100, Number(b.amount) || 3));
  if (b.count !== undefined) cfg.count = Math.max(3, Math.min(20, Number(b.count) || 3));
  if (b.dailyCap !== undefined) cfg.dailyCap = Math.max(1, Math.min(500, Number(b.dailyCap) || 30));
  if (b.gapMin !== undefined) cfg.gapMin = Math.max(35, Number(b.gapMin) || 40);
  if (b.gapMax !== undefined) cfg.gapMax = Math.max(cfg.gapMin, Number(b.gapMax) || 70);
  if (b.enabled !== undefined) { const on = Boolean(b.enabled); if (on && !cfg.enabled) { cfg.enabled = true; run++; loop(run); } else if (!on) { cfg.enabled = false; run++; } }
  return status();
}
const status = () => ({ ...cfg, stats, log, accounts: cfg.feeders.map((e) => ({ email: e, ...st(e) })) });

module.exports = { setAccountProvider, setConfig, status };
