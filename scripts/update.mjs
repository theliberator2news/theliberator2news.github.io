#!/usr/bin/env node
// Builds data/feed.json from the sources in sources.json.
// Runs on GitHub's free servers every 30 minutes (see .github/workflows/update.yml).
// No packages to install: plain Node 20+.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = process.env.OUT_FILE || path.join(ROOT, 'data', 'feed.json');
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const REDDIT_UA = 'web:liberator-video-feed:v1.0 (personal video aggregator)';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const NOW = Date.now();
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// ---------- small helpers ----------

export function decode(s = '') {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
const stripTags = (s = '') => decode(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const clip = (s = '', n = 280) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const toISO = (v) => { const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };

// "1:02:03" / "6:38" / 398 -> seconds
export function parseClock(s) {
  if (typeof s === 'number') return s > 0 ? Math.round(s) : null;
  const m = String(s ?? '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  return m ? +(m[1] || 0) * 3600 + +m[2] * 60 + +m[3] : (/^\d+(\.\d+)?$/.test(String(s ?? '').trim()) ? Math.round(+s) || null : null);
}
// "PT1H2M3S" -> seconds
export function parseISODur(s) {
  const m = String(s || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? +(m[1] || 0) * 86400 + +(m[2] || 0) * 3600 + +(m[3] || 0) * 60 + +(m[4] || 0) : null;
}

async function get(url, { headers = {}, timeout = 20000, json = false, method = 'GET', body } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, {
      method, body, redirect: 'follow', signal: ctrl.signal,
      headers: { 'user-agent': BROWSER_UA, 'accept-language': 'en-US,en;q=0.9', ...headers },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return json ? await r.json() : await r.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'timed out' : e.message);
  } finally {
    clearTimeout(t);
  }
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

const HEALTH_WORDS = /\b(health|vaccin\w*|covid|cancer|diet|doctor|medic\w*|pharma\w*|disease|nutrition|fda|cdc|virus|heart|brain|sleep|fasting|supplement\w*|drug|hospital|autism|obesity|diabetes|food|maha|rfk)\b/i;
const AWAKE_WORDS = /\b(conscious\w*|spiritual\w*|awaken\w*|soul|meditat\w*|ufos?|uaps?|aliens?|ancient|pyramids?|atlantis|frequency|manifest\w*|third eye|starseed|ascension|near.death|afterlife|psychic|occult|prophec\w*|disclosure)\b/i;
const CONSP_WORDS = /\b(conspirac\w*|cover.?ups?|deep state|false flag|globalists?|illuminati|chemtrails?|geoengineering|mk.?ultra|new world order|nwo|great reset|agenda 2030|depopulation|bilderberg|psyops?)\b/i;
const LIBERTY_WORDS = /\b(libertarian\w*|anarch\w*|voluntar\w*|statism|statist|tyrann\w*|philosoph\w*|psycholog\w*|stoic\w*|rothbard|mises|ron paul|natural law|sovereign\w*|agoris\w*|taxation)\b/i;
const LEARN_WORDS = /\b(home.?school\w*|unschool\w*|deschool\w*|world.?school\w*|school choice|self.directed learning)\b/i;
const PREP_WORDS = /\b(prepp(er|ers|ing)|preparedness|survival\w*|permaculture|homestead\w*|off.?grid|gardening|garden|food storage|food forest|canning|seed saving|bushcraft|self.?sufficien\w*|self.?reliance|bug.?out|emp attack|grid down|stockpil\w*)\b/i;
export const guessCategory = (title = '') => (LEARN_WORDS.test(title) ? 'learning' : PREP_WORDS.test(title) ? 'selfreliance' : AWAKE_WORDS.test(title) || CONSP_WORDS.test(title) ? 'awakening' : LIBERTY_WORDS.test(title) ? 'liberty' : HEALTH_WORDS.test(title) ? 'health' : 'politics');
const normCategory = (c, title) => {
  c = String(c || '').toLowerCase();
  if (c.startsWith('pol') || c.includes('news')) return 'politics';
  if (c.startsWith('heal')) return 'health';
  if (/home|unschool|school|educat|learn/.test(c)) return 'learning';
  if (/perma|garden|prep|surviv|homestead|self.?rel|grow/.test(c)) return 'selfreliance';
  if (/awak|spirit|conscious|myster|conspir/.test(c)) return 'awakening';
  if (/libert|philos|psych|freedom|anarch|volunt/.test(c)) return 'liberty';
  if (c.startsWith('oth')) return 'other';
  return guessCategory(title);
};

// ---------- URL recognisers (shared with community links) ----------

export function parseVideoUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|mobile)\./, '');
  let m;
  if (host === 'youtu.be') return { kind: 'youtube', id: u.pathname.slice(1, 12) };
  if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
    if (u.searchParams.get('v')) return { kind: 'youtube', id: u.searchParams.get('v').slice(0, 11) };
    if ((m = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/))) return { kind: 'youtube', id: m[1] };
  }
  if (host === 'x.com' || host === 'twitter.com' || host === 'fxtwitter.com' || host === 'vxtwitter.com') {
    if ((m = u.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/))) return { kind: 'x', user: m[1], id: m[2] };
  }
  if (host === 'brighteon.com') {
    const id = u.searchParams.get('shortVideoId') || (u.pathname.match(new RegExp(`(${UUID})`, 'i')) || [])[1];
    if (id) return { kind: 'brighteon', id: id.toLowerCase() };
  }
  if (host.endsWith('tiktok.com')) {
    if ((m = u.pathname.match(/\/video\/(\d+)/))) return { kind: 'tiktok', id: m[1], user: (u.pathname.match(/^\/@([^/]+)/) || [])[1] };
    if (/^v[mt]\./.test(host) || u.pathname.startsWith('/t/')) return { kind: 'tiktok-short', url: u.href };
  }
  if (host === 'instagram.com' && (m = u.pathname.match(/^\/(?:[\w.]+\/)?(reels?|tv)\/([\w-]+)/))) return { kind: 'instagram', id: m[2] };
  if (host === 'rumble.com' && u.pathname.length > 2) return { kind: 'rumble', url: u.origin + u.pathname };
  if (host === 'streamable.com' && (m = u.pathname.match(/^\/(?:e\/)?(\w+)/))) return { kind: 'streamable', id: m[1] };
  if ((host.endsWith('reddit.com') || host === 'redd.it') && (m = u.pathname.match(/comments\/(\w+)/) || (host === 'redd.it' && u.pathname.match(/^\/(\w+)/))))
    return { kind: 'reddit', id: m[1] };
  return null;
}

// ---------- YouTube ----------

export function extractChannelId(html) {
  const pats = [
    /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/,
    /<meta itemprop="identifier" content="(UC[\w-]{22})"/,
    /"externalId":"(UC[\w-]{22})"/,
    /"browseId":"(UC[\w-]{22})"/,
  ];
  for (const p of pats) { const m = html.match(p); if (m) return m[1]; }
  return null;
}

async function resolveChannel(handle, cache) {
  if (/^UC[\w-]{22}$/.test(handle)) return handle;
  const key = handle.toLowerCase();
  if (cache[key]) return cache[key];
  const h = handle.startsWith('@') ? handle : '@' + handle;
  const html = await get(`https://www.youtube.com/${h}`, { headers: { cookie: 'SOCS=CAI; CONSENT=YES+1' } });
  const id = extractChannelId(html);
  if (!id) throw new Error('could not find channel id for ' + handle);
  cache[key] = id;
  return id;
}

export function parseYouTubeFeed(xml, src) {
  const items = [];
  const channelTitle = decode((xml.match(/<author>\s*<name>([^<]*)<\/name>/) || [])[1] || src.name || '');
  for (const entry of xml.split('<entry>').slice(1)) {
    const g = (re) => (entry.match(re) || [])[1];
    const vid = g(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    if (!vid) continue;
    const link = g(/<link rel="alternate" href="([^"]+)"/) || `https://www.youtube.com/watch?v=${vid}`;
    const title = decode(g(/<title>([\s\S]*?)<\/title>/) || '');
    items.push({
      id: 'yt:' + vid,
      platform: 'youtube',
      category: src.category,
      title,
      url: link.includes('/shorts/') ? link : `https://www.youtube.com/watch?v=${vid}`,
      embed: { type: 'youtube', id: vid },
      thumb: g(/<media:thumbnail url="([^"]+)"/) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
      source: decode(g(/<author>\s*<name>([^<]*)<\/name>/) || channelTitle),
      sourceKey: src.key,
      published: toISO(g(/<published>([^<]+)<\/published>/)),
      short: link.includes('/shorts/'),
      stats: { views: +(g(/<media:statistics views="(\d+)"/) || 0), likes: +(g(/<media:starRating count="(\d+)"/) || 0) },
      desc: clip(decode(g(/<media:description>([\s\S]*?)<\/media:description>/) || ''), 300),
      ...(src.news ? { news: true } : {}),
    });
  }
  return items;
}

// Video lengths aren't in YouTube's feed. With a free YOUTUBE_API_KEY they come from the official API;
// without one, from each new video's page (YouTube sometimes blocks this from GitHub's servers).
// Lengths are remembered between runs, so each video is looked up once.
async function addYouTubeLengths(items, state, perRun) {
  const yt = items.filter((i) => i.platform === 'youtube');
  const need = [...new Set(yt.map((i) => i.embed.id).filter((id) => !(id in state.durations)))];
  const key = process.env.YOUTUBE_API_KEY;
  let looked = 0;
  if (key) {
    for (let i = 0; i < need.length; i += 50) {
      const ids = need.slice(i, i + 50);
      try {
        const j = await get(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(',')}&key=${key}`, { json: true });
        for (const v of j.items || []) state.durations[v.id] = parseISODur(v.contentDetails?.duration) || 0;
        looked += ids.length;
      } catch (e) { console.log('YouTube API lengths failed: ' + e.message); break; }
    }
  } else {
    let fails = 0;
    await pool(need.slice(0, perRun), 4, async (id) => {
      if (fails >= 6) return; // looks blocked; try again next run
      try {
        const html = await get(`https://www.youtube.com/watch?v=${id}`, { timeout: 12000, headers: { cookie: 'SOCS=CAI; CONSENT=YES+1' } });
        const secs = +(html.match(/"lengthSeconds":"(\d+)"/) || [])[1] || parseISODur((html.match(/itemprop="duration" content="([^"]+)"/) || [])[1]);
        if (secs) { state.durations[id] = secs; looked++; } else fails++;
      } catch { fails++; }
    });
  }
  for (const it of yt) { const d = state.durations[it.embed.id]; if (d > 0) it.dur = d; }
  if (need.length) console.log(`YouTube lengths: looked up ${looked} of ${need.length} new videos${key ? ' (API key)' : ''}`);
}

async function fetchYouTube(src, state) {
  const channelId = await resolveChannel(src.handle || src.id, state.channelIds);
  src.key = 'yt:' + channelId;
  const xml = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  const items = parseYouTubeFeed(xml, src);
  if (items[0]) src.name = items[0].source;
  return items;
}

// ---------- Reddit ----------

let redditToken = null;
async function getRedditToken() {
  const { REDDIT_CLIENT_ID: id, REDDIT_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) return null;
  if (redditToken) return redditToken;
  const j = await get('https://www.reddit.com/api/v1/access_token', {
    method: 'POST', json: true, body: 'grant_type=client_credentials',
    headers: { 'user-agent': REDDIT_UA, authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
  });
  redditToken = j.access_token || null;
  return redditToken;
}

async function redditGet(pathAndQuery) {
  const token = await getRedditToken().catch(() => null);
  if (token) return get(`https://oauth.reddit.com${pathAndQuery}`, { json: true, headers: { 'user-agent': REDDIT_UA, authorization: `Bearer ${token}` } });
  const [p, q] = pathAndQuery.split('?');
  return get(`https://www.reddit.com${p}.json?${q || ''}`, { json: true, headers: { 'user-agent': REDDIT_UA } });
}

function iframeSrc(html = '') {
  const m = decode(html).match(/src="([^"]+)"/);
  return m ? m[1] : null;
}

export function redditPostToItem(d, src) {
  if (!d || d.over_18 || d.stickied || d.removed_by_category) return null;
  const post = d.crosspost_parent_list?.[0] || d;
  const rv = post.secure_media?.reddit_video || post.media?.reddit_video;
  let embed = null;
  let dur = null, vertical = false;
  if (rv && (rv.hls_url || rv.fallback_url)) {
    embed = { type: 'reddit', hls: decode(rv.hls_url || ''), mp4: decode(rv.fallback_url || ''), w: rv.width, h: rv.height };
    dur = rv.duration || null;
    vertical = rv.height > rv.width;
  } else {
    const v = parseVideoUrl(post.url_overridden_by_dest || post.url || '');
    if (v?.kind === 'youtube') embed = { type: 'youtube', id: v.id };
    else if (v?.kind === 'brighteon') embed = { type: 'brighteon', id: v.id };
    else if (v?.kind === 'streamable') embed = { type: 'iframe', src: `https://streamable.com/e/${v.id}` };
    else if (post.post_hint === 'rich:video' || post.secure_media?.oembed?.type === 'video') {
      const s = iframeSrc(post.secure_media_embed?.content || post.secure_media?.oembed?.html);
      if (s && /^https:\/\//.test(s)) embed = { type: 'iframe', src: s };
      else if (v?.kind === 'x') embed = { type: 'x', id: v.id };
    }
  }
  if (!embed) return null;
  let thumb = post.preview?.images?.[0]?.source?.url || d.preview?.images?.[0]?.source?.url || (/^https?:/.test(d.thumbnail) ? d.thumbnail : null);
  if (!thumb && embed.type === 'youtube') thumb = `https://i.ytimg.com/vi/${embed.id}/hqdefault.jpg`;
  return {
    id: 'rd:' + d.id,
    platform: 'reddit',
    category: src.category,
    title: decode(d.title),
    url: 'https://www.reddit.com' + d.permalink,
    embed,
    thumb: thumb ? decode(thumb) : null,
    source: 'r/' + d.subreddit,
    sourceKey: src.key,
    published: new Date(d.created_utc * 1000).toISOString(),
    stats: { score: d.score, comments: d.num_comments, ratio: d.upvote_ratio },
    ...(dur ? { dur } : {}),
    ...(vertical && dur && dur <= 180 ? { short: true } : {}),
  };
}

export function parseRedditListing(json, src) {
  return (json?.data?.children || []).map((c) => redditPostToItem(c.data, src)).filter(Boolean);
}

// Free fallback: PullPush, a community-run archive of new Reddit posts (Reddit itself blocks GitHub's servers).
// Vote counts in the archive are captured soon after posting, so they're left out.
async function fetchRedditArchive(src) {
  src.key = 'rd:' + src.sub.toLowerCase();
  src.name = 'r/' + src.sub;
  const j = await get(`https://api.pullpush.io/reddit/search/submission/?subreddit=${encodeURIComponent(src.sub)}&size=100&sort=desc&sort_type=created_utc`, { json: true, timeout: 45000, headers: { 'user-agent': REDDIT_UA } });
  return (j.data || []).map((d) => redditPostToItem(d, src)).filter(Boolean).map((it) => ({ ...it, stats: {}, archived: true }));
}

async function fetchReddit(src) {
  src.key = 'rd:' + src.sub.toLowerCase();
  src.name = 'r/' + src.sub;
  const json = await redditGet(`/r/${src.sub}/hot?limit=100&raw_json=1`);
  return parseRedditListing(json, src);
}

// ---------- Brighteon & BrightNews ----------

const brighteonThumb = (t) => (!t ? null : /^https?:/.test(t) ? t : `https://photos.brighteon.com/file/brighteon-thumbnails/thumbnail/${t}`);

export function parseBrighteonPage(html, src) {
  const found = new Map();
  const add = (o) => { if (o.id && o.title && !found.has(o.id)) found.set(o.id, o); };
  const isUuid = (s) => typeof s === 'string' && new RegExp(`^${UUID}$`, 'i').test(s);

  // 1) The page's embedded data (richest: thumbnails, views, dates)
  const nd = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nd) {
    try {
      const walk = (o, depth = 0) => {
        if (!o || typeof o !== 'object' || depth > 14) return;
        if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
        const id = o.videoId || o.id;
        const title = o.name || o.title;
        const videoish = 'duration' in o || 'views' in o || 'viewCount' in o || 'channelName' in o || 'channel' in o || 'videoId' in o;
        if (isUuid(id) && typeof title === 'string' && videoish) {
          add({
            id: id.toLowerCase(), title,
            thumb: brighteonThumb(typeof o.thumbnail === 'string' ? o.thumbnail : o.thumbnail?.url || o.thumbnailUrl),
            views: +(o.views ?? o.viewCount ?? 0) || 0,
            published: toISO(o.createdAt || o.publishedAt || o.createdDate || o.publishDate),
            channel: o.channelName || o.channel?.name || o.channel?.displayName || o.channel?.shortUrl || null,
            dur: parseClock(o.duration),
            short: !!(o.isShort || o.isShortVideo || o.type === 'SHORT'),
          });
        }
        for (const v of Object.values(o)) walk(v, depth + 1);
      };
      walk(JSON.parse(nd[1]));
    } catch { /* fall through to links */ }
  }

  // 2) Plain links on the page
  const re = new RegExp(`<a[^>]+href="(?:https://(?:www\\.)?brighteon\\.com)?/(?:shorts\\?shortVideoId=)?(${UUID})"[^>]*>([\\s\\S]*?)</a>`, 'gi');
  const titles = new Map(), durs = new Map(), shorts = new Set();
  let m;
  while ((m = re.exec(html))) {
    const id = m[1].toLowerCase();
    if (m[0].includes('shortVideoId')) shorts.add(id);
    const titleAttr = (m[0].match(/title="([^"]+)"/) || [])[1];
    const text = stripTags(m[2]) || decode(titleAttr || '');
    if (!text || /views?\s*•/i.test(text)) continue;
    const clock = (text.match(/(?:^|\s)((?:\d+:)?\d{1,2}:\d{2})$/) || [])[1];
    if (/^(\d+:)?\d{1,2}:\d{2}$/.test(text)) { durs.set(id, parseClock(text)); continue; }
    if (clock && !durs.has(id)) durs.set(id, parseClock(clock));
    const clean = clock ? text.slice(0, -clock.length).trim() : text;
    if (clean && (!titles.has(id) || clean.length > titles.get(id).length)) titles.set(id, clean);
  }
  for (const v of found.values()) { v.dur ||= durs.get(v.id) || null; v.short ||= shorts.has(v.id); }
  for (const [id, title] of titles) add({ id, title, dur: durs.get(id) || null, short: shorts.has(id) });

  return [...found.values()].map((v) => brighteonItem(v, src));
}

function brighteonItem(v, src) {
  return {
    id: 'bt:' + v.id,
    platform: 'brighteon',
    category: src.category === 'auto' ? guessCategory(v.title) : src.category,
    title: v.title,
    url: `https://www.brighteon.com/${v.id}`,
    embed: { type: 'brighteon', id: v.id },
    thumb: v.thumb || null,
    source: v.channel || src.label || 'Brighteon',
    sourceKey: src.key,
    published: v.published || null,
    stats: v.views ? { views: v.views } : {},
    ...(v.dur ? { dur: v.dur } : {}),
    ...(v.short ? { short: true } : {}),
  };
}

async function fetchBrighteon(src) {
  src.key = 'bt:' + src.url.replace(/^https?:\/\/(www\.)?brighteon\.com\//, '').replace(/\W+/g, '-');
  src.name = src.label || 'Brighteon';
  const html = await get(src.url);
  return parseBrighteonPage(html, src);
}

const BN_SECTION = { health: 'health', food: 'health', finance: 'politics', usa: 'politics', international: 'politics', intl: 'politics', tech: 'other', energy: 'other', science: 'other' };

export function parseBrightNews(html, src) {
  const items = [];
  const seen = new Set();
  let section = null;
  const re = /Top Trends in\s+([A-Za-z.]+)|All News Sources|<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) { section = BN_SECTION[m[1].toLowerCase().replace('.', '')] || null; continue; }
    if (!m[2] && !m[3]) { section = null; continue; }
    const v = parseVideoUrl(decode(m[2]));
    if (!v || (v.kind !== 'brighteon' && v.kind !== 'youtube')) continue;
    let text = stripTags(m[3]);
    const date = (text.match(/(\d{1,2}\/\d{1,2}\/\d{4})\s*$/) || [])[1];
    text = text.replace(/\s*[\w.-]+\.(com|ai|org|net|news)\s*\d{1,2}\/\d{1,2}\/\d{4}\s*$/i, '').replace(/\s*\d{1,2}\/\d{1,2}\/\d{4}\s*$/, '').trim();
    if (!text) continue;
    const key = v.kind + v.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const category = section || guessCategory(text);
    if (v.kind === 'brighteon') {
      const it = brighteonItem({ id: v.id, title: text, published: date ? toISO(date) : null }, { ...src, category });
      it.source = 'BrightNews pick';
      it.news = true;
      it.pick = true;
      items.push(it);
    } else {
      items.push({
        id: 'yt:' + v.id, platform: 'youtube', category, title: text,
        url: `https://www.youtube.com/watch?v=${v.id}`, embed: { type: 'youtube', id: v.id },
        thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, source: 'BrightNews pick', sourceKey: src.key, news: true,
        published: date ? toISO(date) : null, stats: {}, pick: true,
      });
    }
  }
  return items;
}

async function fetchBrightNews(src) {
  src.key = 'bn:brightnews';
  src.name = 'BrightNews.ai picks';
  src.category = 'auto';
  const html = await get(src.url);
  return parseBrightNews(html, src);
}

export function readOg(html) {
  const og = (p) => decode((html.match(new RegExp(`<meta[^>]+property="og:${p}"[^>]+content="([^"]*)"`, 'i')) || html.match(new RegExp(`<meta[^>]+content="([^"]*)"[^>]+property="og:${p}"`, 'i')) || [])[1] || '');
  return { title: og('title'), image: og('image'), desc: og('description') };
}

// Fill in missing Brighteon thumbnails from each video's own page (cached between runs).
async function enrichBrighteon(items, state) {
  const need = items.filter((i) => i.platform === 'brighteon' && !i.thumb).slice(0, 60);
  await pool(need, 4, async (it) => {
    const vid = it.embed.id;
    if (state.thumbs[vid]) { it.thumb = state.thumbs[vid]; return; }
    try {
      const og = readOg(await get(it.url, { timeout: 12000 }));
      if (og.image) it.thumb = state.thumbs[vid] = og.image;
    } catch { /* keep placeholder */ }
  });
}

// ---------- Community links (Google Form -> Google Sheet CSV) ----------

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export const xToken = (id) => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');

export function tweetToItem(j, url) {
  if (!j || j.__typename === 'TweetTombstone' || j.possibly_sensitive) return { reject: 'sensitive or unavailable' };
  const media = (j.mediaDetails || []).find((m) => m.type === 'video' || m.type === 'animated_gif');
  if (!media && !j.video) return { reject: 'no video in this post' };
  const text = decode((j.text || '').replace(/https:\/\/t\.co\/\w+/g, '')).trim();
  const vi = media?.video_info || {};
  const ar = vi.aspect_ratio || [media?.original_info?.width, media?.original_info?.height];
  const dur = vi.duration_millis ? Math.round(vi.duration_millis / 1000) : (j.video?.durationMs ? Math.round(j.video.durationMs / 1000) : null);
  const vertical = ar && ar[1] > ar[0];
  return {
    item: {
      ...(dur ? { dur } : {}),
      ...(vertical && dur && dur <= 180 ? { short: true } : {}),
      id: 'x:' + j.id_str,
      platform: 'x',
      title: clip(text || `Video from @${j.user?.screen_name}`, 160),
      url,
      embed: { type: 'x', id: j.id_str },
      thumb: media?.media_url_https || j.video?.poster || null,
      source: '@' + (j.user?.screen_name || 'unknown'),
      account: (j.user?.screen_name || '').toLowerCase(),
      published: toISO(j.created_at),
      stats: { likes: j.favorite_count || 0, comments: j.conversation_count || 0 },
    },
  };
}

async function finalUrl(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try { const r = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'user-agent': BROWSER_UA } }); return r.url; }
  finally { clearTimeout(t); }
}

async function checkCommunityLink(url, v, state, note = '') {
  if (v.kind === 'tiktok-short') {
    const real = parseVideoUrl(await finalUrl(v.url));
    if (real?.kind !== 'tiktok') return { reject: 'could not open this TikTok short link' };
    v = real;
  }
  if (v.kind === 'tiktok') {
    const page = `https://www.tiktok.com/@${v.user || 'x'}/video/${v.id}`;
    let o = {};
    try { o = await get(`https://www.tiktok.com/oembed?url=${encodeURIComponent(page)}`, { json: true }); } catch { /* still embeddable */ }
    return { item: { id: 'tt:' + v.id, platform: 'tiktok', title: clip(o.title || note || `TikTok by @${o.author_unique_id || v.user || 'unknown'}`, 160), url: page, embed: { type: 'tiktok', id: v.id }, thumb: o.thumbnail_url || null, source: '@' + (o.author_unique_id || v.user || 'tiktok'), account: (o.author_unique_id || v.user || '').toLowerCase(), published: null, stats: {}, short: true } };
  }
  if (v.kind === 'instagram') {
    return { item: { id: 'ig:' + v.id, platform: 'instagram', title: clip(note || 'Instagram reel', 160), url: `https://www.instagram.com/reel/${v.id}/`, embed: { type: 'instagram', id: v.id }, thumb: null, source: 'Instagram', account: '', published: null, stats: {}, short: true } };
  }
  if (v.kind === 'x') {
    const j = await get(`https://cdn.syndication.twimg.com/tweet-result?id=${v.id}&lang=en&token=${xToken(v.id)}`, { json: true });
    return tweetToItem(j, `https://x.com/${j.user?.screen_name || v.user}/status/${v.id}`);
  }
  if (v.kind === 'youtube') {
    const o = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + v.id)}`, { json: true });
    return { item: { id: 'yt:' + v.id, platform: 'youtube', title: o.title, url: `https://www.youtube.com/watch?v=${v.id}`, embed: { type: 'youtube', id: v.id }, thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, source: o.author_name, account: (o.author_name || '').toLowerCase(), published: null, stats: {} } };
  }
  if (v.kind === 'rumble') {
    const o = await get(`https://rumble.com/api/Media/oembed.json?url=${encodeURIComponent(v.url)}`, { json: true });
    const src = iframeSrc(o.html);
    if (!src) return { reject: 'rumble video not embeddable' };
    return { item: { id: 'rb:' + src.split('/embed/')[1]?.replace(/\W/g, ''), platform: 'rumble', title: o.title, url: v.url, embed: { type: 'iframe', src }, thumb: o.thumbnail_url || null, source: o.author_name || 'Rumble', account: (o.author_name || '').toLowerCase(), published: null, stats: {}, ...(o.duration ? { dur: Math.round(o.duration) } : {}) } };
  }
  if (v.kind === 'brighteon') {
    const og = readOg(await get(`https://www.brighteon.com/${v.id}`));
    if (og.image) state.thumbs[v.id] = og.image;
    return { item: { ...brighteonItem({ id: v.id, title: og.title || 'Brighteon video', thumb: og.image }, { category: 'politics' }), account: '' } };
  }
  if (v.kind === 'streamable') {
    return { item: { id: 'st:' + v.id, platform: 'streamable', title: 'Streamable video', url, embed: { type: 'iframe', src: `https://streamable.com/e/${v.id}` }, thumb: null, source: 'Streamable', account: '', published: null, stats: {} } };
  }
  if (v.kind === 'reddit') {
    const j = await redditGet(`/comments/${v.id}?raw_json=1&limit=1`);
    const d = j?.[0]?.data?.children?.[0]?.data;
    if (d?.over_18) return { reject: 'marked NSFW' };
    const it = redditPostToItem(d, { category: 'politics', key: 'community' });
    return it ? { item: { ...it, account: (d.author || '').toLowerCase() } } : { reject: 'no video in this post' };
  }
  return { reject: 'unsupported link' };
}

async function fetchCommunity(cfg, mod, state, report) {
  if (!cfg?.sheetCsvUrl) return [];
  const rows = parseCSV(await get(cfg.sheetCsvUrl));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.toLowerCase());
  const col = (re, fallback) => { const i = head.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
  const cLink = col(/link|url/, 1), cCat = col(/categor|topic/, -1), cNote = col(/note|why|comment|describe/, -1);
  const blockedLinks = new Set(mod.blockedLinks.map((s) => s.trim().toLowerCase()));
  const approved = new Set(mod.approvedLinks.map((s) => s.trim().toLowerCase()));
  const blockedAccounts = new Set(mod.blockedAccounts.map((s) => s.replace(/^@/, '').trim().toLowerCase()));
  const badWords = new RegExp(`\\b(${mod.blockedWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  const cutoff = NOW - (cfg.keepDays || 30) * DAY;

  const subs = rows.slice(1).slice(-400).map((r) => ({ when: Date.parse(r[0]) || NOW, url: (r[cLink] || '').trim(), cat: cCat >= 0 ? r[cCat] : '', note: cNote >= 0 ? (r[cNote] || '').trim() : '' }))
    .filter((s) => s.url && s.when >= cutoff);

  const out = [];
  const done = new Set();
  await pool(subs.reverse(), 4, async (s) => {
    const v = parseVideoUrl(s.url);
    const key = s.url.toLowerCase();
    if (!v) { report.push({ url: s.url, result: 'not a supported video link' }); return; }
    const vkey = v.kind + ':' + (v.id || v.url);
    if (done.has(vkey)) return;
    done.add(vkey);
    if (blockedLinks.has(key) || blockedLinks.has(vkey.toLowerCase())) return;
    if (mod.requireApproval && !approved.has(key) && !approved.has(vkey.toLowerCase())) { report.push({ url: s.url, result: 'waiting for approval' }); return; }

    let res = state.community[vkey];
    const stale = !res || (res.reject && NOW - res.checkedAt > 6 * HOUR) || (res.item && NOW - res.checkedAt > 3 * DAY);
    if (stale) {
      try { res = { ...(await checkCommunityLink(s.url, v, state, s.note)), checkedAt: NOW }; }
      catch (e) { res = { reject: v.kind === 'reddit' ? 'Reddit blocks automatic checks; share the original video link instead' : 'could not check: ' + e.message, checkedAt: NOW }; }
      state.community[vkey] = res;
    }
    if (res.reject) { report.push({ url: s.url, result: res.reject }); return; }
    const it = { ...res.item };
    if (blockedAccounts.has(it.account)) return;
    if (badWords.test(`${it.title} ${s.note}`)) { report.push({ url: s.url, result: 'blocked words' }); return; }
    it.category = normCategory(s.cat, it.title);
    it.community = true;
    it.sharedAt = new Date(s.when).toISOString();
    it.published = it.published || it.sharedAt;
    it.sourceKey = 'community';
    if (s.note) it.note = clip(s.note, 200);
    delete it.account;
    out.push(it);
    report.push({ url: s.url, result: 'published' });
  });
  return out;
}

// ---------- ranking ----------

export function rank(items) {
  const hours = (it) => Math.max(0.5, (NOW - Date.parse(it.published || it.firstSeen || NOW)) / HOUR);
  const velocity = (it) => {
    const s = it.stats || {};
    if (it.platform === 'reddit') return ((s.score || 0) + 2 * (s.comments || 0)) / hours(it);
    if (it.platform === 'x') return ((s.likes || 0) + 3 * (s.comments || 0)) / hours(it);
    return (s.views || 0) / hours(it);
  };
  const byPlatform = {};
  for (const it of items) (byPlatform[it.platform] ||= []).push(it);
  for (const list of Object.values(byPlatform)) {
    const sorted = list.map((it) => [it, velocity(it)]).sort((a, b) => a[1] - b[1]);
    sorted.forEach(([it, v], i) => { it._pct = v > 0 ? (i + 1) / sorted.length : 0; });
  }
  for (const it of items) {
    const fresh = 1 / (1 + hours(it) / 12);
    let hot = it._pct * 0.75 + fresh * 0.25;
    if (it.pick) hot = Math.max(hot, 0.55 + fresh * 0.3);
    if (it.community) hot = Math.max(hot, 0.5 + fresh * 0.4);
    it.hot = Math.round(hot * 1000) / 1000;

    const s = it.stats || {};
    let c = 0;
    if (it.platform === 'reddit' && (s.comments || 0) >= 15) {
      const split = 1 - Math.min(1, Math.abs((s.ratio ?? 1) - 0.5) * 2); // 1 when votes are split 50/50
      const talk = Math.min(3, (s.comments || 0) / ((s.score || 0) + 1));
      c = Math.log10(1 + s.comments) * (0.6 * split + 0.4 * Math.min(1, talk / 1.5));
    } else if (it.platform === 'youtube' && (s.views || 0) > 20000) {
      const likeRate = (s.likes || 0) / s.views; // unusually few likes per view hints at a divisive video
      c = Math.log10(s.views) * Math.max(0, 0.03 - likeRate) / 0.03 * 0.5;
    }
    it.heat = Math.round(c * 1000) / 1000;
    delete it._pct;
  }
  return items;
}

// ---------- main ----------

async function loadPrevious() {
  const url = process.env.PREVIOUS_FEED_URL;
  try {
    if (url) return await get(url, { json: true, headers: { 'cache-control': 'no-cache' } });
    return JSON.parse(await fs.readFile(OUT_FILE, 'utf8'));
  } catch { return null; }
}

export async function main() {
  const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'sources.json'), 'utf8'));
  const mod = JSON.parse(await fs.readFile(path.join(ROOT, 'moderation.json'), 'utf8'));
  const settings = { keepDays: 7, maxItems: 900, communityKeepDays: 30, ...(cfg.settings || {}) };
  const prev = await loadPrevious();
  const state = {
    channelIds: prev?.state?.channelIds || {},
    thumbs: prev?.state?.thumbs || {},
    community: prev?.state?.community || {},
    durations: prev?.state?.durations || {},
  };
  const redditMode = settings.redditMode || 'archive';
  const redditInBrowser = redditMode === 'browser';
  const redditRun = redditMode === 'server' ? fetchReddit : fetchRedditArchive;

  const jobs = [
    ...(cfg.youtube || []).map((s) => ({ ...s, platform: 'youtube', run: fetchYouTube })),
    ...(cfg.brighteon || []).map((s) => ({ ...s, platform: 'brighteon', run: fetchBrighteon })),
    ...(cfg.brightnews?.enabled ? [{ ...cfg.brightnews, platform: 'brighteon', run: fetchBrightNews }] : []),
  ];

  // Reddit (archive): PullPush rate-limits hard, so check a few subreddits per run, one at a time,
  // and keep the earlier videos for the rest. Every subreddit gets checked every couple of hours.
  const allSubs = redditInBrowser ? [] : (cfg.reddit || []);
  const perRun = redditMode === 'archive' ? Math.max(1, settings.redditPerRun || 4) : allSubs.length;
  const slot = Math.floor(NOW / (30 * 60e3));
  const pickIdx = new Set(Array.from({ length: Math.min(perRun, allSubs.length) }, (_, k) => (slot * perRun + k) % allSubs.length));
  const redditJobs = allSubs.filter((_, i) => pickIdx.has(i)).map((s) => ({ ...s, platform: 'reddit', run: redditRun }));
  const redditSkipped = allSubs.filter((_, i) => !pickIdx.has(i));
  const prevSources = new Map((prev?.sources || []).map((s) => [s.key, s]));

  const sourceReport = [];
  const runOne = async (src, tries = 1) => {
    const label = src.handle || src.name || src.id || src.sub || src.label || src.url;
    try {
      let items;
      for (let t = 0; ; t++) {
        try { items = await src.run(src, state); break; }
        catch (e) { if (t + 1 >= tries) throw e; await new Promise((r) => setTimeout(r, 8000)); }
      }
      sourceReport.push({ key: src.key, name: src.name || label, platform: src.platform, category: src.category, ok: true, count: items.length, ...(src.news ? { news: true } : {}) });
      console.log(`ok   ${String(items.length).padStart(3)}  ${src.platform}  ${label}`);
      return items;
    } catch (e) {
      sourceReport.push({ key: src.key || label, name: src.name || label, platform: src.platform, category: src.category, ok: false, error: e.message, count: 0 });
      console.log(`FAIL      ${src.platform}  ${label}: ${e.message}`);
      return [];
    }
  };
  const results = await pool(jobs, 6, (src) => runOne(src));
  for (const src of redditJobs) { // one at a time, with a pause between
    results.push(await runOne(src, 2));
    await new Promise((r) => setTimeout(r, 4000));
  }
  for (const r of redditSkipped) {
    const key = 'rd:' + r.sub.toLowerCase();
    const before = prevSources.get(key);
    sourceReport.push({ ...(before || { key, name: 'r/' + r.sub, platform: 'reddit', category: r.category, ok: true, count: 0 }), category: r.category, waiting: true });
  }

  const communityReport = [];
  let community = [];
  try { community = await fetchCommunity({ ...(cfg.community || {}), keepDays: settings.communityKeepDays }, mod, state, communityReport); }
  catch (e) { console.log('FAIL community sheet: ' + e.message); communityReport.push({ url: '(sheet)', result: 'could not read sheet: ' + e.message }); }

  // Merge: community entries win; then fresh items; then keep earlier items from sources that failed this time.
  const badWords = new RegExp(`\\b(${mod.blockedWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  const byId = new Map();
  const prevById = new Map((prev?.items || []).map((i) => [i.id, i]));
  for (const it of [...community, ...results.flat()]) {
    if (!it || !it.title || badWords.test(it.title)) continue;
    const existing = byId.get(it.id);
    if (existing) { // same video from two places: keep the richer copy, remember both flags
      existing.thumb ||= it.thumb;
      existing.pick ||= it.pick;
      existing.short ||= it.short;
      existing.dur ||= it.dur;
      if (!Object.keys(existing.stats || {}).length) existing.stats = it.stats;
      if (existing.community && it.sourceKey) existing.alsoFrom = it.source;
      if (!existing.published && it.published) existing.published = it.published;
      continue;
    }
    const before = prevById.get(it.id);
    it.firstSeen = before?.firstSeen || new Date(NOW).toISOString();
    byId.set(it.id, it);
  }
  const failed = new Set(sourceReport.filter((s) => !s.ok || s.waiting).map((s) => s.key));
  for (const old of prev?.items || []) {
    if (!byId.has(old.id) && failed.has(old.sourceKey)) byId.set(old.id, old);
  }

  await enrichBrighteon([...byId.values()], state);

  const keepFrom = NOW - settings.keepDays * DAY;
  let items = [...byId.values()].filter((it) => {
    const t = Date.parse(it.published || it.firstSeen);
    return it.community ? t >= NOW - settings.communityKeepDays * DAY : t >= keepFrom;
  });
  for (const it of items) if (!it.published) it.published = it.firstSeen;
  await addYouTubeLengths(items, state, settings.youtubeLengthsPerRun || 80);
  rank(items);
  items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  if (items.length > settings.maxItems) {
    const comm = items.filter((i) => i.community);
    items = [...comm, ...items.filter((i) => !i.community).slice(0, settings.maxItems - comm.length)];
  }

  // prune caches
  const liveBt = new Set(items.filter((i) => i.platform === 'brighteon').map((i) => i.embed.id));
  for (const k of Object.keys(state.thumbs)) if (!liveBt.has(k)) delete state.thumbs[k];
  for (const [k, v] of Object.entries(state.community)) if (NOW - v.checkedAt > 40 * DAY) delete state.community[k];
  const liveYt = new Set(items.filter((i) => i.platform === 'youtube').map((i) => i.embed.id));
  for (const k of Object.keys(state.durations)) if (!liveYt.has(k)) delete state.durations[k];

  const feed = {
    generatedAt: new Date(NOW).toISOString(),
    site: cfg.site || {},
    community: { formUrl: cfg.community?.formUrl || '', formLinkField: cfg.community?.formLinkField || '', formCategoryField: cfg.community?.formCategoryField || '' },
    counts: { total: items.length, sourcesOk: sourceReport.filter((s) => s.ok).length, sourcesFailed: sourceReport.filter((s) => !s.ok).length },
    sources: sourceReport.sort((a, b) => a.platform.localeCompare(b.platform) || String(a.name).localeCompare(String(b.name))),
    communityLog: communityReport.slice(0, 100),
    explore: cfg.explore || [],
    subreddits: [...new Map([...(cfg.reddit || []), ...(cfg.exploreSubreddits || [])].map((r) => [r.sub.toLowerCase(), { sub: r.sub }])).values()],
    reddit: redditInBrowser ? (cfg.reddit || []).map((r) => ({ sub: r.sub, category: r.category })) : [],
    items,
    state,
  };
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(feed));
  console.log(`\nWrote ${items.length} videos (${community.length} community) from ${feed.counts.sourcesOk} sources; ${failed.size} failed.`);
  return feed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
