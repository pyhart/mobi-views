// Connects this computer to your database from the terminal, no browser needed:  npm run connect
// It asks for your ID and password once, gets the database address from your gateway, and fills in your license.
const readline = require('readline');
const license = require('./keycheck');
const auth = require('./auth');

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const write = rl._writeToOutput;
      rl._writeToOutput = function (s) { if (s.includes(q)) write.call(rl, s); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

async function connect() {
  if (license.hasDatabase()) return true;
  const boot = license.bootUrl();
  if (!boot) { console.log('No gateway address in defaults.json.'); return false; }
  console.log('\nThis computer is not connected to your database yet.');
  for (let tries = 0; tries < 3; tries++) {
    const id = (process.env.MOBI_ID || await ask('Your ID: ')).toLowerCase();
    const password = process.env.MOBI_PASSWORD || await ask('Your password: ', true);
    let r, d = {};
    try {
      r = await fetch(boot, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, password }), signal: AbortSignal.timeout(15000) });
      d = await r.json().catch(() => ({}));
    } catch { console.log('Could not reach the gateway. Check your internet.'); return false; }
    if (!r.ok || !d.mongoUri) { console.log(d.error || 'The gateway refused.'); if (r.status !== 401 || process.env.MOBI_ID) return false; continue; }
    try { await license.setDatabase(d.mongoUri); } catch (e) { console.log(e.message); return false; }
    license.saveRelayKey(d.relayKey);
    await auth.sync();
    // Same ID and password as the app login: bring your license key along too.
    if (auth.check(id, password)) { await auth.restoreLicense(id); }
    console.log('Connected.\n');
    return true;
  }
  return false;
}

module.exports = { connect };
if (require.main === module) connect().then((ok) => process.exit(ok ? 0 : 1));
