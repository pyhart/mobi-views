// One-time setup, on your main computer:  npm run cloud-setup
// It puts your database address and a hash of your app ID and password into your own Cloudflare project
// (secrets, not files), then deploys. After that, any other computer only needs your ID and password.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { spawnSync } = require('child_process');

const PROJECT = 'mobi-suite';
const dir = __dirname;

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

function wrangler(args, input) {
  const r = spawnSync('npx', ['--yes', 'wrangler', ...args], { cwd: path.join(dir, 'cloud'), input, encoding: 'utf8', shell: process.platform === 'win32' });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
}

(async () => {
  let uri = process.env.MONGO_URI || '';
  try { uri = uri || JSON.parse(fs.readFileSync(path.join(dir, '.license.json'), 'utf8')).mongoUri; } catch {}
  if (!uri) { console.log('No database address here. Run this on the computer where the app already works.'); process.exit(1); }

  const id = (await ask('Your Mobi Views ID: ')).toLowerCase();
  const password = await ask('Your Mobi Views password: ', true);
  if (!id || password.length < 8) { console.log('Type the same ID and password you use to sign in (8+ characters).'); process.exit(1); }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100000, 32, 'sha256').toString('hex');

  const secrets = { MONGO_URI: uri, BOOT_ID: id, BOOT_SALT: salt, BOOT_HASH: hash };
  for (const [name, value] of Object.entries(secrets)) {
    process.stdout.write(`Saving ${name}... `);
    const r = wrangler(['pages', 'secret', 'put', name, '--project-name', PROJECT], value);
    console.log(r.ok ? 'done' : 'failed');
    if (!r.ok) { console.log(r.out.slice(-400)); process.exit(1); }
  }
  process.stdout.write('Deploying... ');
  const d = wrangler(['pages', 'deploy', 'public', '--project-name', PROJECT, '--branch', 'main', '--commit-dirty=true']);
  console.log(d.ok ? 'done' : 'failed');
  if (!d.ok) { console.log(d.out.slice(-600)); process.exit(1); }
  console.log(`\nReady. On any other computer, open the app and sign in with the same ID and password.`);
})();
