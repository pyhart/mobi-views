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

/* ---------------- tabs ---------------- */
function showTab(name) {
  if (!['dashboard', 'history', 'settings', 'profile'].includes(name)) name = 'dashboard';
  currentTab = name;
  $$('.pane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
  $$('.tab, .bar-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  window.scrollTo({ top: 0 });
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
function renderResults(items) {
  lastResults = items;
  const list = $('resultsList');
  const empty = $('resultsEmpty');
  list.innerHTML = '';
  empty.classList.toggle('hidden', items.length > 0);
  if (!items.length) { empty.textContent = 'No books found.'; return; }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'result-item' + (selectedNovel?.id === item.id ? ' active' : '');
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
  $('resultsList').innerHTML = '';
  $('resultsEmpty').textContent = 'Searching…';
  $('resultsEmpty').classList.remove('hidden');
  try {
    renderResults((await api(`/api/search?q=${encodeURIComponent(q)}`)).items);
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
  $('mOk').textContent = fmt(s.ok);
  $('mFail').textContent = fmt(s.fail);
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
