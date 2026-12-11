/* ================= Follow page: main account, people search, follow / unfollow, comments ================= */
(function () {
  const img = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : '');
  const allWorkers = () => (typeof acctData !== 'undefined' && acctData && acctData.accounts ? acctData.accounts.filter((a) => a.status === 'ok' && !a.primary) : []);
  const total = () => (typeof acctData !== 'undefined' && acctData ? acctData.active : 0);
  const limit = () => 0;   // the worker (one or all) is chosen in Settings > Follow
  const followWho = () => { const w = (typeof settings !== 'undefined' && settings.followWorker) || ''; return w ? `The worker ${w}` : `${fmt(total())} workers`; };
  let scope = 'all';
  let results = [];
  let cur = null;            // the person whose profile is open
  let listKind = 'followers';
  let listItems = [];
  let listNext = 0;
  let cmBook = null;
  let replyTo = null;
  let timer = null;

  function row(u, onClick, tag) {
    const el = document.createElement('div');
    el.className = 'ppl-row';
    const av = document.createElement('span'); av.className = 'avatar'; setAvatar(av, img(u.image), u.name);
    const meta = document.createElement('div'); meta.className = 'ppl-meta'; meta.style.flex = '1';
    const b = document.createElement('b'); b.textContent = u.name || u.id;
    const s = document.createElement('small'); s.textContent = u.description || `ID ${u.id}`;
    meta.append(b, s);
    el.append(av, meta);
    if (u.id) {
      const mk = (kind, icon, label) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ibtn sm'; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = `<svg class="ic" aria-hidden="true"><use href="/assets/icons.svg#i-${icon}"/></svg>`; b.onclick = (e) => { e.stopPropagation(); run(kind, [u]); }; return b; };
      const side = document.createElement('div'); side.className = 'ppl-side';
      side.append(mk('follow', 'follow-line', 'Follow'), mk('unfollow', 'unfollow', 'Unfollow'));
      el.appendChild(side);
    }
    if (tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = tag; el.appendChild(t); }
    el.onclick = () => onClick(u);
    return el;
  }

  /* ---------- main account ---------- */
  async function loadMain() {
    let m;
    try { m = await api('/api/main'); } catch { return; }
    $('mnLogin').classList.toggle('hidden', m.has);
    $('mnBox').classList.toggle('hidden', !m.has);
    $('pmName').textContent = m.has ? (m.nickname || m.email || '-') : 'None';
    $('mnOut').classList.toggle('hidden', Boolean(m.session));
    if (!m.has) return;
    setAvatar($('mnAvatar'), img(m.image), m.nickname);
    $('mnName').textContent = m.nickname || m.email;
    $('mnMail').textContent = m.email;
    $('mnFollowers').textContent = (m.followersIsMin ? '≥ ' : '') + fmt(m.followers);
    $('mnFollowing').textContent = fmt(m.following);
    if (!$('mnNick').value) $('mnNick').value = m.nickname || '';
    loadMembersInfo();
  }
  async function loadMembersInfo() {
    let g; try { g = await api('/api/people/members'); } catch { return; }
    $('mnPeople').textContent = fmt(g.people);
    const t = g.error ? `Group members: ${g.error}` : g.building ? g.progress : '';
    $('mnGroups').textContent = t; $('mnGroups').classList.toggle('hidden', !t);
    if (g.building) setTimeout(loadMembersInfo, 1500);
  }
  $('mnSave').onclick = async () => {
    showMsg($('mnErr'), '');
    $('mnSave').disabled = true;
    try { await post('/api/main/login', { email: $('mnEmail').value, password: $('mnPass').value }); $('mnPass').value = ''; toast('Main account added'); await loadMain(); }
    catch (e) { showMsg($('mnErr'), e.message); }
    $('mnSave').disabled = false;
  };
  async function mainOut() { if (!confirm('Log out of the main account? (It stays on Mobi, and you can log in with any account.)')) return; await post('/api/main/logout'); loadMain(); }
  $('mnOut').onclick = mainOut;

  window.loadProfileMain = loadMain;
  $('mnSwitch').onclick = () => { $('mnLogin').classList.remove('hidden'); $('mnBox').classList.add('hidden'); $('mnSave').textContent = 'Use this account'; };
  $('mnRefresh').onclick = async () => { await post('/api/people/members/refresh'); loadMembersInfo(); };
  $('mnEditBtn').onclick = () => $('mnEdit').classList.toggle('hidden');
  $('mnEditSave').onclick = async () => {
    showMsg($('mnEditErr'), '');
    const f = $('mnPic').files[0];
    let image = '';
    if (f) image = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); });
    $('mnEditSave').disabled = true;
    try { await post('/api/main/profile', { nickname: $('mnNick').value, image }); toast('Saved on Mobi'); $('mnPic').value = ''; await loadMain(); }
    catch (e) { showMsg($('mnEditErr'), e.message); }
    $('mnEditSave').disabled = false;
  };

  /* ---------- pages: one at a time, the Android back button goes back ---------- */
  const PAGES = ['fwRoot', 'fwProfile', 'fwList', 'fwFav', 'fwComment'];
  let stack = ['fwRoot'];
  function show(name) {
    PAGES.forEach((id) => $(id).classList.toggle('hidden', id !== name));
    window.scrollTo({ top: 0 });
    if (name === 'fwRoot') { moveThumb($('pplScope')); }
  }
  function go(name) {
    stack.push(name);
    history.pushState({ fw: name }, '', location.href);
    show(name);
    if (name === 'fwFav') loadFavs();
    if (name === 'fwComment') loadPresets();
  }
  function back() { if (stack.length > 1) history.back(); }
  window.addEventListener('popstate', () => {
    if (stack.length > 1) { stack.pop(); show(stack[stack.length - 1]); }
  });
  $$('.fw-back').forEach((b) => (b.onclick = back));
  $('fwFavBtn').onclick = () => go('fwFav');
  $('fwCmBtn').onclick = () => go('fwComment');

  /* ---------- search ---------- */
  async function doSearch() {
    const q = $('pplQ').value.trim();
    const box = $('pplResults');
    if (!q) { box.innerHTML = ''; $('pplBar').classList.add('hidden'); return; }
    box.innerHTML = '<div class="empty">Searching…</div>';
    try {
      const r = await api(`/api/people/search?q=${encodeURIComponent(q)}&scope=${scope}`);
      results = r.items;
      box.innerHTML = '';
      if (!results.length) box.innerHTML = '<div class="empty">Nobody found.</div>';
      results.forEach((u) => box.appendChild(row(u, openProfile)));
      $('pplBar').classList.toggle('hidden', !results.length);
      const mem = r.members;
      const nt = mem && mem.error ? mem.error : mem && mem.building ? `Reading group members… ${mem.progress}` : '';
      $('pplNote').textContent = nt; $('pplNote').classList.toggle('hidden', !nt);
      if (mem && mem.building) setTimeout(doSearch, 2500);
    } catch (e) { box.innerHTML = ''; const d = document.createElement('div'); d.className = 'empty'; d.textContent = e.message; box.appendChild(d); $('pplBar').classList.add('hidden'); }
  }
  $('pplForm').onsubmit = (e) => { e.preventDefault(); doSearch(); };
  $$('#pplScope .seg').forEach((b) => (b.onclick = () => { scope = b.dataset.sc; $$('#pplScope .seg').forEach((x) => x.classList.toggle('active', x === b)); moveThumb($('pplScope')); if ($('pplQ').value.trim()) doSearch(); }));

  /* ---------- run a follow job ---------- */
  async function run(kind, targets, label) {
    if (!targets.length) return toast('Nobody to do this for.');
    if (!total()) return toast('No logged-in worker accounts.');
    const verb = { follow: 'follow', unfollow: 'unfollow', followunfollow: 'follow, then unfollow' }[kind];
    if (targets.length > 1 && !confirm(`${followWho()} will ${verb} ${fmt(targets.length)} people${label ? ` (${label})` : ''}. Start?`)) return;
    try { await post('/api/social/start', { kind, limit: limit(), targets: targets.map((u) => ({ id: u.id, name: u.name })) }); poll(); }
    catch (e) { toast(e.message); }
  }
  $('pplFollowAll').onclick = () => run('follow', results, 'search results');
  $('pplUnfollowAll').onclick = () => run('unfollow', results, 'search results');
  $('pplSwapAll').onclick = () => run('followunfollow', results, 'search results');

  /* ---------- picture viewer: full picture, can be saved ---------- */
  let bigUrl = '';
  function showBig() { if (!bigUrl) return; $('imgBig').src = bigUrl; $('imgView').classList.remove('hidden'); }
  $('pfAvatar').onclick = () => { bigUrl = img((cur && cur.image) || ''); showBig(); };
  $('imgClose').onclick = () => $('imgView').classList.add('hidden');
  $('imgView').onclick = (e) => { if (e.target === $('imgView')) $('imgView').classList.add('hidden'); };
  $('imgDl').onclick = async () => {
    try {
      const b = await (await fetch(bigUrl)).blob();
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${(cur && cur.name) || 'picture'}.jpg`; document.body.appendChild(a); a.click(); a.remove();
    } catch { window.open(bigUrl, '_blank'); }
  };

  /* ---------- favourites ---------- */
  let favs = [];
  const isFav = (id) => favs.some((f) => String(f.id) === String(id));
  function paintHeart() {
    const on = cur && isFav(cur.id);
    $('pfHeart').innerHTML = `<svg class="ic" aria-hidden="true"><use href="/assets/icons.svg#i-heart-${on ? 'filled' : 'line'}"/></svg>`;
    $('pfHeart').classList.toggle('on', Boolean(on));
  }
  async function loadFavs() {
    try { favs = (await api('/api/favorites')).items; } catch {}
    const box = $('favList'); box.innerHTML = '';
    favs.forEach((u) => box.appendChild(row(u, openProfile)));
    paintHeart();
  }
  $('pfHeart').onclick = async () => {
    if (!cur) return;
    try { const r = await post('/api/favorites', { id: cur.id, name: cur.name, image: cur.image || '' }); favs = r.items; paintHeart(); toast(r.on ? 'Added to favourites' : 'Removed from favourites'); }
    catch (e) { toast(e.message); }
  };

  /* ---------- profile (its own page) ---------- */
  async function openProfile(u) {
    cur = { id: u.id, name: u.name, image: u.image };
    $('pfName').textContent = u.name || u.id;
    $('pfIntro').textContent = '';
    $('pfTitle').textContent = u.name || 'Profile';
    setAvatar($('pfAvatar'), img(u.image), u.name);
    ['pfFollowers', 'pfFollowing'].forEach((id) => ($(id).textContent = '-'));
    listItems = []; listNext = 0; $('pfList').innerHTML = ''; $('pfFilter').value = '';
    go('fwProfile');
    if (!favs.length) { try { favs = (await api('/api/favorites')).items; } catch {} }
    paintHeart();
    if (typeof loadAccounts === 'function' && !total()) loadAccounts();
    try {
      const i = await api(`/api/people/user?id=${encodeURIComponent(u.id)}`);
      cur = { id: i.id, name: i.name, image: i.image };
      $('pfName').textContent = i.name; $('pfTitle').textContent = i.name;
      $('pfIntro').textContent = i.intro || '';
      setAvatar($('pfAvatar'), img(i.image), i.name);
      $('pfFollowers').textContent = fmt(i.followers); $('pfFollowing').textContent = fmt(i.following);
      paintHeart();
    } catch (e) { $('pfIntro').textContent = e.message; }
  }
  async function loadList(reset) {
    if (!cur) return;
    if (reset) { listItems = []; listNext = 0; }
    try {
      const r = await api(`/api/people/list?id=${encodeURIComponent(cur.id)}&kind=${listKind}&page=${reset ? 0 : listNext}`);
      listItems = listItems.concat(r.items);
      listNext = r.next;
      $('pfMore').classList.toggle('hidden', !r.next);
      renderList();
    } catch (e) { $('pfList').innerHTML = ''; const d = document.createElement('div'); d.className = 'empty'; d.textContent = e.message; $('pfList').appendChild(d); }
  }
  function shown() {
    const w = $('pfFilter').value.trim();
    if (!w) return listItems;
    const norm = (s) => String(s || '').normalize('NFKC').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const words = norm(w).split(/\s+/);
    return listItems.filter((u) => words.every((x) => norm(u.name).includes(x)));
  }
  function renderList() {
    const box = $('pfList'); box.innerHTML = '';
    const items = shown();
    if (!items.length) box.innerHTML = `<div class="empty">${listItems.length ? 'No match.' : 'Nobody here.'}</div>`;
    items.forEach((u) => box.appendChild(row(u, openProfile)));
  }
  function openList(kind) {
    if (!cur) return;
    listKind = kind; $('lsTitle').textContent = kind === 'followers' ? 'Followers' : 'Following';
    $('pfFilter').value = ''; $('pfList').innerHTML = '<div class="empty">Loading…</div>';
    go('fwList'); loadList(true);
  }
  $('pfOpenFollowers').onclick = () => openList('followers');
  $('pfOpenFollowing').onclick = () => openList('follows');
  $('pfFilter').oninput = renderList;
  $('pfMore').onclick = () => loadList(false);
  $('pfFollow').onclick = () => cur && run('follow', [cur]);
  $('pfUnfollow').onclick = () => cur && run('unfollow', [cur]);
  $('pfSwap').onclick = () => cur && run('followunfollow', [cur]);
  $('pfListFollow').onclick = () => run('follow', shown(), 'this list');
  $('pfListUnfollow').onclick = () => run('unfollow', shown(), 'this list');
  $('pfListSwap').onclick = () => run('followunfollow', shown(), 'this list');

  /* ---------- comments (its own page) ---------- */
  async function loadPresets() { try { const r = await api('/api/presets'); if (!$('cmPresets').value) $('cmPresets').value = r.items.join('\n'); } catch {} }
  $('cmSearchForm').onsubmit = async (e) => {
    e.preventDefault();
    const q = $('cmSearchInput').value.trim(); if (!q) return;
    const box = $('cmResults'); box.innerHTML = '<div class="empty">Searching…</div>';
    try {
      const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
      box.innerHTML = '';
      r.items.slice(0, 12).forEach((n) => {
        const el = document.createElement('div'); el.className = 'result-item';
        const c = makeCover(n.cover); if (c) el.appendChild(c);
        const meta = document.createElement('div'); meta.className = 'sel-meta';
        const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = n.title;
        const s = document.createElement('div'); s.className = 'sel-sub'; s.textContent = `${n.author || 'Unknown'} · ${n.episodes} pages`;
        meta.append(t, s); el.appendChild(meta);
        el.onclick = () => pickBook(n);
        box.appendChild(el);
      });
    } catch (err) { box.innerHTML = ''; const d = document.createElement('div'); d.className = 'empty'; d.textContent = err.message; box.appendChild(d); }
  };
  async function pickBook(n) {
    cmBook = n; replyTo = null; $('cmResults').innerHTML = '';
    const box = $('cmSelected'); box.classList.remove('hidden'); box.innerHTML = '';
    const c = makeCover(n.cover); if (c) box.appendChild(c);
    const meta = document.createElement('div'); meta.className = 'sel-meta';
    const t = document.createElement('div'); t.className = 'sel-title'; t.textContent = n.title; meta.appendChild(t); box.appendChild(meta);
    $('cmClearReply').classList.add('hidden'); $('cmSend').textContent = 'Comment';
    const list = $('cmList'); list.innerHTML = '<div class="empty">Loading…</div>';
    try {
      const r = await api(`/api/people/comments?contentId=${encodeURIComponent(n.id)}&episodeId=${encodeURIComponent(n.firstEpisodeId)}`);
      list.innerHTML = '';
      if (!r.items.length) list.innerHTML = '<div class="empty">No comments yet.</div>';
      r.items.forEach((cm) => {
        const el = document.createElement('div'); el.className = 'cm-row';
        const txt = document.createElement('div'); const p = document.createElement('p'); p.textContent = cm.content; const sm = document.createElement('small'); sm.textContent = `${cm.user} · ${fmt(cm.likes)} · ${fmt(cm.replies)}`; txt.append(p, sm);
        const b = document.createElement('button'); b.className = 'btn sm'; b.type = 'button'; b.textContent = 'Reply';
        b.onclick = () => { replyTo = cm; $('cmClearReply').classList.remove('hidden'); $('cmSend').textContent = 'Reply'; toast(`Replying to ${cm.user}`); };
        el.append(txt, b); list.appendChild(el);
      });
    } catch (e) { list.innerHTML = ''; }
  }
  $('cmClearReply').onclick = () => { replyTo = null; $('cmClearReply').classList.add('hidden'); $('cmSend').textContent = 'Comment'; };
  $('cmSend').onclick = async () => {
    showMsg($('cmErr'), '');
    if (!cmBook) return showMsg($('cmErr'), 'Pick a book first.');
    const texts = $('cmPresets').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!texts.length) return showMsg($('cmErr'), 'Write at least one comment.');
    if (!confirm(`${followWho()} will ${replyTo ? 'reply' : 'comment'} on “${cmBook.title}”. Start?`)) return;
    try {
      await post('/api/presets', { items: texts, replace: true });
      await post('/api/social/start', { kind: 'comment', limit: limit(), contentId: cmBook.id, episodeId: cmBook.firstEpisodeId, commentId: replyTo ? replyTo.id : '', texts, title: cmBook.title });
      poll();
    } catch (e) { showMsg($('cmErr'), e.message); }
  };

  /* ---------- live bar (shown on every Follow page while something runs) ---------- */
  function render(s) {
    const pct = s.actionsTotal ? Math.round((s.actionsDone / s.actionsTotal) * 100) : 0;
    $('fwLive').classList.toggle('hidden', !(s.running || s.kind));
    $('scBar').style.width = `${pct}%`;
    const what = { follow: 'Following', unfollow: 'Unfollowing', followunfollow: 'Follow, unfollow', comment: 'Commenting' }[s.kind] || '';
    $('scText').textContent = s.kind ? `${what}${s.label ? ` · ${s.label}` : ''} · ${fmt(s.actionsDone)}/${fmt(s.actionsTotal)}` : '';
    $('scOk').textContent = fmt(s.ok); $('scAlready').textContent = fmt(s.already); $('scFail').textContent = fmt(s.failed);
    $('scStop').classList.toggle('hidden', !s.running);
    const r = $('scReasons'); r.innerHTML = '';
    (s.reasons || []).slice(0, 3).forEach((x) => { const d = document.createElement('div'); d.className = 'reason'; d.textContent = `${x.count} × ${x.label}`; r.appendChild(d); });
  }
  async function poll() {
    clearTimeout(timer);
    let s; try { s = await api('/api/social/status'); } catch { return; }
    render(s);
    if (s.running) timer = setTimeout(poll, document.hidden ? 4000 : 700);
  }
  $('scStop').onclick = async () => { await post('/api/social/stop'); poll(); };

  window.openFollowList = async function (id, name, kind) { await openProfile({ id: String(id), name: name || '', image: '' }); openList(kind); };
  window.loadFollow = function () {
    stack = ['fwRoot']; show('fwRoot');
    poll();
    if (typeof loadAccounts === 'function') loadAccounts();
  };
})();
