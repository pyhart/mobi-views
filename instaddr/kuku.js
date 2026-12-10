// The InstAddr (m.kuku.lu) calls, all run inside the real Chrome page so they carry your login.
const fs = require('fs');
const path = require('path');
const { Page, SITE } = require('./browser');

let page = null;
let csrf = '';

/* ---- Session mode ----
   A person solves the captcha and logs in once in the Chrome window. The cookies of that session are saved in
   .session.json. When Chrome is not running (a phone in Termux, a server), the same cookies are used with plain
   HTTP, so no browser is needed. If kuku stops accepting them, open Chrome again, log in, and it saves a fresh copy. */
const SESSION_FILE = path.join(__dirname, '.session.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const readSession = () => { try { const s = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); return s && s.cookies && s.cookies.cookie_sessionhash ? s : null; } catch { return null; } };
const writeSession = (s) => fs.writeFileSync(SESSION_FILE, JSON.stringify({ ...s, savedAt: Date.now() }));

class WebPage {
  constructor(s) { this.isWeb = true; this.closed = false; this.ua = s.ua || UA; this.jar = { ...s.cookies }; }
  cookie(name) { return this.jar[name] || ''; }
  setCookie(name, value) { this.jar[name] = value; this.save(); }
  save() { try { writeSession({ ua: this.ua, cookies: this.jar }); } catch {} }
  async fetch(url, { method = 'GET', body = null, headers = {} } = {}) {
    const cookie = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(url.startsWith('http') ? url : SITE + url, { method, body, headers: { 'user-agent': this.ua, 'accept-language': 'en-US,en;q=0.9', cookie, ...headers }, signal: AbortSignal.timeout(20000) });
    let changed = false;
    for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      if (i > 0) { this.jar[kv.slice(0, i).trim()] = kv.slice(i + 1); changed = true; }
    }
    if (changed) this.save();
    return { status: r.status, text: await r.text() };
  }
}

async function chromeIsUp() {
  try { await fetch(`http://127.0.0.1:${Number(process.env.IA_DEBUG_PORT || 9333)}/json/list`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

let lastBlock = false;   // the last saved-session check was blocked by Cloudflare
async function getPage() {
  if (page && !page.closed) return page;
  // Chrome running: use it. Not running but a saved session exists: plain HTTP. Otherwise open Chrome so a person can log in.
  if (!(await chromeIsUp())) {
    const s = readSession();
    if (s && process.env.IA_MODE !== 'chrome') {
      const w = new WebPage(s);
      // A saved session can be out of date (the real login may live in the Chrome profile). If it no longer works and
      // Chrome is installed here, use Chrome, which still holds the login.
      let good = true;
      try { const t = await w.fetch('/index._addrlist.php'); good = t.text.includes('[OK]'); lastBlock = !good && (t.status === 403 || /Just a moment|challenge/i.test(t.text)); } catch {}
      if (good || !require('./browser').chromeExe()) { page = w; return page; }
    }
  }
  page = await Page.attach();
  return page;
}

// Copy the logged-in browser session to .session.json (called while Chrome is open).
let lastExport = 0;
async function exportSession(force) {
  const p = await getPage();
  if (p.isWeb) return readSession();
  if (!force && Date.now() - lastExport < 60000) return readSession();
  const all = (await p.send('Network.getAllCookies')).cookies.filter((c) => /kuku\.lu$/.test(c.domain.replace(/^\./, '')));
  const cookies = {}; for (const c of all) cookies[c.name] = c.value;
  if (!cookies.cookie_sessionhash) return null;
  lastExport = Date.now();
  const s = { ua: await p.eval('navigator.userAgent'), cookies };
  writeSession(s);
  return s;
}
function importSession(s) {
  if (!s || !s.cookies || !s.cookies.cookie_sessionhash) throw new Error('That is not a kuku session.');
  writeSession({ ua: s.ua || UA, cookies: s.cookies });
  if (page && page.isWeb) page = null;
  csrf = '';
}

const qs = (o) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v ?? '')}`).join('&');

async function token(p) {
  csrf = (p.isWeb ? p.cookie('cookie_csrf_token') : await p.eval(`(document.cookie.match(/cookie_csrf_token=([^;]+)/)||[])[1]||''`)) || csrf;
  return csrf;
}

async function get(path, params = {}) {
  const p = await getPage();
  const t = await token(p);
  const r = await p.fetch(`/${path}?${qs({ nopost: 1, ...params, csrf_token_check: t })}`);
  if (r.status === 403 && /challenge|Just a moment/i.test(r.text)) throw new Error('Cloudflare check: open the Chrome window and let the page load once');
  return r;
}

async function post(path, form) {
  const p = await getPage();
  const t = await token(p);
  return p.fetch(`/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: qs({ ...form, csrf_token_check: t })
  });
}

const unhtml = (s) => String(s || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

// Are we logged in? The address list page says [OK] only for a valid session.
async function status() {
  try {
    const p = await getPage();
    const url = p.isWeb ? SITE + '/' : await p.eval('location.href');
    const r = await get('index._addrlist.php');
    const ok = r.status === 200 && r.text.includes('[OK]');
    if (ok && !p.isWeb) exportSession().catch(() => {});
    return { chrome: !p.isWeb, mode: p.isWeb ? 'session' : 'chrome', loggedIn: ok, url, reason: ok ? '' : (p.isWeb ? (lastBlock || r.status === 403 ? 'cloudflare' : 'expired') : 'login') };
  } catch (e) {
    const m = String(e.message || '');
    const reason = /No Chrome|Chrome did not start/i.test(m) ? 'nochrome' : /Cloudflare/i.test(m) ? 'cloudflare' : 'error';
    return { chrome: false, loggedIn: false, error: m, reason };
  }
}

// Who is logged in? The page lists the ID, password, recovery email and 2FA of the account in use.
async function account() {
  const p = await getPage();
  const t = (await p.fetch('/')).text;
  const pick = (re) => { const m = re.exec(t); return m ? unhtml(m[1]) : ''; };
  const id = pick(/id="area_numberview"[^>]*>\s*([^<]*?)\s*</);
  const password = pick(/id="area_passwordview_copy"[^>]*>([^<]*)</);
  let recovery = pick(/id="area_rescueaddrview"[^>]*>\s*([^<]*?)\s*</);
  let twofa = pick(/id="area_2faview"[^>]*>\s*([^<]*?)\s*</);
  if (/^\(none\)$/i.test(recovery)) recovery = '';
  if (/^\(none\)$/i.test(twofa)) twofa = '';
  return { id, password, recovery, twofa };
}

// Switch the browser to another kuku session (what the site's own page does after a login).
async function setSession(hash) {
  const p = await getPage();
  if (p.isWeb) { p.setCookie('cookie_sessionhash', encodeURIComponent(hash)); csrf = ''; await p.fetch('/'); return; }
  await p.eval(`document.cookie='cookie_sessionhash='+encodeURIComponent(${JSON.stringify(hash)})+'; expires=Mon, 31-Dec-2029 23:59:59 GMT; domain=m.kuku.lu; path=/; Secure'; 1`);
  await p.send('Page.navigate', { url: 'https://m.kuku.lu/' });
  await new Promise((r) => setTimeout(r, 2500));
  csrf = '';
}

// Log in with an InstAddr ID and password. sync='yes' moves the mailboxes of the account you were in
// into the one you log in to, so everything ends up in one kuku account.
async function login({ id, password, confirmcode = '', sync = 'yes' } = {}) {
  if (!id || !password) throw new Error('ID and password are required');
  const r = await post('index.php', { action: 'checkLogin', confirmcode, nopost: 1, number: id, password, syncconfirm: sync });
  const t = r.text.trim();
  if (t.includes('OK:')) {
    await setSession(t.split('OK:')[1].trim());
    return { ok: true };
  }
  if (t === 'REQ:SYNC_CONFIRM') return { ok: false, need: 'sync' };
  if (t === 'REQ:2FA_AUTH_MAIL') return { ok: false, need: '2fa', message: 'A verification code was sent to your recovery email.' };
  if (t === 'REQ:2FA_AUTH_OTP') return { ok: false, need: '2fa', message: 'Enter your authenticator code.' };
  if (t === 'REQ:2FA_CODE_FAILED') return { ok: false, need: '2fa', message: 'That code was wrong. Try again.' };
  throw new Error(unhtml(t.replace(/^NG:/, '')) || 'Login failed');
}

// Log out of this account. kuku hands back a fresh anonymous session, so you can log in to another one.
async function logout() {
  const r = await get('index.php', { action: 'singleLogout', alldevice: '' });
  const m = /UID=([^;&\s]+)/.exec(r.text);
  if (!m) throw new Error(unhtml(r.text.replace(/^NG:/, '')) || 'Could not log out');
  await setSession(decodeURIComponent(m[1]));
  return { ok: true };
}

async function domains() {
  const r = await getPage().then((p) => p.fetch('/'));
  const out = [];
  const re = /name="input_manualmaildomain"[^>]*value="([^"]+)"/g;
  let m;
  while ((m = re.exec(r.text))) out.push(m[1]);
  return out;
}

async function listAddresses() {
  const r = await get('index._addrlist.php');
  const out = [];
  const re = /id="area_mail_([a-f0-9]{16,})"[\s\S]*?<span id="area_mailaddr_\1">([^<]+)<\/span>/g;
  let m;
  while ((m = re.exec(r.text))) out.push({ id: m[1], address: m[2].trim() });
  return out;
}

// Every address on the account (the site shows 50 per page, newest first).
async function listAllAddresses() {
  const p = await getPage();
  const out = [], seen = new Set();
  for (let pg = 0; pg < 80; pg++) {
    const t = (await p.fetch('/index._addrlist.php?page=' + pg)).text;
    let n = 0;
    for (const m of t.matchAll(/id="area_mail_([a-f0-9]{16,})"[\s\S]*?<span id="area_mailaddr_\1">([^<]+)<\/span>/g)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]); out.push({ id: m[1], address: m[2].trim() }); n++;
    }
    if (!n) break;
  }
  return out;
}

// kuku's own page fills a Cloudflare Turnstile token before it lets an address be created. One token can serve several
// addresses (sixteen at once worked in a test; twelve is kept as the limit), and a fresh one takes ~10 seconds, so a token is shared by the signups running at the
// same time and the next one is prepared in the page while the current one is used. Only the Chrome page can make it.
const TOKEN_USES = 12;
let bank = { token: '', uses: 0, at: 0 };
let refilling = null;
const sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
async function pageToken(p, waitMs) {
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    const t = await p.eval("window.recaptcha_token||''").catch(() => '');
    if (t) return t;
    await sleep2(400);
  }
  return '';
}
// take the token the page has made, then reset the widget so the next one is made while this one is used
function refill(p, soft) {
  if (refilling) return refilling;
  refilling = (async () => {
    // soft = preparing ahead: wait for the token the page is already making (it was reset when the last one was taken)
    let t = await pageToken(p, soft ? 30000 : 2000);
    if (!t && !soft) {   // nothing ready: ask the widget for one and wait for it
      await p.eval("try{turnstile.reset('#cf-turnstile')}catch(e){} 1").catch(() => {});
      t = await pageToken(p, 45000);
    }
    if (t) { bank = { token: t, uses: 0, at: Date.now() }; await p.eval("try{window.recaptcha_token='';turnstile.reset('#cf-turnstile')}catch(e){} 1").catch(() => {}); }
    return t;
  })().finally(() => { refilling = null; });
  return refilling;
}
async function takeToken(p) {
  if (p.isWeb) return '';
  for (let spins = 0; spins < 6; spins++) {
    const fresh = bank.token && bank.uses < TOKEN_USES && Date.now() - bank.at < 4 * 60 * 1000;
    if (fresh) {
      bank.uses++;
      if (bank.uses >= TOKEN_USES - 2) refill(p, true).catch(() => {});        // prepare the next one early
      return bank.token;
    }
    await refill(p);
  }
  return '';
}
const LIMIT_RE = /exceeded the maximum permitted number|maximum number of (e-?mail )?addresses/i;
async function withToken(fn) {
  let p = await getPage();
  // The plain-HTTP session cannot make the token: use the Chrome window (opened here if it is not running)
  if (p.isWeb && require('./browser').chromeExe()) { page = await Page.attach(); p = page; csrf = ''; }
  let r;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await takeToken(p);
    r = await fn(token);
    // kuku answers a used-up or missing token with its address-limit text: take a fresh token once before believing it
    if (!(token && LIMIT_RE.test(unhtml(r.text)) && attempt === 0)) break;
    if (bank.token === token) bank = { token: '', uses: 0, at: 0 };      // only drop it if nobody has replaced it already
  }
  return r;
}

async function createAddress({ mode = 'auto', user = '', domain = '' } = {}) {
  let r;
  if (mode === 'manual') {
    if (!user || !domain) throw new Error('manual needs user and domain');
    const chk = await get('index.php', { action: 'checkNewMailUser', newdomain: domain, newuser: user });
    const ans = chk.text.trim();
    if (ans.startsWith('OFFER:')) {            // kuku's way of saying "taken or not allowed, how about this instead"
      const e = new Error(`${user}@${domain} is not available`);
      e.taken = true;
      throw e;
    }
    if (ans !== 'OK') throw new Error(unhtml(ans).replace(/^NG:/, '') || 'That name is not available');
    r = await withToken((recaptcha_token) => get('index.php', { action: 'addMailAddrByManual', by_system: 1, t: Math.floor(Date.now() / 1000), newdomain: domain, newuser: user, recaptcha_token }));
  } else {
    const action = mode === 'onetime' ? 'addMailAddrByOnetime' : 'addMailAddrByAuto';
    r = await withToken((recaptcha_token) => get('index.php', { action, by_system: 1, recaptcha_token }));
  }
  const t = r.text.trim();
  if (!t.startsWith('OK:')) {
    const e = new Error(unhtml(t.replace(/^NG:/, '')) || 'Could not create the address');
    e.limit = /exceeded the maximum permitted number|maximum number of (e-?mail )?addresses/i.test(e.message);
    throw e;
  }
  const address = t.slice(3).split(',,')[0].trim();
  return { address, mode };
}

// Delete by address (a failed signup's mailbox): the newest addresses are on the first pages of the list.
async function deleteByAddress(addrs) {
  const want = new Set(addrs.map((a) => String(a).trim().toLowerCase()));
  const ids = [];
  const p = await getPage();
  for (let pg = 0; pg < 3 && ids.length < want.size; pg++) {
    const t = (await p.fetch('/index._addrlist.php?page=' + pg)).text;
    for (const m of t.matchAll(/id="area_mail_([a-f0-9]{16,})"[\s\S]*?<span id="area_mailaddr_\1">([^<]+)<\/span>/g)) {
      if (want.has(m[2].trim().toLowerCase())) ids.push(m[1]);
    }
  }
  if (!ids.length) return { ok: true, deleted: 0 };
  const r = await deleteAddresses(ids);
  return { ok: r.ok, deleted: ids.length };
}

async function deleteAddresses(ids) {
  const r = await get('index._addrlist.php', { action: 'delAddrList', num_list: ids.join(',') });
  return { ok: r.status === 200 };
}

// Several signups wait for their own code at once: share one fetch of the inbox page for 1.5 seconds instead of one each.
const listCache = new Map();
function listRaw(pg) {
  const c = listCache.get(pg);
  if (c && Date.now() - c.at < 1500) return c.p;
  const p = get('recv._ajax.php', { page: pg });
  listCache.set(pg, { at: Date.now(), p });
  p.catch(() => listCache.delete(pg));
  return p;
}

// Mail list. The page reveals each mail through openMailData('num','key','params').
async function listMails({ page: pg = 0, address = '' } = {}) {
  const r = await listRaw(pg);
  if (!r.text.includes('[OK]')) throw new Error('Not logged in (open the Chrome window and log in)');
  const mails = [];
  const seen = new Set();
  const re = /openMailData\(\s*['"]?([A-Za-z0-9_-]+)['"]?\s*,\s*['"]([^'"]*)['"]\s*,\s*['"]([^'"]*)['"]/g;
  let m;
  while ((m = re.exec(r.text))) {
    const [, num, key, param] = m;
    if (seen.has(num)) continue;
    seen.add(num);
    const par = {};
    param.split(/[;&]/).forEach((kv) => {
      const i = kv.indexOf('=');
      if (i < 0) return;
      try { par[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); } catch { par[kv.slice(0, i)] = kv.slice(i + 1); }
    });
    // the row is: ...area_mail_protect_<num> ... <b><span>SUBJECT</span></b> ... "14:25 (11sec) | Name <a@b> » to"
    const at = r.text.indexOf(`area_mail_protect_${num}`);
    const row = at >= 0 ? r.text.slice(at, at + 3000) : '';
    const sub = /<b>\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(row);
    const meta = /class="font_gray">([\s\S]*?)<\/div>/.exec(row);
    const metaText = meta ? unhtml(meta[1]) : '';
    const pick = (id) => (id === 'area_mail_title' ? (sub ? unhtml(sub[1]) : '') : id === 'area_mail_date' ? (metaText.split('|')[0] || '').trim() : '');
    mails.push({
      id: num,
      key,
      from: par.from || '',
      to: par.to || '',
      subject: pick('area_mail_title'),
      unread: new RegExp(`area_mail_unread_${num}"[^>]*>`).test(r.text) && !new RegExp(`id="area_mail_unread_${num}"[^>]*display:\\s*none`).test(r.text),
      received: pick('area_mail_date') || pick('area_mail_time')
    });
  }
  // Only mail sent to exactly this address (a mail whose recipient is unknown is kept, and checked by its text later).
  const want = address.trim().toLowerCase();
  const filtered = want ? mails.filter((x) => {
    const to = (x.to || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+/g);
    return !to || to.includes(want);
  }) : mails;
  return { page: pg, count: filtered.length, mails: filtered, hasMore: /REQUEST_MAXPAGE|area-maillist-pageing-message/.test(r.text) };
}

async function readMail(id, key) {
  const r = await post('smphone.app.recv.view.php', { num: id, key, noscroll: 1 });
  const html = r.text;
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const links = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((x) => x[1]).filter((u) => !/kuku\.lu|aquapal/.test(u));
  return {
    id,
    text: unhtml(body),
    links: [...new Set(links)],
    codes: [...new Set((unhtml(body).match(/(?<![\w.])\d{4,8}(?![\w.])/g) || []))].slice(0, 5),
    html
  };
}

module.exports = { listAllAddresses, deleteByAddress, exportSession, importSession, status, account, login, logout, domains, listAddresses, createAddress, deleteAddresses, listMails, readMail, getPage };
