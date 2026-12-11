// Keeps your accounts in MongoDB, tied to your license, so they follow you to another computer.
// One collection (mobi_data), one document per item: { licenseId, kind, k, data, updatedAt }.
// Local files stay the working copy; this mirrors them. Nothing is pushed until the first pull is done,
// so a fresh computer can never wipe what is stored.
const license = require('./keycheck');

const COLL = 'mobi_data';
const ready = new Set();       // kinds that finished their first pull
const timers = new Map();

const lid = () => license.current().id;
async function coll() { return (await license.db()).collection(COLL); }

async function pull(kind) {
  if (!lid()) return [];
  const rows = await (await coll()).find({ licenseId: lid(), kind }).toArray();
  return rows.map((r) => r.data);
}

async function pushNow(kind, list, keyOf) {
  if (!lid() || !ready.has(kind)) return;
  const c = await coll();
  const keys = [];
  const ops = [];
  for (const item of list) {
    const k = keyOf(item);
    if (!k) continue;
    keys.push(k);
    ops.push({ updateOne: { filter: { licenseId: lid(), kind, k }, update: { $set: { data: item, updatedAt: new Date() } }, upsert: true } });
  }
  if (ops.length) await c.bulkWrite(ops, { ordered: false });
  await c.deleteMany({ licenseId: lid(), kind, k: { $nin: keys } });
}

// Debounced, so a burst of saves is one write.
function push(kind, list, keyOf) {
  if (!ready.has(kind) || !lid()) return;
  clearTimeout(timers.get(kind));
  timers.set(kind, setTimeout(() => { pushNow(kind, list(), keyOf).catch((e) => console.error(`cloud push ${kind}:`, e.message)); }, 1500));
}

const markReady = (kind) => ready.add(kind);
const reset = () => { ready.clear(); };

module.exports = { pull, push, pushNow, markReady, reset };
