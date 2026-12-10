/* ================= Follow page: main account, people search, follow / unfollow, comments ================= */
(function () {
  const img = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : '');
  const allWorkers = () => (typeof acctData !== 'undefined' && acctData && acctData.accounts ? acctData.accounts.filter((a) => a.status === 'ok' && !a.primary) : []);
  const total = () => (typeof acctData !== 'undefined' && acctData ? acctData.active : 0);
  const limit = () => { const n = parseInt($('whoCount').value, 10); return n > 0 ? Math.min(n, total()) : 0; };   // 0 = all
  const workers = () => limit() || total();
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
    $('mnBadge').textContent = m.has ? 'Ready' : 'Not added';
    if (!m.has) return;
    setAvatar($('mnAvatar'), img(m.image), m.nickname);
    $('mnName').textContent = m.nickname || m.email;
    $('mnMail').textContent = m.email;
    $('mnPoints').textContent = fmt(m.points);
    $('mnFollowers').textContent = (m.followersIsMin ? '≥ ' : '') + fmt(m.followers);
    $('mnFollowing').textContent = fmt(m.following);
    if (!$('mnNick').value) $('mnNick').value = m.nickname || '';
    loadMembersInfo();
  }
  async function loadMembersInfo() {
    let g; try { g = await api('/api/people/members'); } catch { return; }
    $('mnPeople').textContent = fmt(g.people);
    $('mnGroups').textContent = g.error ? `Group members: ${g.error}` : g.building ? g.progress : g.at ? `${fmt(g.people)} people in ${fmt(g.groups)} groups, read ${new Date(g.at).toLocaleTimeString()}.` : 'Group members are read the first time you search.';
    if (g.building) setTimeout(loadMembersInfo, 1500);
  }
  $('mnSave').onclick = async () => {
    showMsg($('mnErr'), '');
    $('mnSave').disabled = true;
    try { await post('/api/main/login', { email: $('mnEmail').value, password: $('mnPass').value }); $('mnPass').value = ''; toast('Main account added'); await loadMain(); }
    catch (e) { showMsg($('mnErr'), e.message); }
    $('mnSave').disabled = false;
  };
  async function mainOut() { if (!confirm('Log out of the main account? (It stays on Mobi, and you can log in with any account.)')) return; await post('/api/main/logout'); loadMain(); loadProfileMain(); }
  $('mnOut').onclick = mainOut;
  $('mnOut').textContent = 'Log out';

  // ----- the same controls on the Profile page -----
  async function loadProfileMain() {
    let m; try { m = await api('/api/main'); } catch { return; }
    $('pmState').textContent = m.has ? '' : '· not added';
    $('pmName').textContent = m.has ? (m.nickname || '-') : 'None';
    $('pmMail').textContent = m.has ? m.email : '-';
    $('pmOut').classList.toggle('hidden', !m.has);
    $('pmEdit').classList.toggle('hidden', !m.has);
    $('pmSwitch').querySelector('span').textContent = m.has ? 'Log in with a different main account' : 'Log in a main account';
  }
  $('pmSwitch').onclick = () => { $('pmForm').classList.toggle('hidden'); $('pmEmail').focus(); };
  $('pmCancel').onclick = () => { $('pmForm').classList.add('hidden'); showMsg($('pmErr'), ''); };
  $('pmSave').onclick = async () => {
    showMsg($('pmErr'), ''); $('pmSave').disabled = true;
    try { await post('/api/main/login', { email: $('pmEmail').value, password: $('pmPass').value }); $('pmPass').value = ''; $('pmForm').classList.add('hidden'); toast('Main account changed'); loadProfileMain(); loadMain(); }
    catch (e) { showMsg($('pmErr'), e.message); }
    $('pmSave').disabled = false;
  };
  $('pmOut').onclick = mainOut;
  $('pmEdit').onclick = () => { showTab('follow'); setTimeout(() => $('mnEdit').classList.remove('hidden'), 50); };
  window.loadProfileMain = loadProfileMain;
  // Switching from the Follow page: show the login form again
  $('mnEditBtn').insertAdjacentHTML('afterend', '<button id="mnSwitch" class="btn sm" type="button">Switch account</button>');
  $('mnSwitch').onclick = () => { $('mnLogin').classList.remove('hidden'); $('mnBox').classList.add('hidden'); $('mnSave').textContent = 'Use this main account'; };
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

  /* ---------- how many workers ---------- */
  function whoUpdate() {
    const n = workers();
    $('whoChip').textContent = limit() ? `${fmt(n)} of ${fmt(total())}` : 'All workers';
    $('whoHint').textContent = limit() ? `${fmt(n)} of your ${fmt(total())} logged-in workers will act.` : `All ${fmt(total())} logged-in workers will act.`;
    $('pfWorkers').textContent = `${fmt(n)} worker${n === 1 ? '' : 's'}`;
    updateCmHint();
  }
  $('whoCount').oninput = whoUpdate;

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
      results.forEach((u) => box.appendChild(row(u, openProfile, u.src === 'group' ? 'group' : 'author')));
      $('pplBar').classList.toggle('hidden', !results.length);
      const mem = r.members;
      $('pplNote').textContent = mem && mem.building ? `Reading group members… ${mem.progress}` : `${fmt(results.length)} found. Plain text finds names written in fancy fonts too.`;
      if (mem && mem.building) setTimeout(doSearch, 2500);
    } catch (e) { box.innerHTML = ''; const d = document.createElement('div'); d.className = 'empty'; d.textContent = e.message; box.appendChild(d); }
  }
  $('pplForm').onsubmit = (e) => { e.preventDefault(); doSearch(); };
  $$('#pplScope .seg').forEach((b) => (b.onclick = () => { scope = b.dataset.sc; $$('#pplScope .seg').forEach((x) => x.classList.toggle('active', x === b)); moveThumb($('pplScope')); if ($('pplQ').value.trim()) doSearch(); }));

  /* ---------- run a follow job ---------- */
  async function run(kind, targets, label) {
    if (!targets.length) return toast('Nobody to do this for.');
    if (!workers()) return toast('No logged-in worker accounts.');
    const verb = { follow: 'follow', unfollow: 'unfollow', followunfollow: 'follow, then unfollow' }[kind];
    if (targets.length > 1 && !confirm(`${fmt(workers())} workers will ${verb} ${fmt(targets.length)} people${label ? ` (${label})` : ''}. Start?`)) return;
    try { await post('/api/social/start', { kind, limit: limit(), targets: targets.map((u) => ({ id: u.id, name: u.name })) }); poll(); }
    catch (e) { toast(e.message); }
  }
  $('pplFollowAll').onclick = () => run('follow', results, 'search results');
  $('pplUnfollowAll').onclick = () => run('unfollow', results, 'search results');
  $('pplSwapAll').onclick = () => run('followunfollow', results, 'search results');

  /* ---------- profile ---------- */
  async function openProfile(u) {
    $('pfCard').classList.remove('hidden');
    $('pfName').textContent = u.name || u.id;
    $('pfIntro').textContent = 'Loading…';
    setAvatar($('pfAvatar'), img(u.image), u.name);
    cur = { id: u.id, name: u.name };
    whoUpdate();
    $('pfCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const i = await api(`/api/people/user?id=${encodeURIComponent(u.id)}`);
      cur = { id: i.id, name: i.name };
      $('pfName').textContent = i.name;
      $('pfIntro').textContent = i.intro || `ID ${i.id}`;
      setAvatar($('pfAvatar'), img(i.image), i.name);
      $('pfPoints').textContent = fmt(i.points);
      $('pfFollowers').textContent = fmt(i.followers);
      $('pfFollowing').textContent = fmt(i.following);
    } catch (e) { $('pfIntro').textContent = e.message; }
    listItems = []; listNext = 0; $('pfList').innerHTML = '';
    loadList(true);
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
    // the same plain-text matching as the main search, done here on the loaded list
    const norm = (s) => String(s || '').normalize('NFKC').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const words = norm(w).split(/\s+/);
    return listItems.filter((u) => words.every((x) => norm(u.name).includes(x)));
  }
  function renderList() {
    const box = $('pfList'); box.innerHTML = '';
    const items = shown();
    if (!items.length) box.innerHTML = `<div class="empty">${listItems.length ? 'No match in the loaded list.' : 'Nobody here.'}</div>`;
    items.forEach((u) => box.appendChild(row(u, openProfile)));
  }
  $$('#pfKind .seg').forEach((b) => (b.onclick = () => { listKind = b.dataset.k; $$('#pfKind .seg').forEach((x) => x.classList.toggle('active', x === b)); moveThumb($('pfKind')); loadList(true); }));
  $('pfFilter').oninput = renderList;
  $('pfMore').onclick = () => loadList(false);
  $('pfFollow').onclick = () => cur && run('follow', [cur]);
  $('pfUnfollow').onclick = () => cur && run('unfollow', [cur]);
  $('pfSwap').onclick = () => cur && run('followunfollow', [cur]);
  $('pfListFollow').onclick = () => run('follow', shown(), `${listKind === 'followers' ? 'followers' : 'following'} of ${cur && cur.name}`);
  $('pfListUnfollow').onclick = () => run('unfollow', shown(), 'this list');
  $('pfListSwap').onclick = () => run('followunfollow', shown(), 'this list');

  /* ---------- comments ---------- */
  async function loadPresets() { try { const r = await api('/api/presets'); $('cmPresets').value = r.items.join('\n'); } catch {} updateCmHint(); }
  function updateCmHint() {
    const lines = $('cmPresets').value.split('\n').map((x) => x.trim()).filter(Boolean).length;
    $('cmHint').textContent = !cmBook ? 'Pick a book first.' : `${fmt(workers())} workers will ${replyTo ? 'reply' : 'comment'} on “${cmBook.title}”, using ${fmt(lines)} preset${lines === 1 ? '' : 's'} in turn.`;
  }
  $('cmPresets').oninput = updateCmHint;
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
    $('cmClearReply').classList.add('hidden');
    updateCmHint();
    const list = $('cmList'); list.innerHTML = '<div class="empty">Loading comments…</div>';
    try {
      const r = await api(`/api/people/comments?contentId=${encodeURIComponent(n.id)}&episodeId=${encodeURIComponent(n.firstEpisodeId)}`);
      list.innerHTML = '';
      if (!r.items.length) list.innerHTML = '<div class="empty">No comments yet.</div>';
      r.items.forEach((cm) => {
        const el = document.createElement('div'); el.className = 'cm-row';
        const txt = document.createElement('div'); const p = document.createElement('p'); p.textContent = cm.content; const sm = document.createElement('small'); sm.textContent = `${cm.user} · ${fmt(cm.likes)} likes · ${fmt(cm.replies)} replies`; txt.append(p, sm);
        const b = document.createElement('button'); b.className = 'btn sm'; b.type = 'button'; b.textContent = 'Reply';
        b.onclick = () => { replyTo = cm; $('cmClearReply').classList.remove('hidden'); $('cmSend').textContent = 'Reply with all workers'; updateCmHint(); toast(`Replying to ${cm.user}`); };
        el.append(txt, b); list.appendChild(el);
      });
    } catch (e) { list.innerHTML = ''; }
  }
  $('cmClearReply').onclick = () => { replyTo = null; $('cmClearReply').classList.add('hidden'); $('cmSend').textContent = 'Comment with all workers'; updateCmHint(); };
  $('cmSend').onclick = async () => {
    showMsg($('cmErr'), '');
    if (!cmBook) return showMsg($('cmErr'), 'Pick a book first.');
    const texts = $('cmPresets').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!texts.length) return showMsg($('cmErr'), 'Write at least one preset comment.');
    if (!confirm(`${fmt(workers())} workers will ${replyTo ? 'reply' : 'comment'} on “${cmBook.title}”. Start?`)) return;
    try {
      await post('/api/presets', { items: texts, replace: true });
      await post('/api/social/start', { kind: 'comment', limit: limit(), contentId: cmBook.id, episodeId: cmBook.firstEpisodeId, commentId: replyTo ? replyTo.id : '', texts, title: cmBook.title });
      poll();
    } catch (e) { showMsg($('cmErr'), e.message); }
  };

  /* ---------- live status ---------- */
  function render(s) {
    const pct = s.actionsTotal ? Math.round((s.actionsDone / s.actionsTotal) * 100) : 0;
    $('scBar').style.width = `${pct}%`;
    $('scBadge').textContent = s.running ? 'Running' : { done: 'Done', stopped: 'Stopped', error: 'Error' }[s.phase] || 'Idle';
    const what = { follow: 'Following', unfollow: 'Unfollowing', followunfollow: 'Follow then unfollow', comment: 'Commenting' }[s.kind] || '';
    $('scText').textContent = s.kind ? `${what}${s.label ? `: ${s.label}` : ''} · ${fmt(s.actionsDone)} of ${fmt(s.actionsTotal)} · ${fmt(s.accountsDone)}/${fmt(s.accountsTotal)} workers` : 'Nothing running.';
    $('scOk').textContent = fmt(s.ok); $('scAlready').textContent = fmt(s.already); $('scFail').textContent = fmt(s.failed);
    $('scStop').classList.toggle('hidden', !s.running);
    const r = $('scReasons'); r.innerHTML = '';
    (s.reasons || []).slice(0, 5).forEach((x) => { const d = document.createElement('div'); d.className = 'reason'; d.textContent = `${x.count} × ${x.label}`; r.appendChild(d); });
  }
  async function poll() {
    clearTimeout(timer);
    let s; try { s = await api('/api/social/status'); } catch { return; }
    render(s);
    if (s.running) timer = setTimeout(poll, document.hidden ? 4000 : 700);
  }
  $('scStop').onclick = async () => { await post('/api/social/stop'); poll(); };

  window.loadFollow = function () { loadMain(); loadPresets(); poll(); $('pfWorkers').textContent = `${fmt(workers())} workers`; if (typeof loadAccounts === 'function') loadAccounts().then(whoUpdate); };
})();
