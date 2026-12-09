// Proof it works end to end: make an address, have Mobi email it a code, read the code back.
// Run the instaddr server first (npm start), then:  node examples/mobi-otp.js
const mt = require(process.env.MOBI_VIEWS_DIR || '../../mobi-views/mt.js');
const BASE = process.env.INSTADDR || 'http://127.0.0.1:8801';
const H = process.env.INSTADDR_KEY ? { authorization: 'Bearer ' + process.env.INSTADDR_KEY } : {};
const j = async (path, opt = {}) => {
  const r = await fetch(BASE + path, { ...opt, headers: { 'content-type': 'application/json', ...H } });
  return { status: r.status, body: await r.json() };
};

(async () => {
  const made = await j('/api/addresses', { method: 'POST', body: JSON.stringify({ mode: 'auto', count: 1 }) });
  const address = made.body.created?.[0]?.address;
  if (!address) throw new Error('could not create address: ' + JSON.stringify(made.body));
  console.log('1. new address:', address);

  // start waiting BEFORE the mail is sent so nothing is missed
  const waiting = j(`/api/otp?address=${encodeURIComponent(address)}&timeout=120`);
  await new Promise((r) => setTimeout(r, 4000));

  const sent = await mt.sendCode(address);
  console.log('2. Mobi sendCode ->', sent.ok ? 'sent' : 'FAILED: ' + sent.message);
  if (!sent.ok) process.exit(1);

  const got = await waiting;
  console.log('3. instaddr says:', got.status, JSON.stringify(got.body));
})().catch((e) => { console.error(e.message); process.exit(1); });
