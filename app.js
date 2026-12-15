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
    tiktok: { label: 'TikTok', color: 'var(--tt)' },
    instagram: { label: 'Instagram', color: 'var(--ig)' },
    link: { label: 'Link', color: 'var(--muted)' },
  };
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Your browser blocked saving. Use Export to keep a copy.'); } },
  };
  const prefs = Object.assign({ sort: 'hot', off: [], len: 'any', newsOnly: false }, store.get(LS.prefs, {}));
  delete prefs.hideShorts;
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
    redditItems: [],
    redditStatus: [],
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
  const fmtDur = (s) => {
    if (!s || s < 1) return '';
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const isShort = (i) => (!!i.short && !(i.dur > 180)) || i.platform === 'tiktok' || i.platform === 'instagram' || (i.dur > 0 && i.dur <= 60);
  const LENGTHS = {
    any: () => true,
    short: isShort,
    u5: (i) => isShort(i) || (i.dur > 0 && i.dur <= 300),
    mid: (i) => i.dur > 300 && i.dur <= 1200,
    long: (i) => i.dur > 1200,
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
    if (host.endsWith('tiktok.com')) {
      if ((m = u.pathname.match(/\/video\/(\d+)/))) return { kind: 'tiktok', id: m[1], user: (u.pathname.match(/^\/@([^/]+)/) || [])[1] };
      if (/^v[mt]\./.test(host) || u.pathname.startsWith('/t/')) return { kind: 'tiktok-short', url: u.href };
    }
    if (host === 'instagram.com' && (m = u.pathname.match(/^\/(?:[\w.]+\/)?(reels?|tv)\/([\w-]+)/))) return { kind: 'instagram', id: m[2] };
    if (host === 'rumble.com' && u.pathname.length > 2) return { kind: 'rumble', url: u.origin + u.pathname };
    if (host === 'streamable.com' && (m = u.pathname.match(/^\/(?:e\/)?(\w+)/))) return { kind: 'streamable', id: m[1] };
    if ((host.endsWith('reddit.com') || host === 'redd.it') && (m = u.pathname.match(/comments\/(\w+)/) || (host === 'redd.it' && u.pathname.match(/^\/(\w+)/)))) return { kind: 'reddit', id: m[1] };
    return null;
  }

  // ---------- Reddit (loaded by the visitor's browser; Reddit blocks GitHub's servers) ----------
  const unamp = (s) => String(s || '').replace(/&amp;/g, '&');
  function redditToItem(d, category) {
    if (!d || d.over_18 || d.stickied || d.removed_by_category) return null;
    const post = d.crosspost_parent_list?.[0] || d;
    const rv = post.secure_media?.reddit_video || post.media?.reddit_video;
    let embed = null, dur = null, vertical = false;
    if (rv && (rv.hls_url || rv.fallback_url)) {
      embed = { type: 'reddit', hls: unamp(rv.hls_url), mp4: unamp(rv.fallback_url), w: rv.width, h: rv.height };
      dur = rv.duration || null; vertical = rv.height > rv.width;
    } else {
      const v = parseVideoUrl(post.url_overridden_by_dest || post.url || '');
      if (v?.kind === 'youtube') embed = { type: 'youtube', id: v.id };
      else if (v?.kind === 'brighteon') embed = { type: 'brighteon', id: v.id };
      else if (v?.kind === 'streamable') embed = { type: 'iframe', src: `https://streamable.com/e/${v.id}` };
      else if (v?.kind === 'tiktok') embed = { type: 'tiktok', id: v.id };
      else if (post.post_hint === 'rich:video' || post.secure_media?.oembed?.type === 'video') {
        const src = unamp((String(post.secure_media_embed?.content || post.secure_media?.oembed?.html || '').match(/src="([^"]+)"/) || [])[1]);
        if (/^https:\/\//.test(src)) embed = { type: 'iframe', src };
        else if (v?.kind === 'x') embed = { type: 'x', id: v.id };
      }
    }
    if (!embed) return null;
    let thumb = post.preview?.images?.[0]?.source?.url || d.preview?.images?.[0]?.source?.url || (/^https?:/.test(d.thumbnail) ? d.thumbnail : null);
    if (!thumb && embed.type === 'youtube') thumb = `https://i.ytimg.com/vi/${embed.id}/hqdefault.jpg`;
    return {
      id: 'rd:' + d.id, platform: 'reddit', category, title: d.title, url: 'https://www.reddit.com' + d.permalink, embed,
      thumb: thumb ? unamp(thumb) : null, source: 'r/' + d.subreddit, sourceKey: 'rd:' + String(d.subreddit).toLowerCase(),
      published: new Date(d.created_utc * 1000).toISOString(),
      stats: { score: d.score, comments: d.num_comments, ratio: d.upvote_ratio },
      ...(dur ? { dur } : {}), ...((vertical && dur && dur <= 180) || embed.type === 'tiktok' ? { short: true } : {}),
    };
  }
  function rankReddit(items) {
    const hours = (i) => Math.max(0.5, (Date.now() - Date.parse(i.published)) / 3600e3);
    const vel = (i) => ((i.stats.score || 0) + 2 * (i.stats.comments || 0)) / hours(i);
    const sorted = items.slice().sort((a, b) => vel(a) - vel(b));
    sorted.forEach((i, k) => {
      const fresh = 1 / (1 + hours(i) / 12);
      i.hot = Math.round((((k + 1) / sorted.length) * 0.75 + fresh * 0.25) * 1000) / 1000;
      const s = i.stats;
      if ((s.comments || 0) >= 15) {
        const split = 1 - Math.min(1, Math.abs((s.ratio ?? 1) - 0.5) * 2);
        const talk = Math.min(3, s.comments / ((s.score || 0) + 1));
        i.heat = Math.round(Math.log10(1 + s.comments) * (0.6 * split + 0.4 * Math.min(1, talk / 1.5)) * 1000) / 1000;
      } else i.heat = 0;
    });
  }
  async function loadReddit(subs) {
    if (!subs?.length) return;
    const groups = {};
    for (const r of subs) (groups[r.category] ||= []).push(r.sub);
    const status = [];
    const items = [];
    await Promise.all(Object.entries(groups).map(async ([category, list]) => {
      const url = `https://www.reddit.com/r/${list.join('+')}/hot.json?limit=100&raw_json=1`;
      try {
        let json;
        const cached = (() => { try { return JSON.parse(sessionStorage.getItem(url)); } catch { return null; } })();
        if (cached && Date.now() - cached.t < 10 * 60e3) json = cached.json;
        else {
          const r = await fetch(url);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          json = await r.json();
          try { sessionStorage.setItem(url, JSON.stringify({ t: Date.now(), json })); } catch {}
        }
        const got = (json?.data?.children || []).map((c) => redditToItem(c.data, category)).filter(Boolean);
        items.push(...got);
        for (const sub of list) status.push({ key: 'rd:' + sub.toLowerCase(), name: 'r/' + sub, platform: 'reddit', category, ok: true, count: got.filter((i) => i.sourceKey === 'rd:' + sub.toLowerCase()).length, browser: true });
      } catch (e) {
        for (const sub of list) status.push({ key: 'rd:' + sub.toLowerCase(), name: 'r/' + sub, platform: 'reddit', category, ok: false, error: e.message === 'Failed to fetch' ? 'blocked by your browser or network' : e.message, count: 0, browser: true });
      }
    }));
    const have = new Set(S.items.filter((i) => !i.id.startsWith('rd:')).map((i) => i.id));
    const seen = new Set();
    const fresh = items.filter((i) => {
      if (seen.has(i.id) || (i.embed.type === 'youtube' && have.has('yt:' + i.embed.id))) return false;
      seen.add(i.id); return true;
    });
    rankReddit(fresh);
    S.redditItems = fresh;
    S.redditStatus = status;
    S.items = [...S.items.filter((i) => i.platform !== 'reddit' || !i.id.startsWith('rd:') || !fresh.length), ...fresh];
    renderPlatforms();
    if ($('#player').hidden && window.scrollY < 300) render(); else renderStatus();
  }

  // ---------- loading ----------
  async function fetchFeed() {
    const r = await fetch(`data/feed.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  function applyFeed(feed) {
    S.feed = feed;
    S.items = [...(feed.items || []), ...S.redditItems];
    const site = feed.site || {};
    if (site.name) { $('#siteName').textContent = site.name; document.title = `${site.name} · Video Wire`; }
    $('#tagline').textContent = site.tagline || '';
    $('#pasteShare').hidden = $('#shareHint').hidden = !canShare();
    renderStatus();
    renderPlatforms();
    render();
    loadReddit(feed.reddit);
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
    if (['politics', 'health', 'liberty', 'awakening', 'learning', 'selfreliance', 'other'].includes(v)) list = list.filter((i) => i.category === v);
    if (v === 'community') list = list.filter((i) => i.community);
    if (v !== 'saved') {
      list = list.filter((i) => !prefs.off.includes(i.platform));
      list = list.filter(LENGTHS[prefs.len] || LENGTHS.any);
      if (prefs.newsOnly) list = list.filter((i) => i.news);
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
    if (isShort(i) && prefs.len !== 'short') flags.push('<span class="flag">Short</span>');
    const thumb = i.thumb
      ? `<img loading="lazy" src="${esc(i.thumb)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'${esc(p.label)}'}))">`
      : `<div class="ph">${esc(p.label)}</div>`;
    const note = i._note || i.note;
    return `<article class="card${featured ? ' featured' : ''}" data-idx="${idx}" tabindex="0" style="--pc:${p.color}">
      <div class="thumb">${thumb}
        <div class="flags">${flags.join('')}</div>
        <span class="tag"><i></i>${esc(p.label)}</span>
        ${fmtDur(i.dur) ? `<span class="dur">${fmtDur(i.dur)}</span>` : ''}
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
    $$('#len button').forEach((b) => b.classList.toggle('on', b.dataset.len === prefs.len));
    $('#newsOnly').classList.toggle('on', prefs.newsOnly);
    $('#grid').classList.toggle('shorts', prefs.len === 'short' && view !== 'saved');
    $('#savedCount').textContent = S.saved.length;
    const page = view === 'sources' || view === 'explore';
    $('#controls').hidden = view === 'saved' || page;
    $('#savedTools').hidden = view !== 'saved';
    $('#sourcesView').hidden = view !== 'sources';
    $('#exploreView').hidden = view !== 'explore';
    $('#grid').hidden = page;
    $('#empty').hidden = true;

    if (view === 'sources') { $('#trending').hidden = true; renderSources(); return; }
    if (view === 'explore') { $('#trending').hidden = true; renderExplore(); return; }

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
    const featureFirst = S.shown === 0 && S.view !== 'saved' && prefs.sort === 'hot' && !S.q && prefs.len !== 'short';
    $('#grid').insertAdjacentHTML('beforeend', batch.map((i, k) => cardHTML(i, S.shown + k, featureFirst && k === 0)).join(''));
    S.shown += batch.length;
  }
  new IntersectionObserver((e) => { if (e[0].isIntersecting && S.list.length > S.shown && S.view !== 'sources') more(); }, { rootMargin: '800px' }).observe($('#more'));

  function renderSources() {
    const f = S.feed || {};
    const rows = [...(f.sources || []), ...S.redditStatus].sort((a, b) => a.platform.localeCompare(b.platform) || String(a.name).localeCompare(String(b.name))).map((s) => {
      const muted = S.muted.has(s.key);
      return `<tr>
        <td>${esc(PLATFORMS[s.platform]?.label || s.platform)}</td>
        <td><b>${esc(s.name)}</b></td>
        <td>${esc(s.category === 'auto' ? 'mixed' : s.category || '')}</td>
        <td>${s.ok ? `<span class="${s.count ? 'ok' : 'bad'}">● ${s.count} videos${s.browser ? ' (loaded in your browser)' : ''}</span>` : `<span class="bad">● not working: ${esc(s.error || '')}</span>`}${s.waiting ? ' <span class="mono" style="color:var(--muted)">· last check, next check soon</span>' : ''}</td>
        <td><button class="btn ${muted ? 'primary' : ''}" data-togglemute="${esc(s.key)}">${muted ? 'Hidden · show' : 'Hide'}</button></td>
      </tr>`;
    }).join('');
    const log = (f.communityLog || []).slice(0, 25).map((c) => `<tr><td colspan="3" class="mono">${esc(c.url)}</td><td colspan="2">${esc(c.result)}</td></tr>`).join('');
    $('#sourcesView').innerHTML = `
      <p class="src-intro">Everything below is checked automatically every 30 minutes. “Hide” only affects your own browser. The site owner adds or removes sources by editing <span class="mono">sources.json</span>.</p>
      <table class="src-table"><thead><tr><th>Platform</th><th>Source</th><th>Section</th><th>Last check</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5">No sources yet.</td></tr>'}</tbody></table>
      ${log ? `<h3 style="margin-top:32px">Recently shared links</h3><table class="src-table"><tbody>${log}</tbody></table>` : ''}`;
  }

  // ---------- explore: hashtag & topic links out to other platforms ----------
  const enc = encodeURIComponent;
  const OUT = [
    { label: 'TikTok', color: 'var(--tt)', tag: (t) => `https://www.tiktok.com/tag/${enc(t)}`, q: (q) => `https://www.tiktok.com/search/video?q=${enc(q)}` },
    { label: 'Shorts', color: 'var(--yt)', tag: (t) => `https://www.youtube.com/hashtag/${enc(t)}/shorts`, q: (q) => `https://www.youtube.com/results?search_query=${enc(q + ' #shorts')}` },
    { label: 'Reels', color: 'var(--ig)', tag: (t) => `https://www.instagram.com/explore/tags/${enc(t)}/`, q: (q) => `https://www.instagram.com/explore/search/keyword/?q=${enc(q)}` },
    { label: 'X', color: 'var(--x)', tag: (t) => `https://x.com/search?q=${enc('#' + t + ' filter:videos')}&f=live`, q: (q) => `https://x.com/search?q=${enc(q + ' filter:videos')}&f=live` },
    { label: 'Reddit', color: 'var(--rd)', tag: (t) => `https://www.reddit.com/search/?q=${enc(t)}&type=media&t=week`, q: (q) => `https://www.reddit.com/search/?q=${enc(q)}&type=media&t=week` },
    { label: 'Rumble', color: 'var(--rb)', tag: (t) => `https://rumble.com/search/video?q=${enc(t)}`, q: (q) => `https://rumble.com/search/video?q=${enc(q)}` },
    { label: 'Brighteon', color: 'var(--bt)', tag: (t) => `https://www.brighteon.com/search?query=${enc(t)}`, q: (q) => `https://www.brighteon.com/search?query=${enc(q)}` },
  ];
  const outLinks = (make, value) => OUT.map((o) => `<a class="out" style="--pc:${o.color}" href="${esc(o[make](value))}" target="_blank" rel="noopener">${o.label}</a>`).join('');
  const tagRow = (t) => `<div class="xrow"><span class="xtag">#${esc(t)}</span><span class="xlinks">${outLinks('tag', t)}</span></div>`;

  function renderExplore() {
    const f = S.feed || {};
    const trend = trendingWords(S.items.filter((i) => !S.muted.has(i.sourceKey))).slice(0, 10);
    const groups = (f.explore || []).map((g) => `<section class="xcard"><h3>${esc(g.group)}</h3>${(g.tags || []).map(tagRow).join('')}</section>`).join('');
    const subs = f.subreddits || [];
    $('#exploreView').innerHTML = `
      <div class="xhead">
        <h2>Explore beyond the feed</h2>
        <p>TikTok, Instagram Reels and YouTube Shorts can't be pulled in automatically for free, so these open the latest videos for each hashtag on the platform itself. Instagram usually asks you to log in. Found a good one? Copy its link and use <b>+ Paste a link</b> to save or share it here.</p>
        <form class="xsearch" id="xsearch"><input id="xq" type="search" placeholder="Search any topic on every platform, e.g. Epstein files, seed oils, Bashar" autocomplete="off"><button class="btn primary">Show links</button></form>
        <div id="xqLinks" class="xlinks big"></div>
      </div>
      ${trend.length ? `<section class="xcard hot"><h3>Trending in the feed right now</h3><p class="xnote">Names and topics several channels covered in the last 24 hours.</p>${trend.map((w) => `<div class="xrow"><span class="xtag">${esc(w.word)}</span><span class="xlinks">${outLinks('q', w.word)}</span></div>`).join('')}</section>` : ''}
      <div class="xgrid">${groups}
        ${subs.length ? `<section class="xcard"><h3>Reddit communities</h3><p class="xnote">Open each subreddit's hottest posts on Reddit.</p>${subs.map((r) => `<div class="xrow"><span class="xtag">r/${esc(r.sub)}</span><span class="xlinks"><a class="out" style="--pc:var(--rd)" href="https://www.reddit.com/r/${enc(r.sub)}/hot/" target="_blank" rel="noopener">Hot</a><a class="out" style="--pc:var(--rd)" href="https://www.reddit.com/r/${enc(r.sub)}/top/?t=day" target="_blank" rel="noopener">Top today</a></span></div>`).join('')}</section>` : ''}
      </div>`;
    $('#xsearch').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = $('#xq').value.trim();
      $('#xqLinks').innerHTML = q ? `<span class="xtag">“${esc(q)}” on:</span>${outLinks('q', q)}` : '';
    });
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
  let ytLoading, ytPlayer = null, mediaEl = null, t0 = 0;
  const loadYT = () => (ytLoading ||= new Promise((ok, fail) => {
    if (window.YT?.Player) return ok();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); ok(); };
    loadScript('https://www.youtube.com/iframe_api').catch(fail);
  }));

  function stage(i) {
    const st = $('#pStage');
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    ytPlayer = null; mediaEl = null; t0 = performance.now();
    st.innerHTML = '';
    const e = i.embed || { type: 'link' };
    const frame = (src, tall) => { st.innerHTML = `<div class="frame${tall ? ' tall' : ''}"><iframe src="${esc(src)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`; };
    if (e.type === 'youtube') {
      frame(`https://www.youtube-nocookie.com/embed/${encodeURIComponent(e.id)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`, i.short);
      const ifr = $('iframe', st);
      loadYT().then(() => { if (ifr.isConnected) { const p = new YT.Player(ifr, { events: { onReady: () => { if (ifr.isConnected) ytPlayer = p; } } }); } }).catch(() => {});
    }
    else if (e.type === 'brighteon') frame(`https://www.brighteon.com/embed/${encodeURIComponent(e.id)}`);
    else if (e.type === 'iframe' && /^https:\/\//.test(e.src)) frame(e.src, i.short);
    else if (e.type === 'tiktok') frame(`https://www.tiktok.com/player/v1/${encodeURIComponent(e.id)}?autoplay=1&rel=0&description=1`, true);
    else if (e.type === 'instagram') { frame(`https://www.instagram.com/reel/${encodeURIComponent(e.id)}/embed/`, true); $('.frame', st).classList.add('ig'); }
    else if (e.type === 'x') {
      st.innerHTML = '<div class="xwrap"></div>';
      loadTwitter().then(() => window.twttr.widgets.createTweet(e.id, $('.xwrap', st), { theme: 'dark', dnt: true, conversation: 'none', align: 'center' }))
        .then((el) => { if (!el) linkOut(i, 'This post could not be shown here (it may be deleted or restricted).'); })
        .catch(() => linkOut(i, 'X’s player did not load (an ad blocker can cause this).'));
    } else if (e.type === 'reddit') {
      const tall = e.h && e.w && e.h > e.w;
      st.innerHTML = `<div class="frame${tall ? ' tall' : ''}"><video controls autoplay playsinline ${i.thumb ? `poster="${esc(i.thumb)}"` : ''}></video></div>`;
      const v = $('video', st);
      mediaEl = v;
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
    $('#pMeta').textContent = [p.label, i.source, fmtDur(i.dur), ago(i.published || i.firstSeen), ...statsLine(i)].filter(Boolean).join('  ·  ');
    $('#pTitle').textContent = i.title;
    $('#pOpen').href = i.url;
    $('#pPos').textContent = `${idx + 1} / ${S.list.length}`;
    $('#pPrev').disabled = idx === 0;
    $('#pNext').disabled = !S.roulette && idx >= S.list.length - 1;
    $('#pNoteShared').hidden = !i.note;
    $('#pNoteShared').textContent = i.note ? `Shared with note: “${i.note}”` : '';
    $('#pShare').hidden = !canShare() || i.community;
    syncPlayerSave(i);
    history.replaceState(null, '', `#v=${encodeURIComponent(i.id)}`);
    if (S.streaming && DP.autoClear && strokes.length) clearDrawing();
    if (SP.auto && !S.streaming) enterStream(); else layoutStream();
  }
  function syncPlayerSave(i) {
    const saved = S.saved.find((s) => s.item.id === i.id);
    $('#pSave').textContent = saved ? 'Saved ✓' : 'Save';
    $('#pSave').classList.toggle('primary', !saved);
    $('#pNoteWrap').hidden = !saved;
    $('#pNote').value = saved?.note || '';
  }
  function closePlayer() {
    if (S.streaming) exitStream();
    $('#player').hidden = true;
    $('#pStage').innerHTML = '';
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    document.body.style.overflow = '';
    S.playing = -1;
    history.replaceState(null, '', location.pathname + location.search);
    if (S.roulette) { S.roulette = false; $('#rControls').hidden = true; $('#rUp').hidden = true; render(); return; }
    if (S.view === 'saved') render();
    else $$('.save').forEach((b) => { const it = S.list[+b.dataset.save]; if (it) b.classList.toggle('on', isSaved(it.id)); });
  }

  // ---------- stream mode: place and size the video for reacting on stream ----------
  const SP = Object.assign({ x: 0, y: 0.5, s: 0.72, bg: '#000000', caption: false, auto: false, timebar: true }, prefs.stream || {});
  const PRESETS = {
    full: { x: 0.5, y: 0.5, s: 1 }, left: { x: 0, y: 0.5, s: 0.72 }, right: { x: 1, y: 0.5, s: 0.72 },
    tl: { x: 0, y: 0, s: 0.6 }, tr: { x: 1, y: 0, s: 0.6 }, bl: { x: 0, y: 1, s: 0.6 }, br: { x: 1, y: 1, s: 0.6 }, center: { x: 0.5, y: 0.5, s: 0.72 },
  };
  const PRESET_KEYS = Object.keys(PRESETS);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const saveStream = () => { prefs.stream = { ...SP }; savePrefs(); };
  $('#player').appendChild($('#streamUI'));

  function streamAspect() {
    const i = S.list[S.playing];
    if (!i) return 16 / 9;
    const e = i.embed || {};
    const tall = isShort(i) || e.type === 'tiktok' || e.type === 'instagram' || (e.type === 'reddit' && e.h > e.w);
    return tall ? 9 / 16 : 16 / 9;
  }
  function boxGeom() {
    const W = innerWidth, H = innerHeight, a = streamAspect();
    const maxW = Math.min(W, H * a);
    const w = maxW * SP.s, h = w / a;
    return { W, H, a, maxW, w, h, L: (W - w) * SP.x, T: (H - h) * SP.y };
  }
  function layoutStream() {
    if (!S.streaming) return;
    const g = boxGeom();
    const px = (n) => Math.round(n) + 'px';
    Object.assign($('#pStage').style, { left: px(g.L), top: px(g.T), width: px(g.w), height: px(g.h) });
    Object.assign($('#sDrag').style, { left: px(g.L), top: px(g.T), width: px(g.w) });
    Object.assign($('#sResize').style, { left: px(g.L + g.w - 26), top: px(g.T + g.h - 26) });
    Object.assign($('#rUp').style, { left: px(g.L), top: px(g.T), width: px(g.w), height: px(g.h) });
    Object.assign($('#sCap').style, { left: px(g.L + 16), bottom: px(g.H - g.T - g.h + 16), maxWidth: px(Math.max(200, g.w - 32)) });
    $('#player').style.setProperty('--sbg', SP.bg);
    $('#sSize').value = Math.round(SP.s * 100);
    $('#sSizeVal').textContent = Math.round(SP.s * 100) + '%';
    $('#sBg').value = SP.bg;
    $('#sCaption').checked = SP.caption;
    $('#sTimeOn').checked = SP.timebar;
    // time bar sits just under the video when there's room, otherwise along its bottom edge
    const below = g.H - (g.T + g.h) >= 34;
    Object.assign($('#sTime').style, { left: px(g.L), width: px(g.w), top: px(below ? g.T + g.h + 6 : g.T + g.h - 30) });
    $('#sTime').classList.toggle('inside', !below);
    sizeCanvas();
    $('#sAuto').checked = SP.auto;
    const i = S.list[S.playing];
    $('#sCap').hidden = !SP.caption || !i;
    if (i) { $('#sCapTitle').textContent = i.title; $('#sCapSrc').textContent = [i.source, (PLATFORMS[i.platform] || PLATFORMS.link).label].filter(Boolean).join(' · '); }
    $('#sPrev').disabled = S.playing <= 0;
    $('#sNext').disabled = !S.roulette && S.playing >= S.list.length - 1;
    $$('#sPresets button').forEach((b) => { const p = PRESETS[b.dataset.preset]; b.classList.toggle('on', p.x === SP.x && p.y === SP.y && p.s === SP.s); });
  }
  let idleTimer;
  function wake() {
    if (!S.streaming) return;
    $('#player').classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if ($('#sbar').matches(':hover') || $('#drawDock').matches(':hover') || drawing || !$('#sShield').hidden) return wake();
      if ($('#sbar').contains(document.activeElement)) document.activeElement.blur();
      $('#player').classList.add('idle');
    }, 2500);
  }
  // ---------- time bar ----------
  function playback() {
    const i = S.list[S.playing];
    if (!i) return null;
    try {
      if (ytPlayer?.getCurrentTime) { const d = ytPlayer.getDuration() || i.dur; if (d) return { cur: ytPlayer.getCurrentTime() || 0, dur: d, seek: (t) => ytPlayer.seekTo(t, true) }; }
    } catch {}
    if (mediaEl && isFinite(mediaEl.duration) && mediaEl.duration > 0) return { cur: mediaEl.currentTime, dur: mediaEl.duration, seek: (t) => { mediaEl.currentTime = t; } };
    if (i.dur) return { cur: Math.min(i.dur, (performance.now() - t0) / 1000), dur: i.dur, approx: true };
    return null;
  }
  function tickTime() {
    const box = $('#sTime');
    if (!S.streaming || !SP.timebar) { box.hidden = true; return; }
    const pb = playback();
    if (!pb) { box.hidden = true; return; }
    box.hidden = false;
    const pct = Math.max(0, Math.min(100, (pb.cur / pb.dur) * 100));
    $('#sFill').style.width = pct + '%';
    const left = Math.max(0, pb.dur - pb.cur);
    $('#sText').textContent = `${pb.approx ? '≈ ' : ''}${fmtDur(pb.cur) || '0:00'} / ${fmtDur(pb.dur)}  ·  ${fmtDur(left) || '0:00'} left`;
    box.classList.toggle('approx', !!pb.approx);
  }
  setInterval(tickTime, 250);
  $('#sTrack').addEventListener('click', (e) => {
    const pb = playback(); if (!pb?.seek) return;
    const r = e.currentTarget.getBoundingClientRect();
    pb.seek(((e.clientX - r.left) / r.width) * pb.dur);
  });
  $('#sTimeOn').addEventListener('change', (e) => { SP.timebar = e.target.checked; saveStream(); tickTime(); });

  // ---------- drawing on screen ----------
  const DP = Object.assign({ tool: 'pen', color: '#ff3b30', size: 8, autoClear: true }, prefs.draw || {});
  const saveDraw = () => { prefs.draw = { ...DP }; savePrefs(); };
  const COLORS = ['#ff3b30', '#ffd60a', '#ffffff', '#30d158', '#0a84ff', '#000000'];
  let strokes = [], cur = null, drawing = false;
  const cvs = $('#drawCanvas'), ctx = cvs.getContext('2d');
  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = innerWidth, h = innerHeight;
    if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) {
      cvs.width = Math.round(w * dpr); cvs.height = Math.round(h * dpr);
      cvs.style.width = w + 'px'; cvs.style.height = h + 'px';
      redraw();
    }
  }
  function paint(st) {
    const W = innerWidth, H = innerHeight;
    const P = st.pts.map(([x, y]) => [x * W, y * H]);
    if (!P.length) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const path = () => {
      ctx.beginPath();
      const [a, b] = [P[0], P[P.length - 1]];
      if (st.tool === 'pen' || st.tool === 'eraser') { ctx.moveTo(...a); for (const p of P.slice(1)) ctx.lineTo(...p); if (P.length === 1) ctx.lineTo(a[0] + 0.1, a[1]); }
      else if (st.tool === 'arrow') {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), head = 10 + st.size * 2.2;
        ctx.moveTo(...a); ctx.lineTo(...b);
        ctx.moveTo(b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45)); ctx.lineTo(...b);
        ctx.lineTo(b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45));
      } else if (st.tool === 'circle') {
        ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 + 1, Math.abs(b[1] - a[1]) / 2 + 1, 0, 0, Math.PI * 2);
      } else if (st.tool === 'box') ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    };
    if (st.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = st.size * 4; path(); ctx.stroke();
    } else {
      // dark edge first so marks stay visible on any background
      ctx.strokeStyle = st.color === '#000000' ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)';
      ctx.lineWidth = st.size + 4; path(); ctx.stroke();
      ctx.strokeStyle = st.color; ctx.lineWidth = st.size; path(); ctx.stroke();
    }
    ctx.restore();
  }
  function redraw() {
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cvs.width, cvs.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const st of strokes) paint(st);
    if (cur) paint(cur);
  }
  const ptOf = (e) => [e.clientX / innerWidth, e.clientY / innerHeight];
  cvs.addEventListener('pointerdown', (e) => {
    if (!S.drawMode) return;
    e.preventDefault(); cvs.setPointerCapture(e.pointerId);
    drawing = true; cur = { tool: DP.tool, color: DP.color, size: DP.size, pts: [ptOf(e)] };
    redraw();
  });
  cvs.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    if (cur.tool === 'pen' || cur.tool === 'eraser') cur.pts.push(ptOf(e)); else cur.pts[1] = ptOf(e);
    redraw();
  });
  const endStroke = () => { if (!drawing) return; drawing = false; if (cur) strokes.push(cur); cur = null; redraw(); };
  cvs.addEventListener('pointerup', endStroke);
  cvs.addEventListener('pointercancel', endStroke);

  function renderDock() {
    $$('#drawDock [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === DP.tool));
    $$('#drawDock [data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === DP.size));
    $('#dColors').innerHTML = COLORS.map((c) => `<button class="swatch${c === DP.color ? ' on' : ''}" data-color="${c}" style="--sw:${c}" title="${c}"></button>`).join('');
    $('#dAuto').checked = DP.autoClear;
    $('#drawBtn').classList.toggle('on', !!S.drawMode);
  }
  function setDraw(on) {
    S.drawMode = on;
    cvs.hidden = !on && !strokes.length;
    cvs.classList.toggle('live', on);
    $('#drawDock').hidden = !on;
    $('#player').classList.toggle('drawing', on);
    sizeCanvas(); renderDock(); redraw();
  }
  function clearDrawing() { strokes = []; cur = null; redraw(); if (!S.drawMode) cvs.hidden = true; }
  $('#drawBtn').addEventListener('click', () => setDraw(!S.drawMode));
  $('#dDone').addEventListener('click', () => setDraw(false));
  $('#dUndo').addEventListener('click', () => { strokes.pop(); redraw(); });
  $('#dClear').addEventListener('click', clearDrawing);
  $('#dAuto').addEventListener('change', (e) => { DP.autoClear = e.target.checked; saveDraw(); });
  $('#drawDock').addEventListener('click', (e) => {
    const t = e.target.closest('[data-tool]'), c = e.target.closest('[data-color]'), z = e.target.closest('[data-size]');
    if (t) DP.tool = t.dataset.tool;
    if (c) { DP.color = c.dataset.color; if (DP.tool === 'eraser') DP.tool = 'pen'; }
    if (z) DP.size = +z.dataset.size;
    if (t || c || z) { saveDraw(); renderDock(); }
  });

  function enterStream() {
    S.streaming = true;
    $('#player').classList.add('streaming');
    $('#streamUI').hidden = false;
    layoutStream(); wake();
  }
  function exitStream() {
    S.streaming = false;
    clearTimeout(idleTimer);
    $('#player').classList.remove('streaming', 'idle');
    $('#streamUI').hidden = true;
    $('#pStage').removeAttribute('style');
    setDraw(false); clearDrawing();
    $('#sTime').hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function applyPreset(name) { Object.assign(SP, PRESETS[name]); saveStream(); layoutStream(); wake(); }

  function startDrag(ev, mode) {
    ev.preventDefault();
    const g0 = boxGeom();
    const sx = ev.clientX, sy = ev.clientY;
    const shield = $('#sShield');
    shield.hidden = false;
    shield.style.cursor = mode === 'move' ? 'move' : 'nwse-resize';
    const move = (e) => {
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (mode === 'move') {
        const freeX = g0.W - g0.w, freeY = g0.H - g0.h;
        if (freeX > 0) SP.x = clamp((g0.L + dx) / freeX, 0, 1);
        if (freeY > 0) SP.y = clamp((g0.T + dy) / freeY, 0, 1);
      } else {
        const w = clamp(g0.w + Math.max(dx, dy * g0.a), g0.maxW * 0.2, g0.maxW);
        SP.s = w / g0.maxW;
        const h = w / g0.a, freeX = g0.W - w, freeY = g0.H - h;
        SP.x = freeX > 0 ? clamp(g0.L / freeX, 0, 1) : 0.5;
        SP.y = freeY > 0 ? clamp(g0.T / freeY, 0, 1) : 0.5;
      }
      layoutStream();
    };
    const up = () => { shield.hidden = true; removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveStream(); wake(); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  $('#pStream').addEventListener('click', enterStream);
  $('#sExit').addEventListener('click', exitStream);
  $('#sPresets').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) applyPreset(b.dataset.preset); });
  $('#sSize').addEventListener('input', (e) => { SP.s = +e.target.value / 100; layoutStream(); });
  $('#sSize').addEventListener('change', saveStream);
  $('#sBg').addEventListener('change', (e) => { SP.bg = e.target.value; saveStream(); layoutStream(); });
  $('#sCaption').addEventListener('change', (e) => { SP.caption = e.target.checked; saveStream(); layoutStream(); });
  $('#sAuto').addEventListener('change', (e) => { SP.auto = e.target.checked; saveStream(); });
  $('#sPrev').addEventListener('click', () => openPlayer(S.playing - 1));
  $('#sNext').addEventListener('click', () => goNext());

  // ---------- random stream: a surprise video from each section in turn ----------
  const RCATS = [['politics', 'Politics'], ['health', 'Health'], ['liberty', 'Liberty & ideas'], ['awakening', 'Conspiracy & awakening'], ['learning', 'Homeschool & unschooling'], ['selfreliance', 'Prep & permaculture'], ['other', 'Everything else']];
  const RP = Object.assign({ cats: RCATS.map((c) => c[0]), len: 'any', card: true, news: false }, prefs.roulette || {});
  if (!RP.known) { RP.cats = [...new Set([...RP.cats, 'learning', 'selfreliance'])]; RP.known = 2; }
  const saveRoulette = () => { prefs.roulette = { ...RP }; savePrefs(); };
  let rTurn = 0;
  const rSeen = new Set((() => { try { return JSON.parse(sessionStorage.getItem('lvf.rseen')) || []; } catch { return []; } })());

  function rouletteCandidates(cat) {
    return S.items.filter((i) => i.category === cat && (!RP.news || i.news) && !S.muted.has(i.sourceKey) && !prefs.off.includes(i.platform) && (LENGTHS[RP.len] || LENGTHS.any)(i));
  }
  function pickRandom() {
    const cats = RCATS.map((c) => c[0]).filter((c) => RP.cats.includes(c));
    if (!cats.length) { toast('Turn on at least one section'); return null; }
    for (let k = 0; k < cats.length; k++) {
      const cat = cats[(rTurn + k) % cats.length];
      let pool = rouletteCandidates(cat);
      if (!pool.length) continue;
      let fresh = pool.filter((i) => !rSeen.has(i.id));
      if (!fresh.length) { pool.forEach((i) => rSeen.delete(i.id)); fresh = pool; } // seen them all: start over
      // lean toward what's hot right now, but keep it a surprise
      fresh.sort((a, b) => (b.hot || 0) - (a.hot || 0));
      const top = fresh.slice(0, Math.max(12, Math.ceil(fresh.length * 0.4)));
      const weights = top.map((i) => 0.15 + (i.hot || 0));
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      let pick = top[top.length - 1];
      for (let j = 0; j < top.length; j++) { r -= weights[j]; if (r <= 0) { pick = top[j]; break; } }
      rTurn = (rTurn + k + 1) % cats.length;
      rSeen.add(pick.id);
      try { sessionStorage.setItem('lvf.rseen', JSON.stringify([...rSeen].slice(-2000))); } catch {}
      return pick;
    }
    toast('No videos match those random settings');
    return null;
  }
  let upTimer;
  function showUpNext(i) {
    if (!RP.card || !S.streaming) return;
    const label = (RCATS.find((c) => c[0] === i.category) || [, 'Random'])[1];
    $('#rUpCat').textContent = label;
    $('#rUpSrc').textContent = [i.source, (PLATFORMS[i.platform] || PLATFORMS.link).label, fmtDur(i.dur)].filter(Boolean).join(' · ');
    const up = $('#rUp');
    up.hidden = false; up.classList.remove('out'); void up.offsetWidth; up.classList.add('in');
    clearTimeout(upTimer);
    upTimer = setTimeout(() => { up.classList.add('out'); setTimeout(() => (up.hidden = true), 450); }, 1700);
  }
  function rouletteNext() {
    const pick = pickRandom();
    if (!pick) return;
    S.list = [...S.list.slice(0, S.playing + 1), pick];
    openPlayer(S.list.length - 1);
    showUpNext(pick);
  }
  function goNext() {
    if (S.roulette && S.playing >= S.list.length - 1) return rouletteNext();
    openPlayer(Math.min(S.list.length - 1, S.playing + 1));
  }
  function startRoulette() {
    if (!S.items.length) return toast('No videos loaded yet');
    if (!$('#player').hidden) closePlayer();
    S.roulette = true;
    S.list = [];
    S.playing = -1;
    $('#rControls').hidden = false;
    renderRouletteCats();
    const pick = pickRandom();
    if (!pick) { S.roulette = false; render(); return; }
    S.list = [pick];
    openPlayer(0);
    if (!S.streaming) enterStream();
    showUpNext(pick);
  }
  function renderRouletteCats() {
    $('#rCats').innerHTML = RCATS.map(([k, label]) => `<button class="${RP.cats.includes(k) ? 'on' : ''}" data-rcat="${k}" title="Include ${esc(label)}">${esc(label.split(' ')[0])}</button>`).join('');
    $('#rLen').value = RP.len;
    $('#rCard').checked = RP.card;
    $('#rNews').checked = RP.news;
  }
  $('#rouletteBtn').addEventListener('click', startRoulette);
  $('#rSkip').addEventListener('click', rouletteNext);
  $('#rCats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rcat]'); if (!b) return;
    const k = b.dataset.rcat;
    RP.cats = RP.cats.includes(k) ? RP.cats.filter((c) => c !== k) : [...RP.cats, k];
    saveRoulette(); renderRouletteCats();
  });
  $('#rLen').addEventListener('change', (e) => { RP.len = e.target.value; saveRoulette(); e.target.blur(); });
  $('#rCard').addEventListener('change', (e) => { RP.card = e.target.checked; saveRoulette(); });
  $('#rNews').addEventListener('change', (e) => { RP.news = e.target.checked; saveRoulette(); });
  $('#newsOnly').addEventListener('click', () => { prefs.newsOnly = !prefs.newsOnly; savePrefs(); render(); });
  $('#sFull').addEventListener('click', () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => toast('Full screen was blocked')); });
  $('#sDrag').addEventListener('pointerdown', (e) => startDrag(e, 'move'));
  $('#sResize').addEventListener('pointerdown', (e) => startDrag(e, 'resize'));
  addEventListener('pointermove', wake);
  addEventListener('resize', layoutStream);
  document.addEventListener('fullscreenchange', () => setTimeout(layoutStream, 50));

  // ---------- paste & share ----------
  const canShare = () => !!(S.feed?.community?.formUrl && S.feed?.community?.formLinkField);
  function shareUrl(url, category) {
    const c = S.feed.community;
    const u = new URL(c.formUrl.replace(/\/viewform.*$/, '/viewform'));
    u.searchParams.set('usp', 'pp_url');
    u.searchParams.set(c.formLinkField, url);
    if (c.formCategoryField && category) u.searchParams.set(c.formCategoryField, { politics: 'Politics', health: 'Health', liberty: 'Liberty', awakening: 'Conspiracy', learning: 'Homeschool', selfreliance: 'Prep', other: 'Other' }[category] || 'Other');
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
    if (v.kind === 'tiktok') {
      let title = note || 'TikTok video', source = '@' + (v.user || 'tiktok'), thumb = null;
      const page = `https://www.tiktok.com/@${v.user || 'x'}/video/${v.id}`;
      try { const o = await (await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(page)}`)).json(); if (o.title) title = o.title; if (o.author_unique_id) source = '@' + o.author_unique_id; thumb = o.thumbnail_url || null; } catch {}
      return { ...base, id: 'tt:' + v.id, platform: 'tiktok', title, source, embed: { type: 'tiktok', id: v.id }, thumb, short: true, url: page };
    }
    if (v.kind === 'tiktok-short') return { ...base, id: 'tt:' + v.url, platform: 'tiktok', title: note || 'TikTok video', source: 'TikTok', embed: { type: 'link' }, thumb: null, short: true };
    if (v.kind === 'instagram') return { ...base, id: 'ig:' + v.id, platform: 'instagram', title: note || 'Instagram reel', source: 'Instagram', embed: { type: 'instagram', id: v.id }, thumb: null, short: true, url: `https://www.instagram.com/reel/${v.id}/` };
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
  $('#len').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-len]'); if (!b) return;
    prefs.len = b.dataset.len; savePrefs(); render();
  });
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
  $('#player').addEventListener('click', (e) => { if (e.target.id === 'player' && !S.streaming) closePlayer(); });
  $('#pPrev').addEventListener('click', () => openPlayer(S.playing - 1));
  $('#pNext').addEventListener('click', () => goNext());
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
    const ae = document.activeElement;
    const typing = ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || (ae.tagName === 'INPUT' && !['checkbox', 'range', 'radio', 'button'].includes(ae.type)));
    if (e.key === 'Escape') { if (S.streaming) exitStream(); else if (!$('#player').hidden) closePlayer(); else if (!$('#paste').hidden) $('#paste').hidden = true; return; }
    if (typing) return;
    if (S.streaming) {
      wake();
      const n = +e.key;
      if (n >= 1 && n <= 8) return applyPreset(PRESET_KEYS[n - 1]);
      if (e.key === 'f') return $('#sFull').click();
      if (e.key === 'd') return setDraw(!S.drawMode);
      if (S.drawMode) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); strokes.pop(); return redraw(); }
        const tk = { p: 'pen', a: 'arrow', o: 'circle', b: 'box', e: 'eraser' }[e.key];
        if (tk) { DP.tool = tk; saveDraw(); return renderDock(); }
        if (e.key === 'x') return clearDrawing();
      } else if (e.key === 'b') { SP.timebar = !SP.timebar; saveStream(); layoutStream(); return tickTime(); }
      if (e.key === 'c') { SP.caption = !SP.caption; saveStream(); return layoutStream(); }
    } else if (!$('#player').hidden && e.key === 't') return enterStream();
    if ($('#player').hidden && e.key === 'r') return startRoulette();
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    if (!$('#player').hidden) {
      if (e.key === 'j' || e.key === 'ArrowRight') goNext();
      if (e.key === 'n' && S.roulette) rouletteNext();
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
