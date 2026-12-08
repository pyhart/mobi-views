const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mt = require('./mt');
const { ViewRunner, CORES } = require('./runner');

const SESSION_FILE = path.join(__dirname, '.session.json');

function loadSession() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(session) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify(session, null, 2));
}

function ask(rl, label) {
  return new Promise((resolve) => rl.question(label, (ans) => resolve(ans.trim())));
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[k] = v;
    }
  }
  return out;
}

function renderProgress(s) {
  const pct = s.total ? Math.floor((s.done / s.total) * 100) : 0;
  const width = 24;
  const fill = Math.round((pct / 100) * width);
  const bar = '#'.repeat(fill) + '-'.repeat(width - fill);
  const secs = (s.elapsedMs / 1000).toFixed(1);
  process.stdout.write(
    `\r[${bar}] ${pct}% | ${s.done}/${s.total} | ok:${s.ok} fail:${s.fail} | ${s.processes}x (${s.osProcesses} procs) | ${s.rate}/s | ${secs}s   `
  );
}

async function runViews(token, episodeId, totalViews, processes, novel) {
  const runner = new ViewRunner();
  let lastDraw = 0;
  return new Promise((resolve) => {
    runner.on('update', (s) => {
      const now = Date.now();
      if (now - lastDraw >= 80 || !s.running) {
        lastDraw = now;
        renderProgress(s);
      }
    });
    runner.on('done', (s) => {
      renderProgress(s);
      process.stdout.write('\n');
      resolve(s);
    });
    runner.start({ token, episodeId, totalViews, processes, novel });
  });
}

async function ensureAuth(rl) {
  const existing = loadSession();
  if (existing && existing.token) {
    process.stdout.write(`Signed in as ${existing.email || existing.nickname || 'saved user'}\n`);
    return existing;
  }

  while (true) {
    process.stdout.write('  1) Sign in\n  2) Register (email + OTP)\n  3) Paste access_token\n');
    const mode = (await ask(rl, 'Choose [1]: ')) || '1';

    if (mode === '3') {
      const token = await ask(rl, 'access_token: ');
      if (!token) continue;
      const p = await mt.profile(token);
      if (p.status === 'success') {
        const s = {
          token,
          email: p.data?.email || '',
          nickname: p.data?.nickname || '',
          uid: String(p.data?.id || '')
        };
        saveSession(s);
        return s;
      }
      process.stdout.write('Invalid token\n');
      continue;
    }

    if (mode === '2') {
      const mail = await ask(rl, 'Email: ');
      if (!mail || !mail.includes('@')) {
        process.stdout.write('Enter a valid email\n');
        continue;
      }
      const device = mt.randomDevice();
      const sent = await mt.sendCode(mail, device);
      if (!sent.ok) {
        process.stdout.write(`Could not send OTP: ${sent.message || 'failed'}\n`);
        continue;
      }
      process.stdout.write(`OTP sent to ${mail}\n`);
      const code = await ask(rl, 'OTP code: ');
      const password = await ask(rl, 'Password: ');
      if (!code || !password) continue;
      const reg = await mt.register(mail, password, code, device);
      if (reg.ok) {
        const p = await mt.profile(reg.token, undefined, reg.device);
        const s = {
          token: reg.token,
          email: mail,
          nickname: p.data?.nickname || '',
          uid: reg.uid || String(p.data?.id || ''),
          udid: reg.udid,
          device: reg.device
        };
        saveSession(s);
        process.stdout.write(`Account created (${s.nickname || mail})\n`);
        return s;
      }
      process.stdout.write(`Register failed: ${reg.message || 'error'}\n`);
      continue;
    }

    const mail = await ask(rl, 'Email: ');
    if (!mail) continue;
    const password = await ask(rl, 'Password: ');
    const res = await mt.login(mail, password);
    if (res.ok) {
      const p = await mt.profile(res.token);
      const s = {
        token: res.token,
        email: mail,
        nickname: p.data?.nickname || '',
        uid: res.uid || String(p.data?.id || '')
      };
      saveSession(s);
      process.stdout.write(`Signed in (${s.nickname || mail})\n`);
      return s;
    }
    process.stdout.write(`Login failed: ${res.message || 'invalid credentials'}\n`);
  }
}

// start / online / remove, same as the npm scripts, so the CLI can do everything
function runApp(name) {
  if (name === 'online') process.env.MOBI_RELAY = '1';
  require(name === 'online' ? './online' : './server');
}
function runRemove(extra) {
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'remove.js'), ...extra], { stdio: 'inherit' });
  process.exit(r.status || 0);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const cmd = rawArgs[0];
  if (cmd === 'start' || cmd === 'online') return runApp(cmd);
  if (cmd === 'remove') return runRemove(rawArgs.slice(1));
  const flags = parseFlags(rawArgs);
  if (flags.episode && flags.views) {
    const session = loadSession();
    if (!session?.token) {
      console.error('No saved session. Run `npm run cli` once to sign in.');
      process.exit(1);
    }
    const res = await runViews(session.token, flags.episode, Number(flags.views), Number(flags.processes || 5), null);
    process.stdout.write(`Done: ${res.ok} ok, ${res.fail} failed in ${(res.elapsedMs / 1000).toFixed(2)}s (${res.rate} req/s)\n`);
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    process.stdout.write(`\nmobi-views (${CORES} CPU cores)\n\n`);
    const session = await ensureAuth(rl);

    while (true) {
      const q = await ask(rl, '\nSearch book (or episode:<id>, start, online, remove, q to quit): ');
      if (!q || q.toLowerCase() === 'q') break;
      if (q === 'start' || q === 'online') { rl.close(); return runApp(q); }
      if (q === 'remove') { rl.close(); return runRemove([]); }

      let episodeId = '';
      let novel = null;

      if (q.startsWith('episode:')) {
        episodeId = q.slice('episode:'.length).trim();
      } else {
        const list = await mt.search(session.token, q);
        if (!list.length) {
          process.stdout.write('No results.\n');
          continue;
        }
        list.slice(0, 12).forEach((n, idx) => {
          process.stdout.write(
            `  ${idx + 1}) ${n.title}  [${n.watch} views | ${n.episodes} eps | ep:${n.firstEpisodeId}]\n`
          );
        });
        const pick = await ask(rl, 'Pick number: ');
        const chosen = list[Number(pick) - 1];
        if (!chosen) continue;
        novel = chosen;
        episodeId = chosen.firstEpisodeId;
      }

      if (!episodeId) continue;

      const views = Math.max(1, Math.floor(Number(await ask(rl, 'Total views (e.g. 100): ')) || 10));
      const procs = Math.max(1, Math.floor(Number(await ask(rl, 'Concurrency / processes (e.g. 5 or 500): ')) || 5));
      const lanes = Math.min(views, procs);
      const osProcs = Math.min(CORES, lanes);
      process.stdout.write(`Launching ${lanes} concurrent lanes across ${osProcs} OS processes for ${views} views on episode ${episodeId}...\n`);

      const summary = await runViews(session.token, episodeId, views, procs, novel);
      process.stdout.write(
        `Finished: ${summary.ok}/${summary.total} ok in ${(summary.elapsedMs / 1000).toFixed(2)}s (${summary.rate} req/s)\n`
      );
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});