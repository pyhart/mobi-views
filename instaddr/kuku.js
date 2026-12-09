// The InstAddr (m.kuku.lu) calls, all run inside the real Chrome page so they carry your login.
const { Page } = require('./browser');

let page = null;
let csrf = '';

async function getPage() {
  if (page && !page.closed) return page;
  page = await Page.attach();
  return page;
}

const qs = (o) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v ?? '')}`).join('&');

async function token(p) {
  csrf = (await p.eval(`(document.cookie.match(/cookie_csrf_token=([^;]+)/)||[])[1]||''`)) || csrf;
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
    const url = await p.eval('location.href');
    const r = await get('index._addrlist.php');
    const ok = r.status === 200 && r.text.includes('[OK]');
    return { chrome: true, loggedIn: ok, url };
  } catch (e) {
    return { chrome: false, loggedIn: false, error: e.message };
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
    r = await get('index.php', { action: 'addMailAddrByManual', by_system: 1, t: Math.floor(Date.now() / 1000), newdomain: domain, newuser: user });
  } else {
    const action = mode === 'onetime' ? 'addMailAddrByOnetime' : 'addMailAddrByAuto';
    r = await get('index.php', { action, by_system: 1, recaptcha_token: '' });
  }
  const t = r.text.trim();
  if (!t.startsWith('OK:')) throw new Error(unhtml(t.replace(/^NG:/, '')) || 'Could not create the address');
  const address = t.slice(3).split(',,')[0].trim();
  return { address, mode };
}

async function deleteAddresses(ids) {
  const r = await get('index._addrlist.php', { action: 'delAddrList', num_list: ids.join(',') });
  return { ok: r.status === 200 };
}

// Mail list. The page reveals each mail through openMailData('num','key','params').
async function listMails({ page: pg = 0, address = '' } = {}) {
  const r = await get('recv._ajax.php', { page: pg });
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
  const filtered = address ? mails.filter((x) => !x.to || x.to.toLowerCase().includes(address.toLowerCase())) : mails;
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

module.exports = { status, account, login, logout, domains, listAddresses, createAddress, deleteAddresses, listMails, readMail, getPage };
