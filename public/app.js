const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ---------------- state ---------------- */
const DEFAULTS = { theme: 'auto', retries: 4, defViews: 100, defProcs: 20, notify: false };
let settings = { ...DEFAULTS, ...safeParse(localStorage.getItem('mv.settings')) };
let authMode = 'creds';
let selectedNovel = null;
let manualMode = false;
let sse = null;
let wasRunning = false;
let hostCores = 4;
let otpTimer = null;
let profile = null;
let currentTab = 'dashboard';

function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveSettings() { localStorage.setItem('mv.settings', JSON.stringify(settings)); }
const fmt = (n) => Number(n || 0).toLocaleString();

async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });

function showMsg(el, msg) {
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}

function toast(msg, ms = 3200) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, ms);
}

function initialOf(name) { return (name || '?').trim().charAt(0).toUpperCase() || '?'; }
function setAvatar(el, url, name) {
  el.textContent = '';
  if (url) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => { el.textContent = initialOf(name); };
    img.src = url;
    el.appendChild(img);
  } else el.textContent = initialOf(name);
}

/* ---------------- segmented controls ---------------- */
function moveThumb(seg) {
  const thumb = seg.querySelector('.seg-thumb');
  const active = seg.querySelector('.seg.active');
  if (!thumb || !active || !active.offsetWidth) return;
  thumb.style.width = `${active.offsetWidth}px`;
  thumb.style.transform = `translateX(${active.offsetLeft - 2}px)`;
}
function refreshThumbs() { $$('.segmented').forEach(moveThumb); }
window.addEventListener('resize', refreshThumbs);

/* ---------------- theme ---------------- */
function applyTheme() {
  if (settings.theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
  $$('#themeSeg .seg').forEach((b) => b.classList.toggle('active', b.dataset.theme === settings.theme));
  requestAnimationFrame(() => moveThumb($('themeSeg')));
}

/* ---------------- icons ---------------- */
const ICONS = {
  dashboard: 'M4 13h6V4H4v9zm0 7h6v-5H4v5zm10 0h6v-9h-6v9zm0-16v5h6V4h-6z',
  likes: 'M12 21l-1.5-1.3C5.4 15.1 2 12.1 2 8.5 2 5.5 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.5 22 8.5c0 3.6-3.4 6.6-8.5 11.2L12 21z',
  accounts: 'M9 11a4 4 0 100-8 4 4 0 000 8zm0 2c-3.3 0-7 1.6-7 4v2h14v-2c0-2.4-3.7-4-7-4zm8-2a3 3 0 100-6 3 3 0 000 6zm.5 2c2.6.2 4.5 1.5 4.5 3.5V19h-4v-2c0-1.4-.7-2.8-1.9-3.8.4-.1.9-.2 1.4-.2z',
  history: 'M13 3a9 9 0 00-9 9H1l4 4 4-4H6a7 7 0 117 7 7 7 0 01-4.9-2l-1.4 1.4A9 9 0 1013 3zm-1 5v5l4 2 .8-1.3-3.3-1.7V8H12z',
  settings: 'M19.4 13a7.6 7.6 0 000-2l2.1-1.6-2-3.4-2.5 1a7.4 7.4 0 00-1.7-1L15 3h-4l-.4 3a7.4 7.4 0 00-1.7 1l-2.5-1-2 3.4L6.6 11a7.6 7.6 0 000 2l-2.1 1.6 2 3.4 2.5-1c.5.4 1.1.7 1.7 1l.4 3h4l.4-3c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.4L19.4 13zM13 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z',
  search: 'M11 4a7 7 0 105.2 11.7l3.6 3.6 1.4-1.4-3.6-3.6A7 7 0 0011 4zm0 2a5 5 0 110 10 5 5 0 010-10z'
};
$$('.ic-slot').forEach((el) => { el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[el.dataset.ic] || ''}"/></svg>`; });
const TITLES = { dashboard: 'Dashboard', likes: 'Likes', accounts: 'Accounts', history: 'History', settings: 'Settings', profile: 'Profile' };

function moveSideThumb() {
  const thumb = $('sideThumb');
  const active = document.querySelector('#sideNav .side-item.active');
  if (!thumb) return;
  if (!active || !active.offsetHeight) { thumb.style.opacity = '0'; return; }
  thumb.style.height = `${active.offsetHeight}px`;
  thumb.style.transform = `translateY(${active.offsetTop}px)`;
  thumb.style.opacity = '1';
}
window.addEventListener('resize', moveSideThumb);

/* ---------------- micro-interactions ---------------- */
// Count numbers up or down instead of snapping.
const numTween = new WeakMap();
function setNum(el, value) {
  const to = Number(value) || 0;
  const from = Number(el.dataset.n ?? '0') || 0;
  if (from === to && el.dataset.n !== undefined) return;
  el.dataset.n = String(to);
  cancelAnimationFrame(numTween.get(el));
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(to - from) < 2) {
    el.textContent = fmt(to);
    return;
  }
  const t0 = performance.now();
  const dur = 420;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1) numTween.set(el, requestAnimationFrame(step));
  };
  numTween.set(el, requestAnimationFrame(step));
}

// Material-style touch ripple on buttons, rows and nav items.
document.addEventListener('pointerdown', (e) => {
  const host = e.target.closest('.btn, .bar-pill, .side-item, .link-row, .result-item, .preset, .h-item, .seg');
  if (!host || host.disabled) return;
  host.classList.add('rip-host');
  const r = host.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2;
  const dot = document.createElement('span');
  dot.className = 'ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  host.appendChild(dot);
  setTimeout(() => dot.parentNode && dot.parentNode.removeChild(dot), 650);
}, { passive: true });

function skeletons(list, n = 4) {
  list.innerHTML = '';
  for (let i = 0; i < n; i++) { const d = document.createElement('div'); d.className = 'skel'; list.appendChild(d); }
}

// Top bar gains a shadow once the page scrolls (phones).
window.addEventListener('scroll', () => {
  const nav = document.querySelector('.app-main > .nav');
  if (nav) nav.classList.toggle('scrolled', window.scrollY > 4);
}, { passive: true });

// Ctrl/Cmd+K jumps to the search box of the current page.
function focusSearch() {
  const tab = currentTab === 'likes' ? 'likes' : 'dashboard';
  if (currentTab !== tab) showTab(tab);
  setTimeout(() => $(tab === 'likes' ? 'likeSearchInput' : 'searchInput').focus(), 60);
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !$('appView').classList.contains('hidden')) {
    e.preventDefault();
    focusSearch();
  }
});
$('sideSearch').onclick = focusSearch;

// Floating action dock: appears once a book is picked.
function updateDock() {
  const dock = $('dock');
  let show = false;
  if (currentTab === 'dashboard' && selectedNovel && !$('startBtn').classList.contains('hidden')) {
    show = true;
    $('dockTitle').textContent = selectedNovel.title;
    $('dockSub').textContent = `${fmt(selectedNovel.watch)} views · ${selectedNovel.episodes} eps`;
    $('dockBtn').textContent = 'Start';
    dock.dataset.for = 'dashboard';
  } else if (currentTab === 'likes' && likeNovel && !$('likeStart').classList.contains('hidden')) {
    const n = acctData ? acctData.active : 0;
    show = n > 0;
    $('dockTitle').textContent = likeNovel.title;
    $('dockSub').textContent = `${fmt(n)} worker${n === 1 ? '' : 's'} · ${likeMode === 'first' ? 'first page' : 'all pages'}`;
    $('dockBtn').textContent = 'Like now';
    dock.dataset.for = 'likes';
  }
  dock.classList.toggle('show', show);
}
$('dockBtn').onclick = () => (($('dock').dataset.for === 'likes') ? $('likeStart') : $('startBtn')).click();
setInterval(updateDock, 600);

/* ---------------- tabs ---------------- */
function showTab(name) {
  if (!['dashboard', 'likes', 'accounts', 'history', 'settings', 'profile'].includes(name)) name = 'dashboard';
  currentTab = name;
  $$('.pane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
  $$('.side-item, .bar-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $('barTitle').textContent = TITLES[name] || 'Dashboard';
  moveSideThumb();
  updateDock();
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  window.scrollTo({ top: 0 });
  if (name === 'accounts') { loadAccounts(); requestAnimationFrame(refreshThumbs); }
  if (name === 'likes') { loadAccounts(); pollLikes(); requestAnimationFrame(refreshThumbs); }
  if (name === 'history') loadHistory();
  if (name === 'profile') { loadProfile(); loadHistory(); }
  if (name === 'settings') { loadProxy(); requestAnimationFrame(refreshThumbs); }
}
$$('[data-tab]').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
$$('[data-go]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); showTab(b.dataset.go); }));

/* ---------------- auth ---------------- */
function setAuthMode(mode) {
  authMode = mode;
  ['Creds', 'Register', 'Token'].forEach((m) => $(`mode${m}`).classList.toggle('active', m.toLowerCase() === mode));
  $('credsFields').classList.toggle('hidden', mode !== 'creds');
  $('registerFields').classList.toggle('hidden', mode !== 'register');
  $('tokenFields').classList.toggle('hidden', mode !== 'token');
  $('authTitle').textContent = mode === 'register' ? 'Create account' : 'Welcome back';
  $('authSubtitle').textContent = mode === 'register'
    ? 'Verify your email and you are in.'
    : mode === 'token' ? 'Paste an access token to continue.' : 'Sign in with your MangaToon account.';
  $('loginBtn').textContent = mode === 'register' ? 'Create account' : 'Continue';
  showMsg($('authError'), '');
  showMsg($('authInfo'), '');
  moveThumb($('modeCreds').parentElement);
}
$('modeCreds').onclick = () => setAuthMode('creds');
$('modeRegister').onclick = () => setAuthMode('register');
$('modeToken').onclick = () => setAuthMode('token');

$$('[data-eye]').forEach((b) => {
  b.onclick = () => {
    const inp = $(b.dataset.eye);
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    b.textContent = show ? 'Hide' : 'Show';
  };
});

function startOtpCooldown(seconds) {
  clearInterval(otpTimer);
  let left = seconds;
  const btn = $('sendOtpBtn');
  btn.disabled = true;
  btn.textContent = `${left}s`;
  otpTimer = setInterval(() => {
    if (--left <= 0) {
      clearInterval(otpTimer);
      btn.disabled = false;
      btn.textContent = 'Send code';
    } else btn.textContent = `${left}s`;
  }, 1000);
}

$('sendOtpBtn').onclick = async () => {
  showMsg($('authError'), '');
  showMsg($('authInfo'), '');
  const email = $('regEmailInput').value.trim();
  if (!email.includes('@')) return showMsg($('authError'), 'Enter a valid email first.');
  const btn = $('sendOtpBtn');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    await post('/api/register/send-code', { email });
    showMsg($('authInfo'), `Code sent to ${email}.`);
    startOtpCooldown(60);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Send code';
    showMsg($('authError'), err.message);
  }
};

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  showMsg($('authError'), '');
  showMsg($('authInfo'), '');
  const btn = $('loginBtn');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Please wait…';
  try {
    if (authMode === 'register') {
      const email = $('regEmailInput').value.trim();
      const code = $('regCodeInput').value.trim();
      const password = $('regPasswordInput').value;
      if (!email || !code || !password) throw new Error('Enter your email, code and a password.');
      await post('/api/register', { email, code, password });
    } else if (authMode === 'token') {
      const token = $('tokenInput').value.trim();
      if (!token) throw new Error('Paste your access token.');
      await post('/api/login', { token });
    } else {
      const email = $('emailInput').value.trim();
      const password = $('passwordInput').value;
      if (!email || !password) throw new Error('Enter your email and password.');
      await post('/api/login', { email, password });
    }
    await init();
  } catch (err) {
    showMsg($('authError'), err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
};

$('logoutBtn').onclick = async () => {
  if (!confirm('Sign out of this device?')) return;
  await post('/api/logout');
  if (sse) sse.close();
  selectedNovel = null;
  profile = null;
  renderSelected();
  await init();
};

/* ---------------- profile / history ---------------- */
function setSideUser(name, mail, avatar) {
  $('sideName').textContent = name || '-';
  $('sideMail').textContent = mail || '';
  setAvatar($('sideAvatar'), avatar, name);
}

async function loadProfile() {
  try {
    profile = await api('/api/profile');
  } catch { return; }
  const name = profile.nickname || profile.email || 'Account';
  $('profName').textContent = name;
  $('profEmail').textContent = profile.email || '-';
  $('profUid').textContent = profile.uid || '-';
  $('profToken').textContent = profile.tokenMasked || '-';
  $('profStatus').textContent = profile.stale ? 'Signed in (offline data)' : 'Signed in';
  setAvatar($('profAvatar'), profile.avatar, name);
  setAvatar($('navAvatar'), profile.avatar, name);
  setSideUser(name, profile.email, profile.avatar);
  $('greeting').textContent = `Hi ${profile.nickname || 'there'} - pick a book, choose a speed, send views.`;
}
$('refreshProfile').onclick = async () => { await loadProfile(); toast('Profile refreshed'); };

let historyItems = [];
async function loadHistory() {
  try { historyItems = (await api('/api/history')).items || []; } catch { return; }
  const list = $('historyList');
  list.innerHTML = '';
  $('historyEmpty').classList.toggle('hidden', historyItems.length > 0);
  $('clearHistory').classList.toggle('hidden', historyItems.length === 0);
  for (const h of historyItems) {
    const row = document.createElement('div');
    row.className = 'h-item';
    if (h.cover) { const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.src = h.cover; row.appendChild(img); }
    else { const ph = document.createElement('div'); ph.className = 'h-ph'; row.appendChild(ph); }
    const main = document.createElement('div');
    main.className = 'h-main';
    const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = h.title || `Episode ${h.episodeId}`;
    const m = document.createElement('div'); m.className = 'h-meta';
    m.textContent = `${new Date(h.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${(h.elapsedMs / 1000).toFixed(1)}s · ${h.rate}/s`;
    main.append(t, m);
    const res = document.createElement('div');
    res.className = 'h-res';
    const s1 = document.createElement('strong'); s1.textContent = `${fmt(h.ok)} / ${fmt(h.total)}`;
    const s2 = document.createElement('span');
    s2.textContent = h.fail ? `${fmt(h.fail)} failed` : 'All delivered';
    if (h.fail) s2.className = 'bad';
    res.append(s1, s2);
    row.append(main, res);
    list.appendChild(row);
  }
  const ok = historyItems.reduce((a, h) => a + h.ok, 0);
  const total = historyItems.reduce((a, h) => a + h.total, 0);
  $('lifeRuns').textContent = fmt(historyItems.length);
  $('lifeOk').textContent = fmt(ok);
  $('lifeRate').textContent = total ? `${((ok / total) * 100).toFixed(1)}%` : '-';
}
$('clearHistory').onclick = async () => {
  if (!confirm('Clear all run history?')) return;
  await post('/api/history/clear');
  loadHistory();
};

/* ---------------- settings ---------------- */
function bindSettings() {
  $$('#themeSeg .seg').forEach((b) => (b.onclick = () => { settings.theme = b.dataset.theme; saveSettings(); applyTheme(); }));
  const r = $('retriesInput');
  r.value = settings.retries;
  $('retriesVal').textContent = settings.retries;
  r.oninput = () => { settings.retries = Number(r.value); $('retriesVal').textContent = r.value; saveSettings(); };
  $('defViews').value = settings.defViews;
  $('defProcs').value = settings.defProcs;
  $('defViews').onchange = () => { settings.defViews = Math.max(1, Math.floor(Number($('defViews').value) || 100)); $('defViews').value = settings.defViews; saveSettings(); };
  $('defProcs').onchange = () => { settings.defProcs = Math.max(1, Math.floor(Number($('defProcs').value) || 20)); $('defProcs').value = settings.defProcs; saveSettings(); };
  $('optNotify').checked = settings.notify;
  $('optNotify').onchange = async () => {
    settings.notify = $('optNotify').checked;
    if (settings.notify && 'Notification' in window && Notification.permission === 'default') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') toast('Notifications blocked - you will still get an in-app alert.');
    }
    saveSettings();
  };
  $('viewsInput').value = settings.defViews;
  $('procsInput').value = settings.defProcs;
}

/* ---------------- proxies ---------------- */
let proxyMode = 'failover';
function setProxyMode(m) {
  proxyMode = m === 'rotate' ? 'rotate' : 'failover';
  $$('#proxyModeSeg .seg').forEach((b) => b.classList.toggle('active', b.dataset.pmode === proxyMode));
  requestAnimationFrame(() => moveThumb($('proxyModeSeg')));
}
$$('#proxyModeSeg .seg').forEach((b) => (b.onclick = () => setProxyMode(b.dataset.pmode)));

async function loadProxy() {
  let c;
  try { c = await api('/api/proxy'); } catch { return; }
  $('proxyEnabled').checked = c.enabled;
  $('proxyFallback').checked = c.fallbackDirect;
  $('proxyCount').textContent = c.count;
  $('proxyList').value = (c.proxies || []).join('\n');
  setProxyMode(c.mode);
}

async function saveProxy(silent) {
  const body = {
    enabled: $('proxyEnabled').checked,
    mode: proxyMode,
    fallbackDirect: $('proxyFallback').checked,
    text: $('proxyList').value
  };
  const r = await post('/api/proxy', body);
  $('proxyCount').textContent = r.count;
  $('proxyList').value = (r.proxies || []).join('\n');
  if (!silent) {
    let msg = `Saved ${r.count} prox${r.count === 1 ? 'y' : 'ies'}`;
    if (r.invalid) msg += ` · ${r.invalid} line${r.invalid === 1 ? '' : 's'} skipped`;
    toast(msg);
  }
  return r;
}
$('proxySave').onclick = async () => {
  const btn = $('proxySave');
  btn.disabled = true;
  try { await saveProxy(false); } catch (err) { toast(err.message); } finally { btn.disabled = false; }
};
// Persist quietly when the toggles flip so a run picks them up without a Save tap.
$('proxyEnabled').onchange = () => saveProxy(true).catch(() => {});
$('proxyFallback').onchange = () => saveProxy(true).catch(() => {});

function renderProxyResults(results) {
  const box = $('proxyResults');
  box.innerHTML = '';
  box.classList.toggle('hidden', !results.length);
  for (const r of results) {
    const row = document.createElement('div');
    row.className = 'proxy-res ' + (r.ok ? 'up' : 'down');
    const dot = document.createElement('span'); dot.className = 'pr-dot';
    const name = document.createElement('span'); name.className = 'pr-name'; name.textContent = r.proxy;
    const info = document.createElement('span'); info.className = 'pr-info';
    info.textContent = r.ok ? `${r.proto || 'ok'} · ${r.ms}ms` : (r.error || 'failed');
    row.append(dot, name, info);
    box.appendChild(row);
  }
}
$('proxyTest').onclick = async () => {
  const btn = $('proxyTest');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Testing…';
  $('proxyResults').classList.add('hidden');
  try {
    // Test exactly what is in the box right now, saved or not.
    const r = await post('/api/proxy/test', { text: $('proxyList').value });
    renderProxyResults(r.results || []);
    if (!r.results || !r.results.length) toast('Add some proxies first.');
    else {
      const up = r.results.filter((x) => x.ok).length;
      toast(`${up} of ${r.results.length} working`);
    }
  } catch (err) { toast(err.message); } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
};

/* ---------------- target / search ---------------- */
function makeCover(url, w) {
  if (!url) return null;
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  return img;
}

function renderSelected() {
  const box = $('selectedCard');
  box.innerHTML = '';
  if (!selectedNovel) return box.classList.add('hidden');
  box.classList.remove('hidden');
  const cover = makeCover(selectedNovel.cover);
  if (cover) box.appendChild(cover);
  const meta = document.createElement('div');
  meta.className = 'sel-meta';
  const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = selectedNovel.title;
  const s = document.createElement('div'); s.className = 'sel-sub';
  s.textContent = `${fmt(selectedNovel.watch)} views · ${selectedNovel.episodes} eps · ep ${selectedNovel.firstEpisodeId}`;
  meta.append(t, s);
  const btn = document.createElement('button');
  btn.className = 'btn ghost sm'; btn.type = 'button'; btn.textContent = 'Refresh';
  btn.onclick = () => refreshNovelDetail(selectedNovel.id, true);
  box.append(meta, btn);
}

async function refreshNovelDetail(id, manual) {
  if (!id) return;
  try {
    const { item } = await api(`/api/detail?id=${encodeURIComponent(id)}`);
    if (item && selectedNovel && selectedNovel.id === item.id) {
      selectedNovel = { ...selectedNovel, ...item };
      renderSelected();
      if (manual) toast('Updated');
    }
  } catch (err) { if (manual) toast(err.message); }
}

let lastResults = [];
function renderResults(items, fresh) {
  lastResults = items;
  const list = $('resultsList');
  list.classList.toggle('fresh', Boolean(fresh));
  const empty = $('resultsEmpty');
  list.innerHTML = '';
  empty.classList.toggle('hidden', items.length > 0);
  if (!items.length) { empty.textContent = 'No books found.'; return; }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'result-item' + (selectedNovel?.id === item.id ? ' active' : '');
    row.style.setProperty('--i', String(list.children.length));
    const cover = makeCover(item.cover);
    if (cover) row.appendChild(cover);
    const meta = document.createElement('div');
    meta.className = 'sel-meta';
    const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = item.title;
    const s = document.createElement('div'); s.className = 'sel-sub';
    s.textContent = `${item.author || 'Unknown'} · ${fmt(item.watch)} views · ${item.episodes} eps`;
    meta.append(t, s);
    row.appendChild(meta);
    row.onclick = () => {
      selectedNovel = item;
      manualMode = false;
      $('manualBox').classList.add('hidden');
      $('manualToggle').textContent = 'Use episode ID';
      renderSelected();
      renderResults(lastResults);
      if (window.innerWidth < 860) $('selectedCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    list.appendChild(row);
  }
}

$('manualToggle').onclick = () => {
  manualMode = !manualMode;
  $('manualBox').classList.toggle('hidden', !manualMode);
  $('manualToggle').textContent = manualMode ? 'Search instead' : 'Use episode ID';
  if (manualMode) $('manualEpisodeInput').focus();
};

$('searchForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('searchInput').value.trim();
  if (!q) return;
  $('searchInput').blur();
  skeletons($('resultsList'));
  $('resultsEmpty').classList.add('hidden');
  try {
    renderResults((await api(`/api/search?q=${encodeURIComponent(q)}`)).items, true);
  } catch (err) {
    $('resultsEmpty').textContent = err.message;
  }
};

/* ---------------- run config ---------------- */
function updateSplitPreview() {
  const v = Math.max(1, Math.floor(Number($('viewsInput').value) || 0));
  const p = Math.max(1, Math.min(v, Math.floor(Number($('procsInput').value) || 1)));
  const os = Math.max(1, Math.min(hostCores, p));
  const per = Math.ceil(v / p);
  $('splitBadge').textContent = `${p} lanes · ${os} procs · ~${per}/lane`;
  $$('.preset').forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === v && Number(b.dataset.p) === Number($('procsInput').value)));
}
$('viewsInput').oninput = updateSplitPreview;
$('procsInput').oninput = updateSplitPreview;
$$('.preset').forEach((btn) => {
  btn.onclick = () => { $('viewsInput').value = btn.dataset.v; $('procsInput').value = btn.dataset.p; updateSplitPreview(); };
});

$('startBtn').onclick = async () => {
  showMsg($('runError'), '');
  const ep = manualMode ? $('manualEpisodeInput').value.trim() : (selectedNovel?.firstEpisodeId || $('manualEpisodeInput').value.trim());
  const totalViews = Math.floor(Number($('viewsInput').value));
  const processes = Math.floor(Number($('procsInput').value));
  if (!ep) return showMsg($('runError'), 'Select a book or enter an episode ID.');
  if (!(totalViews >= 1)) return showMsg($('runError'), 'Enter at least 1 view.');
  if (!(processes >= 1)) return showMsg($('runError'), 'Concurrency must be at least 1.');
  const btn = $('startBtn');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    await post('/api/start', { episodeId: ep, totalViews, processes, retries: settings.retries, novel: selectedNovel });
  } catch (err) {
    showMsg($('runError'), err.message);
  } finally {
    btn.textContent = 'Start';
    btn.disabled = false;
  }
};
$('stopBtn').onclick = () => post('/api/stop');

/* ---------------- live state ---------------- */
function renderWorkers(s) {
  const wrap = $('workersWrap');
  const grid = $('workersGrid');
  if (!s.workers || !s.workers.length) { wrap.classList.add('hidden'); grid.innerHTML = ''; return; }
  wrap.classList.remove('hidden');
  $('workersTitle').textContent = `${s.osProcesses} processes · ${s.processes} lanes`;
  if (grid.children.length !== s.workers.length) {
    grid.innerHTML = '';
    for (let i = 0; i < s.workers.length; i++) {
      const chip = document.createElement('div');
      chip.className = 'worker-chip';
      chip.innerHTML = '<div class="worker-row"><span class="w-id"></span><span class="w-count"></span></div><div class="worker-bar"><div class="worker-fill"></div></div>';
      grid.appendChild(chip);
    }
  }
  s.workers.forEach((w, i) => {
    const chip = grid.children[i];
    chip.querySelector('.w-id').textContent = `P${w.id}`;
    chip.querySelector('.w-count').textContent = `${w.done}/${w.target}`;
    chip.querySelector('.worker-fill').style.width = `${w.target ? Math.round((w.done / w.target) * 100) : 0}%`;
  });
}

const CIRC = 2 * Math.PI * 52;
function renderState(s) {
  if (s.cores && s.cores !== hostCores) { hostCores = s.cores; updateSplitPreview(); }
  const pct = s.total ? Math.min(100, Math.floor((s.done / s.total) * 100)) : 0;
  $('progressPct').textContent = `${pct}%`;
  $('progressText').textContent = `${fmt(s.done)} / ${fmt(s.total)}`;
  $('ringFill').style.strokeDashoffset = String(CIRC * (1 - pct / 100));
  setNum($('mOk'), s.ok);
  setNum($('mFail'), s.fail);
  $('mRate').textContent = `${s.rate}/s`;
  $('mTime').textContent = `${(s.elapsedMs / 1000).toFixed(1)}s`;

  const badge = $('statusBadge');
  badge.textContent = s.running ? 'Running' : (s.done ? 'Done' : 'Idle');
  badge.classList.toggle('live', s.running);

  $('startBtn').classList.toggle('hidden', s.running);
  $('stopBtn').classList.toggle('hidden', !s.running);

  if (s.blocked && !renderState.warned) { renderState.warned = true; toast('MangaToon restricted this account - run stopped.', 7000); }
  if (s.running && !s.blocked) renderState.warned = false;
  const rn = $('retryNote');
  rn.classList.toggle('hidden', !s.retried);
  if (s.retried) rn.textContent = `${fmt(s.retried)} views recovered after automatic retry`;

  const pn = $('proxyNote');
  pn.classList.toggle('hidden', !s.proxies);
  if (s.proxies) {
    const mode = s.proxyMode === 'rotate' ? 'Rotating' : 'Failover';
    const sw = s.proxySwitches ? ` · ${fmt(s.proxySwitches)} switch${s.proxySwitches === 1 ? '' : 'es'}` : '';
    $('proxyNoteText').textContent = `${mode} across ${s.proxies} prox${s.proxies === 1 ? 'y' : 'ies'}${sw}`;
  }

  renderWorkers(s);

  if (s.running) document.title = `${pct}% · Mobi Views`;
  if (wasRunning && !s.running) {
    document.title = 'Mobi Views';
    const msg = s.fail ? `Finished: ${fmt(s.ok)} delivered, ${fmt(s.fail)} failed` : `Finished: all ${fmt(s.ok)} views delivered`;
    toast(msg, 5000);
    if (settings.notify && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
      new Notification('Mobi Views', { body: msg, icon: '/assets/logo-192.png' });
    }
    if (selectedNovel?.id) refreshNovelDetail(selectedNovel.id);
    loadHistory();
  }
  wasRunning = s.running;
}

function connectEvents() {
  if (sse) sse.close();
  sse = new EventSource('/api/events');
  sse.onmessage = (ev) => { try { renderState(JSON.parse(ev.data)); } catch {} };
}

/* ---------------- init ---------------- */
async function init() {
  const session = await api('/api/session').catch(() => ({ loggedIn: false }));
  if (session.loggedIn) {
    $('authView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    const name = session.nickname || session.email || '';
    setAvatar($('navAvatar'), '', name);
    setSideUser(name, session.email, '');
    connectEvents();
    loadProfile();
    loadHistory();
    showTab((location.hash || '#dashboard').slice(1));
    requestAnimationFrame(refreshThumbs);
  } else {
    $('appView').classList.add('hidden');
    $('authView').classList.remove('hidden');
    requestAnimationFrame(() => moveThumb($('modeCreds').parentElement));
  }
}

applyTheme();
bindSettings();
updateSplitPreview();
init();
window.addEventListener('load', () => { refreshThumbs(); setTimeout(refreshThumbs, 200); });
window.addEventListener('hashchange', () => {
  if (!$('appView').classList.contains('hidden')) {
    const n = location.hash.slice(1);
    if (n !== currentTab) showTab(n);
  }
});

/* ================= accounts (bulk login) ================= */
let acctData = null;
let acctFilter = 'all';
let acctTimer = null;

const REASON_EMPTY = 'No failures.';

function renderReasons(box, reasons) {
  box.innerHTML = '';
  for (const r of reasons || []) {
    const el = document.createElement('span');
    el.className = 'reason';
    el.append(document.createTextNode(r.label + ' '));
    const b = document.createElement('b'); b.textContent = fmt(r.count);
    el.appendChild(b);
    box.appendChild(el);
  }
}

function acctInfo(a) {
  if (a.status === 'ok') return a.nickname ? a.nickname : (a.primary ? 'signed in here' : 'active');
  if (a.status === 'failed') return a.label || 'failed';
  if (a.status === 'working') return 'logging in…';
  return 'waiting';
}

function renderAccounts() {
  const d = acctData;
  if (!d) return;
  setNum($('acActive'), d.active);
  setNum($('acFailed'), d.failed);
  setNum($('acPending'), d.pending);
  setNum($('acTotal'), d.total);
  const sc = $('sideAcctCount'); sc.textContent = fmt(d.active); sc.classList.toggle('hidden', !d.active);
  $('likeWorkers').textContent = `${fmt(d.active)} worker${d.active === 1 ? '' : 's'}`;
  const job = d.job || {};
  const badge = $('acctBadge');
  badge.textContent = job.running ? 'Logging in' : d.total ? 'Done' : 'Idle';
  badge.classList.toggle('live', Boolean(job.running));
  $('acctProgressWrap').classList.toggle('hidden', !job.running);
  if (job.running) {
    const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
    $('acctBar').style.width = `${pct}%`;
    $('acctProgressText').textContent = `${fmt(job.done)} of ${fmt(job.total)} · ${fmt(job.ok)} in · ${fmt(job.fail)} failed · ${fmt(job.inflight)} working now`;
  }
  $('acctStop').classList.toggle('hidden', !job.running);
  $('acctRetry').disabled = Boolean(job.running) || !d.failed;
  $('acctRecheck').disabled = Boolean(job.running) || !d.total;
  renderReasons($('acctReasons'), d.reasons);
  if (!d.reasons.length) $('acctReasons').innerHTML = `<span class="foot" style="margin:0">${REASON_EMPTY}</span>`;

  const rows = (d.accounts || []).filter((a) => {
    if (acctFilter === 'ok') return a.status === 'ok';
    if (acctFilter === 'failed') return a.status === 'failed';
    return true;
  });
  const list = $('acctList');
  list.innerHTML = '';
  $('acctEmpty').classList.toggle('hidden', rows.length > 0);
  $('acctEmpty').textContent = d.accounts.length ? 'Nothing in this view.' : 'No accounts yet. Add some above.';
  for (const a of rows) {
    const row = document.createElement('div');
    row.className = `acct-row ${a.status}`;
    const dot = document.createElement('span'); dot.className = 'dot';
    const name = document.createElement('span'); name.className = 'name'; name.textContent = a.email + (a.primary ? '  ·  this device' : '');
    const info = document.createElement('span'); info.className = 'info'; info.textContent = acctInfo(a);
    if (a.detail && a.status === 'failed') info.title = a.detail;
    row.append(dot, name, info);
    list.appendChild(row);
  }
  updateLikeHint();
}

async function loadAccounts() {
  clearTimeout(acctTimer);
  try { acctData = await api('/api/accounts'); } catch { return; }
  renderAccounts();
  if (acctData.job && acctData.job.running) acctTimer = setTimeout(loadAccounts, 700);
}

async function importAccounts(text) {
  showMsg($('acctMsg'), '');
  const btn = $('acctImport');
  btn.disabled = true;
  try {
    const r = await post('/api/accounts/import', { text });
    const bits = [`${r.added} added`];
    if (r.updated) bits.push(`${r.updated} updated`);
    if (r.invalid && r.invalid.length) bits.push(`${r.invalid.length} bad line${r.invalid.length === 1 ? '' : 's'} skipped (${r.invalid.slice(0, 5).join(', ')}${r.invalid.length > 5 ? '…' : ''})`);
    const el = $('acctMsg'); el.className = 'note ok'; el.textContent = bits.join(' · ');
    $('acctText').value = '';
    acctData = r.accounts ? r : acctData;
    await loadAccounts();
  } catch (err) {
    const el = $('acctMsg'); el.className = 'note err'; el.textContent = err.message;
  } finally { btn.disabled = false; }
}

$('acctImport').onclick = () => {
  const t = $('acctText').value.trim();
  if (!t) { const el = $('acctMsg'); el.className = 'note err'; el.textContent = 'Paste some email:password lines first.'; return; }
  importAccounts(t);
};
$('acctFile').onchange = async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const text = await f.text();
  e.target.value = '';
  $('acctText').value = text;
  importAccounts(text);
};
$('acctRetry').onclick = async () => { await post('/api/accounts/login', { scope: 'failed' }); loadAccounts(); };
$('acctRecheck').onclick = async () => { await post('/api/accounts/login', { scope: 'all' }); loadAccounts(); };
$('acctStop').onclick = async () => { await post('/api/accounts/stop'); setTimeout(loadAccounts, 400); };
$('acctRemoveFailed').onclick = async () => {
  const r = await post('/api/accounts/remove', { scope: 'failed' });
  toast(`Removed ${r.removed} failed account${r.removed === 1 ? '' : 's'}`);
  loadAccounts();
};
$('acctRemoveAll').onclick = async () => {
  if (!confirm('Remove every account from this list? (The one you signed in with stays.)')) return;
  const r = await post('/api/accounts/remove', { scope: 'all' });
  toast(`Removed ${r.removed}`);
  loadAccounts();
};
$$('#acctFilter .seg').forEach((b) => (b.onclick = () => {
  acctFilter = b.dataset.af;
  $$('#acctFilter .seg').forEach((x) => x.classList.toggle('active', x === b));
  moveThumb($('acctFilter'));
  renderAccounts();
}));

/* ================= likes ================= */
let likeNovel = null;
let likeMode = 'all';
let likeResultsCache = [];
let likeTimer = null;

function updateLikeHint() {
  const n = acctData ? acctData.active : 0;
  const pages = likeNovel ? likeNovel.episodes : 0;
  let t;
  if (!n) t = 'No logged-in accounts yet. Add some in the Accounts tab.';
  else if (!likeNovel) t = `${fmt(n)} worker${n === 1 ? '' : 's'} ready. Pick a book.`;
  else if (likeMode === 'first') t = `${fmt(n)} like${n === 1 ? '' : 's'}: the first page of “${likeNovel.title}” from each account.`;
  else t = `Up to ${fmt(n * (pages || 1))} likes: ${pages ? fmt(pages) + ' pages' : 'every page'} × ${fmt(n)} account${n === 1 ? '' : 's'}.`;
  $('likeHint').textContent = t;
}

function renderLikeSelected() {
  const box = $('likeSelected');
  box.innerHTML = '';
  if (!likeNovel) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const cover = makeCover(likeNovel.cover);
  if (cover) box.appendChild(cover);
  const meta = document.createElement('div'); meta.className = 'sel-meta';
  const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = likeNovel.title;
  const sub = document.createElement('div'); sub.className = 'sel-sub';
  sub.textContent = `${likeNovel.author || 'Unknown'} · ${likeNovel.episodes} pages`;
  meta.append(t, sub);
  box.appendChild(meta);
}

function renderLikeResults(items, fresh) {
  likeResultsCache = items;
  const list = $('likeResults');
  list.classList.toggle('fresh', Boolean(fresh));
  const empty = $('likeResultsEmpty');
  list.innerHTML = '';
  empty.classList.toggle('hidden', items.length > 0);
  if (!items.length) { empty.textContent = 'No books found.'; return; }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'result-item' + (likeNovel?.id === item.id ? ' active' : '');
    row.style.setProperty('--i', String(list.children.length));
    const cover = makeCover(item.cover);
    if (cover) row.appendChild(cover);
    const meta = document.createElement('div'); meta.className = 'sel-meta';
    const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = item.title;
    const s = document.createElement('div'); s.className = 'sel-sub';
    s.textContent = `${item.author || 'Unknown'} · ${fmt(item.watch)} views · ${item.episodes} pages`;
    meta.append(t, s);
    row.appendChild(meta);
    row.onclick = () => {
      likeNovel = item;
      renderLikeSelected();
      renderLikeResults(likeResultsCache);
      updateLikeHint();
    };
    list.appendChild(row);
  }
}

$('likeSearchForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('likeSearchInput').value.trim();
  if (!q) return;
  $('likeSearchInput').blur();
  skeletons($('likeResults'));
  $('likeResultsEmpty').classList.add('hidden');
  try { renderLikeResults((await api(`/api/search?q=${encodeURIComponent(q)}`)).items, true); }
  catch (err) { $('likeResultsEmpty').textContent = err.message; }
};

$$('#likeModeSeg .seg').forEach((b) => (b.onclick = () => {
  likeMode = b.dataset.lmode;
  $$('#likeModeSeg .seg').forEach((x) => x.classList.toggle('active', x === b));
  moveThumb($('likeModeSeg'));
  updateLikeHint();
}));

function renderLikes(s) {
  const badge = $('likeBadge');
  const label = { idle: 'Idle', collecting: 'Reading pages', liking: 'Liking', done: 'Finished', stopped: 'Stopped', error: 'Error' }[s.phase] || 'Idle';
  badge.textContent = label;
  badge.classList.toggle('live', s.running);
  $('likeStart').classList.toggle('hidden', s.running);
  $('likeStop').classList.toggle('hidden', !s.running);
  setNum($('lkOk'), s.liked);
  setNum($('lkAlready'), s.already);
  setNum($('lkFail'), s.failed);
  setNum($('lkBusy'), s.accountsActive);
  const pct = s.actionsTotal ? Math.min(100, Math.round((s.actionsDone / s.actionsTotal) * 100)) : 0;
  const bar = $('likeBar');
  bar.style.width = `${pct}%`;
  bar.classList.toggle('done', s.phase === 'done');
  let text = 'Nothing running.';
  if (s.phase === 'collecting') text = 'Reading the book’s pages…';
  else if (s.phase === 'error') text = s.error || 'Failed';
  else if (s.phase !== 'idle') {
    text = `${s.novel ? s.novel.title + ' · ' : ''}${fmt(s.pages)} page${s.pages === 1 ? '' : 's'} · ${fmt(s.actionsDone)} / ${fmt(s.actionsTotal)} · ${fmt(s.accountsDone)} of ${fmt(s.accountsTotal)} accounts done`;
  }
  $('likeProgressText').textContent = text;
  renderReasons($('likeReasons'), s.reasons);
  const list = $('likeAccounts');
  list.innerHTML = '';
  // Show the accounts that are busy or have a problem first, so they are never buried.
  const order = { running: 0, failed: 1, done: 2, stopped: 3, queued: 4 };
  const rows = (s.accounts || []).slice().sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9)).slice(0, 80);
  for (const a of rows) {
    const row = document.createElement('div');
    row.className = `acct-row ${a.state}`;
    const dot = document.createElement('span'); dot.className = 'dot';
    const name = document.createElement('span'); name.className = 'name'; name.textContent = a.email;
    const info = document.createElement('span'); info.className = 'info';
    info.textContent = a.state === 'queued' ? 'waiting'
      : a.failed && !a.liked && !a.already ? (a.reason || 'failed')
      : `${a.liked} liked${a.already ? ` · ${a.already} already` : ''}${a.failed ? ` · ${a.failed} failed` : ''}`;
    row.append(dot, name, info);
    list.appendChild(row);
  }
}

async function pollLikes() {
  clearTimeout(likeTimer);
  let s;
  try { s = await api('/api/likes/status'); } catch { return; }
  renderLikes(s);
  if (s.running || currentTab === 'likes' && s.phase === 'collecting') likeTimer = setTimeout(pollLikes, 600);
}

$('likeStart').onclick = async () => {
  showMsg($('likeError'), '');
  if (!likeNovel) { showMsg($('likeError'), 'Pick a book first.'); return; }
  try {
    const s = await post('/api/likes/start', { novel: likeNovel, mode: likeMode });
    renderLikes(s);
    pollLikes();
  } catch (err) { showMsg($('likeError'), err.message); }
};
$('likeStop').onclick = async () => { await post('/api/likes/stop'); setTimeout(pollLikes, 300); };

/* ---------------- PWA ---------------- */
let installEvent = null;
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
window.addEventListener('appinstalled', () => { installEvent = null; $('installBtn').classList.add('hidden'); toast('Installed'); });
if (standalone) $('installBtn').classList.add('hidden');

$('installBtn').onclick = async () => {
  const info = $('installInfo');
  if (installEvent) {
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null;
    return;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  info.classList.remove('hidden');
  $('installInfoText').textContent = !window.isSecureContext
    ? 'Installing needs a secure (https) address. On localhost it works; over plain http on your Wi-Fi the browser hides the install option.'
    : ios ? 'On iPhone: tap Share, then "Add to Home Screen".'
    : 'Open your browser menu and choose "Install app" or "Add to Home screen".';
};
