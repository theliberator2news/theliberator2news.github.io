(() => {
  'use strict';

  // ---------- state ----------
  const LS = { saved: 'lvf.saved.v1', muted: 'lvf.muted.v1', prefs: 'lvf.prefs.v1' };
  const PLATFORMS = {
    youtube: { label: 'YouTube', color: 'var(--yt)' },
    reddit: { label: 'Reddit', color: 'var(--rd)' },
    brighteon: { label: 'Brighteon', color: 'var(--bt)' },
    x: { label: 'X', color: 'var(--x)' },
    rumble: { label: 'Rumble', color: 'var(--rb)' },
    streamable: { label: 'Streamable', color: 'var(--st)' },
    link: { label: 'Link', color: 'var(--muted)' },
  };
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Your browser blocked saving. Use Export to keep a copy.'); } },
  };
  const prefs = Object.assign({ sort: 'hot', off: [], hideShorts: false }, store.get(LS.prefs, {}));
  const S = {
    feed: null,
    items: [],
    view: 'all',
    q: '',
    saved: store.get(LS.saved, []),       // [{ item, note, savedAt }]
    muted: new Set(store.get(LS.muted, [])),
    list: [],
    shown: 0,
    playing: -1,
    pendingFeed: null,
  };

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  const ago = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!isFinite(s)) return '';
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2600);
  }
  const savePrefs = () => store.set(LS.prefs, prefs);
  const isSaved = (id) => S.saved.some((s) => s.item.id === id);

  // Same link rules as the updater.
  function parseVideoUrl(raw) {
    let u; try { u = new URL(String(raw).trim()); } catch { return null; }
    const host = u.hostname.replace(/^(www|m|mobile)\./, '');
    let m;
    if (host === 'youtu.be') return { kind: 'youtube', id: u.pathname.slice(1, 12) };
    if (host.endsWith('youtube.com')) {
      if (u.searchParams.get('v')) return { kind: 'youtube', id: u.searchParams.get('v').slice(0, 11) };
      if ((m = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/))) return { kind: 'youtube', id: m[1], short: u.pathname.startsWith('/shorts') };
    }
    if (['x.com', 'twitter.com', 'fxtwitter.com', 'vxtwitter.com'].includes(host) && (m = u.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/))) return { kind: 'x', user: m[1], id: m[2] };
    if (host === 'brighteon.com') {
      const id = u.searchParams.get('shortVideoId') || (u.pathname.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) || [])[0];
      if (id) return { kind: 'brighteon', id: id.toLowerCase() };
    }
    if (host === 'rumble.com' && u.pathname.length > 2) return { kind: 'rumble', url: u.origin + u.pathname };
    if (host === 'streamable.com' && (m = u.pathname.match(/^\/(?:e\/)?(\w+)/))) return { kind: 'streamable', id: m[1] };
    if ((host.endsWith('reddit.com') || host === 'redd.it') && (m = u.pathname.match(/comments\/(\w+)/) || (host === 'redd.it' && u.pathname.match(/^\/(\w+)/)))) return { kind: 'reddit', id: m[1] };
    return null;
  }

  // ---------- loading ----------
  async function fetchFeed() {
    const r = await fetch(`data/feed.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  function applyFeed(feed) {
    S.feed = feed;
    S.items = feed.items || [];
    const site = feed.site || {};
    if (site.name) { $('#siteName').textContent = site.name; document.title = `${site.name} · Video Wire`; }
    $('#tagline').textContent = site.tagline || '';
    $('#pasteShare').hidden = $('#shareHint').hidden = !canShare();
    renderStatus();
    renderPlatforms();
    render();
  }

  function renderStatus() {
    if (!S.feed) return;
    const age = (Date.now() - Date.parse(S.feed.generatedAt)) / 60000;
    const stale = age > 120;
    $('#status').innerHTML = `<span class="dot ${stale ? 'stale' : ''}"></span>${S.items.length} videos · updated ${esc(ago(S.feed.generatedAt))}`;
  }

  async function poll() {
    try {
      const f = await fetchFeed();
      if (S.feed && f.generatedAt !== S.feed.generatedAt) {
        const have = new Set(S.items.map((i) => i.id));
        const fresh = f.items.filter((i) => !have.has(i.id) && !S.muted.has(i.sourceKey)).length;
        S.pendingFeed = f;
        const b = $('#newBanner');
        if (fresh > 0) { b.textContent = `${fresh} new video${fresh > 1 ? 's' : ''} · show them`; b.hidden = false; }
        else { applyFeed(f); }
      }
    } catch { /* offline; try again later */ }
    renderStatus();
  }

  // ---------- filtering & sorting ----------
  function currentList() {
    const v = S.view;
    let list = v === 'saved'
      ? S.saved.slice().sort((a, b) => b.savedAt - a.savedAt).map((s) => ({ ...s.item, _note: s.note }))
      : S.items.filter((i) => !S.muted.has(i.sourceKey));
    if (v === 'politics' || v === 'health' || v === 'other') list = list.filter((i) => i.category === v);
    if (v === 'community') list = list.filter((i) => i.community);
    if (v !== 'saved') {
      list = list.filter((i) => !prefs.off.includes(i.platform));
      if (prefs.hideShorts) list = list.filter((i) => !i.short);
    }
    if (S.q) {
      const words = S.q.toLowerCase().split(/\s+/).filter(Boolean);
      list = list.filter((i) => { const hay = `${i.title} ${i.source} ${i.note || ''} ${i._note || ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
    }
    if (v !== 'saved') {
      const t = (i) => Date.parse(i.published || i.firstSeen) || 0;
      if (prefs.sort === 'new') list.sort((a, b) => t(b) - t(a));
      else if (prefs.sort === 'heat') list = list.filter((i) => i.heat > 0).sort((a, b) => b.heat - a.heat);
      else list.sort((a, b) => b.hot - a.hot || t(b) - t(a));
    }
    return list;
  }

  const STOP = new Set('the a an and or but of to in on for with at by from as is are was were be been it its this that these those he she they we you i his her their our your my not no yes will would can could should just about after before over under into out up down off than then so if how what why who when where which new full video videos watch live news show shows today tonight says said say get gets got make makes one two more most very all any some only also back still even now here there being have has had do does did episode ep part clip clips interview update breaking report reports latest dec december 2026 2027 vs us man woman people time day week year first last world america american amp'.split(' '));
  function trendingWords(list) {
    const since = Date.now() - 24 * 3600e3;
    const counts = new Map();
    for (const it of list) {
      if ((Date.parse(it.published || it.firstSeen) || 0) < since) continue;
      const seen = new Set();
      for (const raw of (it.title || '').split(/[^A-Za-z0-9'’-]+/)) {
        const w = raw.replace(/^['’-]+|['’-]+$/g, '').replace(/['’]s$/i, '');
        const key = w.toLowerCase();
        if (w.length < 4 || STOP.has(key) || /^\d+$/.test(w) || seen.has(key)) continue;
        if (!/[A-Z]/.test(w[0])) continue; // names and proper nouns carry the story
        seen.add(key);
        const c = counts.get(key) || { word: w, n: 0, src: new Set() };
        c.n++; c.src.add(it.sourceKey || it.source);
        counts.set(key, c);
      }
    }
    return [...counts.values()].filter((c) => c.src.size >= 2).sort((a, b) => b.src.size - a.src.size || b.n - a.n).slice(0, 14);
  }

  // ---------- rendering ----------
  function renderPlatforms() {
    const present = new Set(S.items.map((i) => i.platform));
    $('#platforms').innerHTML = [...present].filter((p) => PLATFORMS[p]).map((p) =>
      `<button class="chip ${prefs.off.includes(p) ? 'off' : 'on'}" data-p="${p}" style="--pc:${PLATFORMS[p].color}"><i style="background:${PLATFORMS[p].color}"></i>${PLATFORMS[p].label}</button>`).join('');
  }

  function statsLine(i) {
    const s = i.stats || {};
    const out = [];
    if (s.views) out.push(`${num.format(s.views)} views`);
    if (i.platform === 'reddit') {
      if (s.score != null) out.push(`▲ ${num.format(s.score)}`);
      if (s.comments != null) out.push(`${num.format(s.comments)} comments`);
      if (s.ratio != null) out.push(`${Math.round(s.ratio * 100)}% upvoted`);
    } else if (s.likes && !s.views) out.push(`${num.format(s.likes)} likes`);
    return out;
  }

  let heatCut = Infinity;
  function cardHTML(i, idx, featured) {
    const p = PLATFORMS[i.platform] || PLATFORMS.link;
    const flags = [];
    if (i.heat > 0 && i.heat >= heatCut) flags.push('<span class="flag heat">Heated</span>');
    if (i.pick) flags.push('<span class="flag pick">Bright pick</span>');
    if (i.community) flags.push('<span class="flag comm">Shared</span>');
    if (i.short) flags.push('<span class="flag">Short</span>');
    const thumb = i.thumb
      ? `<img loading="lazy" src="${esc(i.thumb)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'${esc(p.label)}'}))">`
      : `<div class="ph">${esc(p.label)}</div>`;
    const note = i._note || i.note;
    return `<article class="card${featured ? ' featured' : ''}" data-idx="${idx}" tabindex="0" style="--pc:${p.color}">
      <div class="thumb">${thumb}
        <div class="flags">${flags.join('')}</div>
        <span class="tag"><i></i>${esc(p.label)}</span>
        <button class="save ${isSaved(i.id) ? 'on' : ''}" data-save="${idx}" title="${isSaved(i.id) ? 'Remove from saved' : 'Save'}" aria-label="Save">
          <svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button>
      </div>
      <h3>${esc(i.title)}</h3>
      <div class="meta mono"><span class="src">${esc(i.source || '')}</span><span>${esc(ago(i.published || i.firstSeen))}</span>${statsLine(i).map((s) => `<span>${esc(s)}</span>`).join('')}</div>
      ${note ? `<p class="note">${esc(note)}</p>` : ''}
      ${S.view !== 'saved' && i.sourceKey && i.sourceKey !== 'community' ? `<div class="menu"><button class="hide" data-mute="${esc(i.sourceKey)}" title="Stop showing this source">hide source</button></div>` : ''}
    </article>`;
  }

  function render() {
    const view = S.view;
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    $$('#sort button').forEach((b) => b.classList.toggle('on', b.dataset.sort === prefs.sort));
    $('#hideShorts').checked = prefs.hideShorts;
    $('#savedCount').textContent = S.saved.length;
    $('#controls').hidden = view === 'saved' || view === 'sources';
    $('#savedTools').hidden = view !== 'saved';
    $('#sourcesView').hidden = view !== 'sources';
    $('#grid').hidden = view === 'sources';
    $('#empty').hidden = true;

    if (view === 'sources') { $('#trending').hidden = true; renderSources(); return; }

    S.list = currentList();
    const heats = S.items.map((i) => i.heat).filter((h) => h > 0).sort((a, b) => b - a);
    heatCut = heats.length ? heats[Math.floor(heats.length * 0.12)] : Infinity;

    // trending words from the section you're looking at (before search narrows it)
    const qSave = S.q; S.q = '';
    const base = view === 'saved' ? [] : currentList();
    S.q = qSave;
    const words = trendingWords(base);
    $('#trending').hidden = !words.length;
    $('#trendWords').innerHTML = words.map((w) => `<button class="trend" data-word="${esc(w.word)}">${esc(w.word)}<small>${w.src.size}</small></button>`).join('');

    $('#grid').innerHTML = '';
    S.shown = 0;
    if (!S.list.length) {
      const e = $('#empty');
      e.hidden = false;
      e.innerHTML = view === 'saved'
        ? '<b>Nothing saved yet</b>Tap the bookmark on any video, or paste a link with “+ Paste a link”.'
        : view === 'community'
          ? `<b>No shared videos yet</b>${canShare() ? 'Paste an X or YouTube link and choose “Save and share publicly”.' : 'Public sharing turns on once the site owner connects the sharing form (see the README).'}`
          : S.q ? `<b>No matches for “${esc(S.q)}”</b>Try a shorter search.` : '<b>No videos here right now</b>Check back after the next update.';
      return;
    }
    more();
  }

  function more() {
    const batch = S.list.slice(S.shown, S.shown + 48);
    const featureFirst = S.shown === 0 && S.view !== 'saved' && prefs.sort === 'hot' && !S.q;
    $('#grid').insertAdjacentHTML('beforeend', batch.map((i, k) => cardHTML(i, S.shown + k, featureFirst && k === 0)).join(''));
    S.shown += batch.length;
  }
  new IntersectionObserver((e) => { if (e[0].isIntersecting && S.list.length > S.shown && S.view !== 'sources') more(); }, { rootMargin: '800px' }).observe($('#more'));

  function renderSources() {
    const f = S.feed || {};
    const rows = (f.sources || []).map((s) => {
      const muted = S.muted.has(s.key);
      return `<tr>
        <td>${esc(PLATFORMS[s.platform]?.label || s.platform)}</td>
        <td><b>${esc(s.name)}</b></td>
        <td>${esc(s.category === 'auto' ? 'mixed' : s.category || '')}</td>
        <td>${s.ok ? `<span class="ok">● ${s.count} videos</span>` : `<span class="bad">● not working: ${esc(s.error || '')}</span>`}</td>
        <td><button class="btn ${muted ? 'primary' : ''}" data-togglemute="${esc(s.key)}">${muted ? 'Hidden · show' : 'Hide'}</button></td>
      </tr>`;
    }).join('');
    const log = (f.communityLog || []).slice(0, 25).map((c) => `<tr><td colspan="3" class="mono">${esc(c.url)}</td><td colspan="2">${esc(c.result)}</td></tr>`).join('');
    $('#sourcesView').innerHTML = `
      <p class="src-intro">Everything below is checked automatically every 30 minutes. “Hide” only affects your own browser. The site owner adds or removes sources by editing <span class="mono">sources.json</span>.</p>
      <table class="src-table"><thead><tr><th>Platform</th><th>Source</th><th>Section</th><th>Last check</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5">No sources yet.</td></tr>'}</tbody></table>
      ${log ? `<h3 style="margin-top:32px">Recently shared links</h3><table class="src-table"><tbody>${log}</tbody></table>` : ''}`;
  }

  // ---------- saving ----------
  function persistSaved() { store.set(LS.saved, S.saved); $('#savedCount').textContent = S.saved.length; }
  function toggleSave(item) {
    if (isSaved(item.id)) { S.saved = S.saved.filter((s) => s.item.id !== item.id); toast('Removed from saved'); }
    else { const { _note, ...clean } = item; S.saved.push({ item: clean, note: '', savedAt: Date.now() }); toast('Saved'); }
    persistSaved();
  }

  function exportSaved() {
    const data = { app: 'liberator-video-feed', version: 1, exportedAt: new Date().toISOString(), saved: S.saved };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `saved-videos-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importSaved(file) {
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.saved;
      if (!Array.isArray(list)) throw new Error();
      let added = 0;
      for (const s of list) {
        if (!s?.item?.id || !s.item.embed) continue;
        if (isSaved(s.item.id)) continue;
        S.saved.push({ item: s.item, note: String(s.note || ''), savedAt: +s.savedAt || Date.now() }); added++;
      }
      persistSaved(); render(); toast(`Imported ${added} video${added === 1 ? '' : 's'}`);
    } catch { toast('That file is not a saved-videos backup'); }
  }

  // ---------- player ----------
  let hlsLoading;
  const loadScript = (src) => new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  const loadHls = () => (hlsLoading ||= loadScript('https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.17/hls.min.js'));
  let twLoading;
  const loadTwitter = () => (twLoading ||= loadScript('https://platform.twitter.com/widgets.js').then(() => new Promise((r) => (window.twttr?.ready ? twttr.ready(r) : r()))));
  let hlsInstance;

  function stage(i) {
    const st = $('#pStage');
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    st.innerHTML = '';
    const e = i.embed || { type: 'link' };
    const frame = (src, tall) => { st.innerHTML = `<div class="frame${tall ? ' tall' : ''}"><iframe src="${esc(src)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`; };
    if (e.type === 'youtube') frame(`https://www.youtube-nocookie.com/embed/${encodeURIComponent(e.id)}?autoplay=1&rel=0&playsinline=1`, i.short);
    else if (e.type === 'brighteon') frame(`https://www.brighteon.com/embed/${encodeURIComponent(e.id)}`);
    else if (e.type === 'iframe' && /^https:\/\//.test(e.src)) frame(e.src);
    else if (e.type === 'x') {
      st.innerHTML = '<div class="xwrap"></div>';
      loadTwitter().then(() => window.twttr.widgets.createTweet(e.id, $('.xwrap', st), { theme: 'dark', dnt: true, conversation: 'none', align: 'center' }))
        .then((el) => { if (!el) linkOut(i, 'This post could not be shown here (it may be deleted or restricted).'); })
        .catch(() => linkOut(i, 'X’s player did not load (an ad blocker can cause this).'));
    } else if (e.type === 'reddit') {
      const tall = e.h && e.w && e.h > e.w;
      st.innerHTML = `<div class="frame${tall ? ' tall' : ''}"><video controls autoplay playsinline ${i.thumb ? `poster="${esc(i.thumb)}"` : ''}></video></div>`;
      const v = $('video', st);
      const fallback = () => { if (e.mp4) { v.src = e.mp4; v.play().catch(() => {}); } else linkOut(i, 'This Reddit video could not be played here.'); };
      if (e.hls && v.canPlayType('application/vnd.apple.mpegurl')) { v.src = e.hls; v.onerror = fallback; }
      else if (e.hls) loadHls().then(() => {
        if (!window.Hls?.isSupported()) return fallback();
        hlsInstance = new Hls(); hlsInstance.loadSource(e.hls); hlsInstance.attachMedia(v);
        hlsInstance.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { hlsInstance.destroy(); hlsInstance = null; fallback(); } });
      }).catch(fallback);
      else fallback();
    } else linkOut(i, 'This video plays on its own site.');
  }
  function linkOut(i, msg) {
    $('#pStage').innerHTML = `<div class="linkout"><p>${esc(msg)}</p><a class="btn primary" href="${esc(i.url)}" target="_blank" rel="noopener">Watch on ${esc((PLATFORMS[i.platform] || PLATFORMS.link).label)} ↗</a></div>`;
  }

  function openPlayer(idx) {
    const i = S.list[idx];
    if (!i) return;
    S.playing = idx;
    $('#player').hidden = false;
    document.body.style.overflow = 'hidden';
    stage(i);
    const p = PLATFORMS[i.platform] || PLATFORMS.link;
    $('#pMeta').textContent = [p.label, i.source, ago(i.published || i.firstSeen), ...statsLine(i)].filter(Boolean).join('  ·  ');
    $('#pTitle').textContent = i.title;
    $('#pOpen').href = i.url;
    $('#pPos').textContent = `${idx + 1} / ${S.list.length}`;
    $('#pPrev').disabled = idx === 0;
    $('#pNext').disabled = idx >= S.list.length - 1;
    $('#pNoteShared').hidden = !i.note;
    $('#pNoteShared').textContent = i.note ? `Shared with note: “${i.note}”` : '';
    $('#pShare').hidden = !canShare() || i.community;
    syncPlayerSave(i);
    history.replaceState(null, '', `#v=${encodeURIComponent(i.id)}`);
  }
  function syncPlayerSave(i) {
    const saved = S.saved.find((s) => s.item.id === i.id);
    $('#pSave').textContent = saved ? 'Saved ✓' : 'Save';
    $('#pSave').classList.toggle('primary', !saved);
    $('#pNoteWrap').hidden = !saved;
    $('#pNote').value = saved?.note || '';
  }
  function closePlayer() {
    $('#player').hidden = true;
    $('#pStage').innerHTML = '';
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    document.body.style.overflow = '';
    S.playing = -1;
    history.replaceState(null, '', location.pathname + location.search);
    if (S.view === 'saved') render();
    else $$('.save').forEach((b) => { const it = S.list[+b.dataset.save]; if (it) b.classList.toggle('on', isSaved(it.id)); });
  }

  // ---------- paste & share ----------
  const canShare = () => !!(S.feed?.community?.formUrl && S.feed?.community?.formLinkField);
  function shareUrl(url, category) {
    const c = S.feed.community;
    const u = new URL(c.formUrl.replace(/\/viewform.*$/, '/viewform'));
    u.searchParams.set('usp', 'pp_url');
    u.searchParams.set(c.formLinkField, url);
    if (c.formCategoryField && category) u.searchParams.set(c.formCategoryField, { politics: 'Politics', health: 'Health', other: 'Other' }[category] || 'Other');
    return u.toString();
  }

  async function itemFromLink(url, category, note) {
    const v = parseVideoUrl(url);
    if (!v) return null;
    const base = { category, note: '', published: new Date().toISOString(), stats: {}, personal: true, url };
    if (v.kind === 'youtube') {
      let title = 'YouTube video', source = 'YouTube';
      try { const o = await (await fetch(`https://noembed.com/embed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + v.id)}`)).json(); if (o.title) { title = o.title; source = o.author_name || source; } } catch {}
      return { ...base, id: 'yt:' + v.id, platform: 'youtube', title, source, embed: { type: 'youtube', id: v.id }, thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, short: !!v.short, url: `https://www.youtube.com/watch?v=${v.id}` };
    }
    if (v.kind === 'x') return { ...base, id: 'x:' + v.id, platform: 'x', title: note || `Video post by @${v.user}`, source: '@' + v.user, embed: { type: 'x', id: v.id }, thumb: null, url: `https://x.com/${v.user}/status/${v.id}` };
    if (v.kind === 'brighteon') return { ...base, id: 'bt:' + v.id, platform: 'brighteon', title: note || 'Brighteon video', source: 'Brighteon', embed: { type: 'brighteon', id: v.id }, thumb: null, url: `https://www.brighteon.com/${v.id}` };
    if (v.kind === 'streamable') return { ...base, id: 'st:' + v.id, platform: 'streamable', title: note || 'Streamable video', source: 'Streamable', embed: { type: 'iframe', src: `https://streamable.com/e/${v.id}` }, thumb: null };
    if (v.kind === 'rumble') {
      let title = note || 'Rumble video', embed = { type: 'link' }, thumb = null, source = 'Rumble';
      try {
        const o = await (await fetch(`https://noembed.com/embed?url=${encodeURIComponent(v.url)}`)).json();
        const src = (o.html || '').match(/src="([^"]+)"/)?.[1];
        if (src) embed = { type: 'iframe', src };
        if (o.title) title = o.title; if (o.thumbnail_url) thumb = o.thumbnail_url; if (o.author_name) source = o.author_name;
      } catch {}
      return { ...base, id: 'rb:' + v.url, platform: 'rumble', title, source, embed, thumb, url: v.url };
    }
    if (v.kind === 'reddit') return { ...base, id: 'rd:' + v.id, platform: 'reddit', title: note || 'Reddit video', source: 'Reddit', embed: { type: 'link' }, thumb: null };
    return null;
  }

  function describeLink() {
    const v = parseVideoUrl($('#pasteUrl').value);
    const el = $('#pasteKind');
    if (!$('#pasteUrl').value.trim()) { el.textContent = ''; el.className = 'kind mono'; return; }
    el.className = 'kind mono ' + (v ? 'good' : 'bad');
    el.textContent = v ? `✓ ${(PLATFORMS[v.kind] || PLATFORMS.link).label} link recognised` : 'Not a supported video link yet';
  }

  async function submitPaste(share) {
    const url = $('#pasteUrl').value.trim();
    const cat = $('#pasteCat').value;
    const note = $('#pasteNote').value.trim();
    const item = await itemFromLink(url, cat, note);
    if (!item) { describeLink(); toast('That link isn’t supported'); return; }
    if (!isSaved(item.id)) S.saved.push({ item, note, savedAt: Date.now() });
    persistSaved();
    if (share && canShare()) window.open(shareUrl(item.url, cat), '_blank', 'noopener');
    $('#paste').hidden = true;
    $('#pasteForm').reset(); describeLink();
    S.view = 'saved'; render();
    toast(share ? 'Saved. Finish sharing in the form that just opened.' : 'Saved to your list');
  }

  // ---------- events ----------
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]'); if (!b) return;
    S.view = b.dataset.view; render(); window.scrollTo({ top: 0 });
  });
  $('#sort').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]'); if (!b) return;
    prefs.sort = b.dataset.sort; savePrefs(); render();
  });
  $('#platforms').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const p = b.dataset.p;
    prefs.off = prefs.off.includes(p) ? prefs.off.filter((x) => x !== p) : [...prefs.off, p];
    savePrefs(); renderPlatforms(); render();
  });
  $('#hideShorts').addEventListener('change', (e) => { prefs.hideShorts = e.target.checked; savePrefs(); render(); });
  let qTimer;
  $('#q').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value.trim(); if (S.view === 'sources') S.view = 'all'; render(); }, 150); });
  $('#trendWords').addEventListener('click', (e) => {
    const b = e.target.closest('[data-word]'); if (!b) return;
    $('#q').value = S.q = b.dataset.word; render();
  });
  $('#newBanner').addEventListener('click', () => {
    $('#newBanner').hidden = true;
    if (S.pendingFeed) { applyFeed(S.pendingFeed); S.pendingFeed = null; }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('#grid').addEventListener('click', (e) => {
    const save = e.target.closest('[data-save]');
    if (save) { e.stopPropagation(); const it = S.list[+save.dataset.save]; toggleSave(it); save.classList.toggle('on', isSaved(it.id)); if (S.view === 'saved') render(); return; }
    const mute = e.target.closest('[data-mute]');
    if (mute) {
      e.stopPropagation();
      S.muted.add(mute.dataset.mute); store.set(LS.muted, [...S.muted]);
      toast('Source hidden. Undo it on the Sources tab.'); render(); return;
    }
    const card = e.target.closest('.card'); if (card) openPlayer(+card.dataset.idx);
  });
  $('#grid').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('card')) openPlayer(+e.target.dataset.idx); });
  $('#sourcesView').addEventListener('click', (e) => {
    const b = e.target.closest('[data-togglemute]'); if (!b) return;
    const k = b.dataset.togglemute;
    S.muted.has(k) ? S.muted.delete(k) : S.muted.add(k);
    store.set(LS.muted, [...S.muted]); renderSources();
  });

  $('#pClose').addEventListener('click', closePlayer);
  $('#player').addEventListener('click', (e) => { if (e.target.id === 'player') closePlayer(); });
  $('#pPrev').addEventListener('click', () => openPlayer(S.playing - 1));
  $('#pNext').addEventListener('click', () => openPlayer(S.playing + 1));
  $('#pSave').addEventListener('click', () => { const i = S.list[S.playing]; toggleSave(i); syncPlayerSave(i); });
  $('#pNote').addEventListener('input', (e) => {
    const s = S.saved.find((x) => x.item.id === S.list[S.playing]?.id);
    if (s) { s.note = e.target.value; persistSaved(); }
  });
  $('#pCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(S.list[S.playing].url); toast('Link copied'); } catch { toast('Copy failed'); }
  });
  $('#pShare').addEventListener('click', () => { const i = S.list[S.playing]; window.open(shareUrl(i.url, i.category), '_blank', 'noopener'); });

  $('#pasteBtn').addEventListener('click', () => { $('#paste').hidden = false; setTimeout(() => $('#pasteUrl').focus(), 30); });
  $('#paste').addEventListener('click', (e) => { if (e.target.id === 'paste' || e.target.closest('[data-close]')) $('#paste').hidden = true; });
  $('#pasteUrl').addEventListener('input', describeLink);
  $('#pasteForm').addEventListener('submit', (e) => { e.preventDefault(); submitPaste(false); });
  $('#pasteShare').addEventListener('click', () => { if ($('#pasteForm').reportValidity()) submitPaste(true); });

  $('#exportBtn').addEventListener('click', exportSaved);
  $('#importFile').addEventListener('change', (e) => { if (e.target.files[0]) importSaved(e.target.files[0]); e.target.value = ''; });
  $('#clearBtn').addEventListener('click', () => {
    if (!S.saved.length) return;
    if (prompt(`Type DELETE to remove all ${S.saved.length} saved videos. Export a backup first if you want to keep them.`) === 'DELETE') { S.saved = []; persistSaved(); render(); }
  });

  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (e.key === 'Escape') { if (!$('#player').hidden) closePlayer(); else if (!$('#paste').hidden) $('#paste').hidden = true; return; }
    if (typing) return;
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    if (!$('#player').hidden) {
      if (e.key === 'j' || e.key === 'ArrowRight') openPlayer(Math.min(S.list.length - 1, S.playing + 1));
      if (e.key === 'k' || e.key === 'ArrowLeft') openPlayer(Math.max(0, S.playing - 1));
      if (e.key === 's') $('#pSave').click();
    }
  });

  // ---------- start ----------
  (async () => {
    try { applyFeed(await fetchFeed()); }
    catch {
      $('#status').textContent = 'Feed not built yet';
      $('#empty').hidden = false;
      $('#empty').innerHTML = '<b>The first update hasn’t run yet</b>Give it a few minutes after setup, then refresh. Your saved videos still work.';
      S.feed = { items: [], sources: [] };
    }
    const m = location.hash.match(/^#v=(.+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      let idx = S.list.findIndex((i) => i.id === id);
      if (idx < 0) { S.view = 'all'; S.q = ''; render(); idx = S.list.findIndex((i) => i.id === id); }
      if (idx >= 0) openPlayer(idx);
    }
    setInterval(poll, 5 * 60e3);
    setInterval(renderStatus, 60e3);
  })();
})();
