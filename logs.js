// Failure log: every failed signup, account login and like is written here so it can be read later in Settings > Logs.
// Kept in .logs.json on the computer that runs the app (newest 1500 lines).
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '.logs.json');
const MAX = 1500;
let items = [];
try { items = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!Array.isArray(items)) items = []; } catch {}
let timer = null;
function flush() { timer = null; try { fs.writeFileSync(FILE, JSON.stringify(items)); } catch {} }

function add(kind, message, extra = {}) {
  const e = { t: Date.now(), kind: String(kind), message: String(message || 'unknown').slice(0, 400) };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== '' && v !== null) e[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  items.push(e);
  if (items.length > MAX) items = items.slice(-MAX);
  if (!timer) timer = setTimeout(flush, 2000);
}
function list({ kind = '', limit = 300 } = {}) {
  const rows = kind ? items.filter((x) => x.kind === kind) : items;
  const counts = {}; for (const x of items) counts[x.kind] = (counts[x.kind] || 0) + 1;
  return { total: items.length, counts, items: rows.slice(-Math.max(1, Math.min(MAX, limit))).reverse() };
}
function text() {
  return items.slice().reverse().map((x) => {
    const { t, kind, message, ...rest } = x;
    const more = Object.entries(rest).map(([k, v]) => `${k}=${v}`).join(' ');
    return `${new Date(t).toISOString()}  [${kind}]  ${message}${more ? '  (' + more + ')' : ''}`;
  }).join('\n') + '\n';
}
function clear() { items = []; flush(); }
process.on('exit', () => { if (timer) flush(); });
module.exports = { add, list, text, clear };
