#!/usr/bin/env node
// Command line for the instaddr API. Start the server first (npm start), then:  node cli.js help
const BASE = (process.env.INSTADDR || 'http://127.0.0.1:8801').replace(/\/$/, '');
const KEY = process.env.INSTADDR_KEY || '';

async function call(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  }).catch(() => { console.error(`Cannot reach ${BASE}. Is "npm start" running?`); process.exit(2); });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

const args = process.argv.slice(2);
const cmd = args.shift();
const flag = (n, d = '') => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const has = (n) => args.includes(`--${n}`);
const out = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

const HELP = `instaddr cli

  status                          is Chrome open and are you logged in
  open                            open the Chrome window
  domains                         domains you can pick
  list                            your addresses
  new [--count 3]                 random addresses
  new --name bob --domain a.b     a named address (exit code 3 if the name is taken)
  delete <id> [<id> ...]          delete addresses by id (ids come from "list")
  mails [--address a@b]           the inbox
  read <id> <key>                 one mail (id and key come from "mails")
  wait --address a@b [--timeout 60]
                                  wait for the next mail
  otp --address a@b [--timeout 90] [--from word] [--digits 6]
                                  wait for a code and print only the code
  login --id ID --password PW [--code 123456] [--remember]
  logout
  saved                           accounts you chose to remember

Set INSTADDR to use another address and INSTADDR_KEY for an API key.`;

(async () => {
  let r;
  switch (cmd) {
    case 'status': r = await call('GET', '/api/status'); break;
    case 'open': r = await call('POST', '/api/open'); break;
    case 'domains': r = await call('GET', '/api/domains'); if (r.status === 200) return out(r.data.domains.join('\n')); break;
    case 'list': r = await call('GET', '/api/addresses'); if (r.status === 200) return out(r.data.addresses.map((a) => `${a.id}  ${a.address}`).join('\n')); break;
    case 'new': {
      const name = flag('name');
      r = await call('POST', '/api/addresses', name ? { mode: 'manual', user: name, domain: flag('domain') } : { mode: 'auto', count: Number(flag('count', 1)) });
      if (r.data.taken) { console.error(r.data.errors[0]); process.exit(3); }
      if (r.status === 200) return out(r.data.created.map((a) => a.address).join('\n'));
      break;
    }
    case 'delete': r = await call('DELETE', '/api/addresses', { ids: args }); break;
    case 'mails': r = await call('GET', `/api/mails?address=${encodeURIComponent(flag('address'))}`); break;
    case 'read': r = await call('GET', `/api/mails/${args[0]}?key=${encodeURIComponent(args[1] || '')}`); if (r.status === 200) return out(r.data.text); break;
    case 'wait': r = await call('GET', `/api/wait?address=${encodeURIComponent(flag('address'))}&timeout=${flag('timeout', 60)}`); break;
    case 'otp':
      r = await call('GET', `/api/otp?address=${encodeURIComponent(flag('address'))}&timeout=${flag('timeout', 90)}&from=${encodeURIComponent(flag('from'))}&digits=${flag('digits', 0)}`);
      if (r.status === 200) return out(r.data.otp);
      break;
    case 'login': r = await call('POST', '/api/login', { id: flag('id'), password: flag('password'), confirmcode: flag('code'), remember: has('remember') }); break;
    case 'logout': r = await call('POST', '/api/logout'); break;
    case 'saved': r = await call('GET', '/api/saved'); break;
    default: return out(HELP);
  }
  if (r.status >= 400) { console.error(r.data.error || JSON.stringify(r.data)); process.exit(r.status === 408 ? 4 : 1); }
  out(r.data);
})();
