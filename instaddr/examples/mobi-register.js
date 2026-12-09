// Full proof: throwaway address -> Mobi emails a code -> we read it -> Mobi account is registered.
// Needs the instaddr server running and logged in.  node examples/mobi-register.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mt = require(process.env.MOBI_VIEWS_DIR || '../../mobi-views/mt.js');
const BASE = process.env.INSTADDR || 'http://127.0.0.1:8801';
const H = process.env.INSTADDR_KEY ? { authorization: 'Bearer ' + process.env.INSTADDR_KEY } : {};
const j = async (p, opt = {}) => {
  const r = await fetch(BASE + p, { ...opt, headers: { 'content-type': 'application/json', ...H } });
  return { status: r.status, body: await r.json() };
};

(async () => {
  const made = await j('/api/addresses', { method: 'POST', body: JSON.stringify({ mode: 'auto', count: 1 }) });
  const address = made.body.created?.[0]?.address;
  if (!address) throw new Error('could not create address: ' + JSON.stringify(made.body));
  console.log('1. address:', address);

  const waiting = j(`/api/otp?address=${encodeURIComponent(address)}&from=mangatoon&timeout=120`);
  await new Promise((r) => setTimeout(r, 4000));

  const sent = await mt.sendCode(address);          // keeps the device it used
  console.log('2. sendCode:', sent.ok ? 'sent' : 'FAILED ' + sent.message);
  if (!sent.ok) process.exit(1);

  const got = await waiting;
  if (!got.body.otp) throw new Error('no code: ' + JSON.stringify(got.body));
  console.log('3. code received, length', got.body.otp.length);

  const password = crypto.randomBytes(9).toString('base64url') + 'a1';
  const reg = await mt.register(address, password, got.body.otp, sent.device);  // same device as sendCode
  console.log('4. register:', reg.ok ? 'ACCOUNT CREATED, user id ' + reg.uid : 'FAILED: ' + reg.message);
  if (!reg.ok) process.exit(1);

  fs.writeFileSync(path.join(__dirname, '..', '.test-account.json'),
    JSON.stringify({ email: address, password, uid: reg.uid, token: reg.token }, null, 2));
  console.log('   saved to .test-account.json (gitignored)');

  // prove the new account really works by logging in with it
  const lg = await mt.login(address, password);
  console.log('5. login with the new account:', lg.ok ? 'OK, user id ' + lg.uid : 'FAILED: ' + lg.message);
})().catch((e) => { console.error(e.message); process.exit(1); });
