// npm run remove  ->  takes mobi-views off this computer: stops it, deletes this folder and everything in it
// (your local accounts, proxies, login, history, license file, node_modules). Your database is not touched.
//   npm run remove              asks first
//   npm run remove -- --yes     does not ask
//   npm run remove -- --all     also removes an old separate instaddr folder next to this one (the bundled one is always removed)
//   npm run remove -- --dry     only shows what it would remove
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const args = new Set(process.argv.slice(2));
const dir = fs.realpathSync(__dirname);
const port = Number(process.env.PORT || 8799);

function looksRight(d) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'));
    return p.name === 'mobi-views' && fs.existsSync(path.join(d, 'server.js'));
  } catch { return false; }
}

// never delete anything that is not clearly this app
if (!looksRight(dir) || dir === path.parse(dir).root || dir === os.homedir()) {
  console.log('This does not look like the mobi-views folder, so I am not removing anything.');
  process.exit(1);
}

const targets = [dir];
if (args.has('--all')) {
  const sib = path.join(path.dirname(dir), 'instaddr');
  try {
    const p = JSON.parse(fs.readFileSync(path.join(sib, 'package.json'), 'utf8'));
    if (/instaddr/i.test(p.name || '')) targets.push(fs.realpathSync(sib));
  } catch {}
}

function pidsOnPort(p) {
  try {
    if (process.platform === 'win32') {
      const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout || '';
      return [...new Set(out.split('\n').filter((l) => l.includes(`:${p} `) && /LISTENING/.test(l)).map((l) => l.trim().split(/\s+/).pop()))];
    }
    return (spawnSync('lsof', ['-ti', `:${p}`], { encoding: 'utf8' }).stdout || '').split('\n').filter(Boolean);
  } catch { return []; }
}

function stopApps() {
  for (const p of [port, 8801]) {
    for (const pid of pidsOnPort(p)) {
      if (String(pid) === String(process.pid)) continue;
      if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', pid], { stdio: 'ignore' });
      else { try { process.kill(Number(pid), 'SIGTERM'); } catch {} }
    }
  }
}

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(q, (a) => { rl.close(); res(a.trim().toLowerCase()); }));
}

(async () => {
  console.log('This will remove:');
  for (const t of targets) console.log('  ' + t);
  console.log('Your database and your Cloudflare project are not touched.');
  if (args.has('--dry')) { console.log('\n(dry run, nothing was removed)'); return; }
  if (!args.has('--yes') && (await ask('\nType yes to remove everything above: ')) !== 'yes') { console.log('Nothing removed.'); return; }

  stopApps();
  // A program cannot delete the folder it runs from, so a tiny helper does it a moment after this one exits.
  const quoted = targets.map((t) => `"${t}"`);
  if (process.platform === 'win32') {
    const cmd = `ping -n 3 127.0.0.1 >nul & ` + quoted.map((q) => `rmdir /s /q ${q}`).join(' & ');
    spawn('cmd', ['/d', '/s', '/c', `"${cmd}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, cwd: os.tmpdir() }).unref();
  } else {
    const cmd = 'sleep 1; ' + quoted.map((q) => `rm -rf ${q}`).join('; ');
    spawn('sh', ['-c', cmd], { detached: true, stdio: 'ignore', cwd: os.tmpdir() }).unref();
  }
  console.log('\nRemoved. Close this window. If you installed the page as an app, remove it from your browser or phone too.');
})();
