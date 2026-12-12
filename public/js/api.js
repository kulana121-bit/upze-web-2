// GitHub Pages edition: no local server, so the catalogue calls go browser-direct —
// JioSaavn via a public CORS mirror, YouTube via a public Invidious instance with
// public Piped instances as fallback when Invidious is down or slow.
// Same return shapes as server.js /api/*, so the rest of the app is unchanged.
// (The original server.js + lib/ are still in the repo for local use.)
import { settings } from './store.js?v=19';

const SAAVN = ['https://saavnx.vercel.app/api', 'https://saavn.sumit.co/api', 'https://jiosaavn-api-privatecvc2.vercel.app'];
const YT = 'https://yt.chocolatemoo53.com';
const PIPED = ['https://pipedapi.ducks.party', 'https://api.piped.private.coffee'];
const _cache = new Map();
const _inflight = new Map();
async function cached(key, ttl, fn) {
  const hit = _cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  // Share one in-flight request: audio + video resolving together must not
  // fetch the same backend twice.
  if (_inflight.has(key)) return _inflight.get(key);
  const p = (async () => {
    const v = await fn();
    _cache.set(key, { at: Date.now(), v });
    if (_cache.size > 80) _cache.delete(_cache.keys().next().value);
    return v;
  })();
  _inflight.set(key, p);
  try { return await p; } finally { _inflight.delete(key); }
}
const dec = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
async function getJson(url, timeoutMs, outerSignal) {
  const ctl = (timeoutMs || outerSignal) ? new AbortController() : null;
  const timer = ctl && timeoutMs ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  const onAbort = () => ctl?.abort();
  if (outerSignal) { if (outerSignal.aborted) ctl?.abort(); else outerSignal.addEventListener('abort', onAbort, { once: true }); }
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl?.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { if (timer) clearTimeout(timer); if (outerSignal) outerSignal.removeEventListener('abort', onAbort); }
}
async function saavn(path) {
  let err;
  for (const b of SAAVN) { try { const d = await getJson(b + path); return d.data ?? d; } catch (e) { err = e; } }
  throw err || new Error('JioSaavn unavailable');
}
// YouTube backends: Invidious first (short timeout), then the Piped instances in
// order. Whichever backend last worked for a job (search / streams / suggest) is
// tried first for ~5 minutes, so a dead Invidious doesn't tax every tap with a
// timeout; once that expires Invidious is probed first again.
const YT_BACKENDS = [{ id: 'invidious', base: YT }, ...PIPED.map((base) => ({ id: base, base }))];
const isPiped = (b) => b.id !== 'invidious';
const _ytWorking = new Map();
function ytOrder(kind) {
  const hit = _ytWorking.get(kind);
  if (!hit || Date.now() - hit.at > 5 * 60e3) return YT_BACKENDS;
  const first = YT_BACKENDS.find((b) => b.id === hit.id);
  return first ? [first, ...YT_BACKENDS.filter((b) => b !== first)] : YT_BACKENDS;
}
async function ytTry(kind, fn) {
  let err;
  for (const b of ytOrder(kind)) {
    try {
      const v = await fn(b);
      _ytWorking.set(kind, { id: b.id, at: Date.now() });
      return v;
    } catch (e) { err = e; }
  }
  throw err || new Error('YouTube unavailable');
}
const normKey = (t) => (t.title + '|' + (t.artist || '')).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
const dedupe = (list) => { const seen = new Set(); return (list || []).filter((t) => { if (!t) return false; const k = normKey(t); if (seen.has(k)) return false; seen.add(k); return true; }); };
const OFFICIAL = /t-series|zee music|sony music|yrf|tips official|saregama|venus|panorama|eros now|speed records|desi music|white hill|aditya music|lahari|think music|junglee|times music|gaana|jio|voot|colors|star/i;
const SPAM = /mashup|jukebox|non ?stop|back to back|new song 20\d\d|full album|all songs|top \d+|best of|collection|status|ringtone|slowed|reverb|8d audio|bass boosted|nightcore/i;
const bestImg = (image) => {
  if (!Array.isArray(image)) return image || '';
  const sorted = [...image].sort((a, b) => parseInt(b.quality) - parseInt(a.quality));
  return sorted[0]?.url || sorted[0]?.link || '';
};
function jsTrack(s) {
  if (!s?.id) return null;
  // Mirrors differ: saavnx/sumit use artists.primary + image/downloadUrl[].url;
  // privatecvc2 uses primaryArtists string + [].link. Handle both.
  let primary = s.artists?.primary || [];
  if (!primary.length && (s.primaryArtists || s.singers)) {
    const names = String(s.primaryArtists || s.singers).split(',').map((x) => x.trim()).filter(Boolean);
    const ids = String(s.primaryArtistsId || '').split(',').map((x) => x.trim());
    primary = names.map((name, i) => ({ id: ids[i] || null, name }));
  }
  const urls = (s.downloadUrl || []).map((u) => ({ q: parseInt(u.quality) || 0, url: u.url || u.link })).filter((u) => u.url);
  return {
    id: 'js:' + s.id, kind: 'song', src: 'js', title: dec(s.name || s.title),
    artist: primary.map((a) => dec(a.name)).join(', '),
    artists: primary.map((a) => ({ id: a.id ? 'js:ar:' + a.id : null, name: dec(a.name) })),
    album: dec(typeof s.album === 'string' ? s.album : s.album?.name || ''), albumId: s.album?.id ? 'js:al:' + s.album.id : null,
    duration: +s.duration || 0, art: bestImg(s.image), explicit: !!s.explicitContent,
    year: s.year || '', hq: urls.some((u) => u.q >= 320),
    urls,
  };
}
const jsColl = (kind, prefix) => (o) => o?.id ? {
  id: prefix + o.id, kind, title: dec(o.name || o.title),
  subtitle: dec(o.description || o.subtitle || o.primaryArtists || (o.artists?.primary || []).map((a) => a.name).join(', ') || ''),
  art: bestImg(o.image),
} : null;
function ytTrack(v) {
  if (!v?.videoId) return null;
  return {
    id: 'yt:' + v.videoId, kind: 'song', src: 'yt', videoId: v.videoId,
    title: dec(v.title), artist: dec(v.author || 'YouTube'),
    artists: [{ id: null, name: dec(v.author || 'YouTube') }],
    album: '', albumId: null, duration: v.lengthSeconds || 0,
    art: 'https://i.ytimg.com/vi/' + v.videoId + '/hqdefault.jpg',
  };
}
async function jsSearch(q) {
  const [songs, albums, playlists, artists] = await Promise.allSettled([
    saavn('/search/songs?query=' + encodeURIComponent(q) + '&limit=25'),
    saavn('/search/albums?query=' + encodeURIComponent(q) + '&limit=8'),
    saavn('/search/playlists?query=' + encodeURIComponent(q) + '&limit=8'),
    saavn('/search/artists?query=' + encodeURIComponent(q) + '&limit=6'),
  ]);
  const pick = (r, fn) => r.status === 'fulfilled' ? (r.value.results || []).map(fn).filter(Boolean) : [];
  return {
    songs: dedupe(pick(songs, jsTrack)), albums: dedupe(pick(albums, jsColl('album', 'js:al:'))),
    playlists: dedupe(pick(playlists, jsColl('playlist', 'js:pl:'))),
    artists: dedupe(pick(artists, jsColl('artist', 'js:ar:'))).filter((x) => !/\b1 songs?\b/i.test(x.subtitle || '')),
  };
}
// Piped items ({url:'/watch?v=ID', title, uploaderName, duration}) map onto the
// same yt track shape as Invidious results.
function pipedTrack(v) {
  const m = String(v?.url || '').match(/[?&]v=([\w-]{6,})/);
  if (!m) return null;
  return ytTrack({ videoId: m[1], title: v.title, author: v.uploaderName, lengthSeconds: v.duration || 0 });
}
async function ytSearch(q) {
  const songs = await ytTry('search', async (b) => {
    let tracks;
    if (isPiped(b)) {
      const d = await getJson(b.base + '/search?q=' + encodeURIComponent(q + ' song') + '&filter=videos', 9000);
      tracks = (d.items || []).map(pipedTrack);
    } else {
      const d = await getJson(b.base + '/api/v1/search?q=' + encodeURIComponent(q + ' song') + '&type=video', 6000);
      tracks = (Array.isArray(d) ? d : []).map(ytTrack);
    }
    const out = dedupe(tracks.filter(Boolean)
      .filter((t) => t.duration > 60 && t.duration < 600 && !SPAM.test(t.title))
      .sort((x, y) => (OFFICIAL.test(y.artist) ? 1 : 0) - (OFFICIAL.test(x.artist) ? 1 : 0))).slice(0, 20);
    if (!out.length) throw new Error('No YouTube results');
    return out;
  });
  return { songs, albums: [], playlists: [], artists: [], videos: [], top: songs[0] || null };
}
export async function search(q, src) { return cached('s:' + src + ':' + q.toLowerCase(), 5 * 60e3, () => searchRaw(q, src)); }
async function searchRaw(q, src) {
  const [a, b] = await Promise.allSettled([
    src === 'js' ? null : ytSearch(q),
    src === 'yt' ? null : jsSearch(q),
  ]);
  const y = a.status === 'fulfilled' ? a.value : null;
  const j = b.status === 'fulfilled' ? b.value : null;
  if (!y && !j) throw new Error('Both sources failed. Check your internet connection.');
  return { yt: y, js: j, errors: [a, b].filter((r) => r.status === 'rejected').map((r) => r.reason.message) };
}
export async function suggest(q) {
  try {
    const [songs, artists] = await Promise.allSettled([
      saavn('/search/songs?query=' + encodeURIComponent(q) + '&limit=8'),
      saavn('/search/artists?query=' + encodeURIComponent(q) + '&limit=4'),
    ]);
    const names = [];
    if (artists.status === 'fulfilled') for (const x of artists.value.results || []) names.push(dec(x.name));
    if (songs.status === 'fulfilled') for (const s of songs.value.results || []) {
      names.push(dec(s.name));
      const ar = s.artists?.primary?.[0]?.name; if (ar) names.push(dec(s.name) + ' ' + dec(ar));
    }
    const ql = q.toLowerCase();
    const out = [...new Set(names)].sort((x, y) => (y.toLowerCase().includes(ql) ? 1 : 0) - (x.toLowerCase().includes(ql) ? 1 : 0)).slice(0, 6);
    if (out.length < 4) {
      // JioSaavn came up short: top up with YouTube suggestions (Invidious, else Piped).
      const extra = await ytTry('suggest', async (b) => {
        const d = isPiped(b)
          ? await getJson(b.base + '/suggestions?query=' + encodeURIComponent(q), 5000)
          : (await getJson(b.base + '/api/v1/search/suggestions?q=' + encodeURIComponent(q), 4000)).suggestions;
        const list = (Array.isArray(d) ? d : []).filter((s) => typeof s === 'string' && s);
        if (!list.length) throw new Error('No suggestions');
        return list;
      }).catch(() => []);
      for (const s of extra) {
        if (out.length >= 6) break;
        if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
      }
    }
    return out;
  } catch { return []; }
}
async function jsShelves() {
  const defs = [
    ['Trending in India', async () => { const d = await saavn('/playlists?id=47599074&limit=20'); return (d.songs || []).map(jsTrack); }],
    ['New releases', async () => (await saavn('/search/songs?query=' + encodeURIComponent('new hindi songs') + '&limit=20')).results.map(jsTrack)],
    ['Arijit Singh hits', async () => (await saavn('/search/songs?query=' + encodeURIComponent('arijit singh hits') + '&limit=20')).results.map(jsTrack)],
    ['Top playlists', async () => (await saavn('/search/playlists?query=' + encodeURIComponent('trending hindi') + '&limit=12')).results.map(jsColl('playlist', 'js:pl:'))],
  ];
  const out = await Promise.allSettled(defs.map(async ([title, fn]) => ({ title, src: 'js', items: dedupe((await fn()).filter(Boolean)) })));
  return out.filter((r) => r.status === 'fulfilled' && r.value.items.length).map((r) => r.value);
}
async function ytShelves() {
  const defs = [
    ['Trending on YouTube', 'trending hindi songs'],
    ['New Bollywood', 'new bollywood song'],
    ['Romantic hits', 'romantic hindi songs'],
  ];
  const out = await Promise.allSettled(defs.map(async ([title, q]) => ({
    title, src: 'yt', items: dedupe((await ytSearch(q)).songs),
  })));
  return out.filter((r) => r.status === 'fulfilled' && r.value.items.length).map((r) => r.value);
}
export async function home(src) {
  return cached('h:' + src, 10 * 60e3, async () => ({ shelves: src === 'js' ? await jsShelves() : await ytShelves() }));
}
const MOODS = ['Romance', 'Party', 'Workout', 'Chill', 'Sad', 'Devotional', 'Punjabi', '90s', 'Lo-fi', 'Focus']
  .map((t) => ({ id: 'yt:mood:' + encodeURIComponent(t), kind: 'mood', title: t, art: '' }));
export async function explore() { return cached('explore', 10 * 60e3, exploreRaw); }
async function exploreRaw() {
  const [ex, ch, jh] = await Promise.allSettled([ytShelves(), ytSearch('top hindi songs 2026'), jsShelves()]);
  return {
    explore: { shelves: ex.status === 'fulfilled' ? ex.value : [], moods: MOODS },
    charts: { shelves: ch.status === 'fulfilled' && ch.value.songs.length ? [{ title: 'Top songs', src: 'yt', items: ch.value.songs }] : [] },
    saavn: { shelves: jh.status === 'fulfilled' ? jh.value : [] },
  };
}
export async function page(id) {
  if (id.startsWith('js:al:')) {
    const d = await saavn('/albums?id=' + encodeURIComponent(id.slice(6)));
    return { id, kind: 'album', title: dec(d.name), subtitle: dec((d.artists?.primary || []).map((a) => a.name).join(', ')),
      art: bestImg(d.image), tracks: (d.songs || []).map(jsTrack).filter(Boolean), shelves: [] };
  }
  if (id.startsWith('js:pl:')) {
    const d = await saavn('/playlists?id=' + encodeURIComponent(id.slice(6)) + '&limit=100');
    return { id, kind: 'playlist', title: dec(d.name), subtitle: dec(d.description || ''),
      art: bestImg(d.image), tracks: (d.songs || []).map(jsTrack).filter(Boolean), shelves: [] };
  }
  if (id.startsWith('js:ar:')) {
    const aid = id.slice(6);
    const [info, songs] = await Promise.allSettled([
      saavn('/artists/' + encodeURIComponent(aid)),
      saavn('/artists/' + encodeURIComponent(aid) + '/songs?page=0&sortBy=popularity&sortOrder=desc'),
    ]);
    const a = info.status === 'fulfilled' ? info.value : {};
    const tracks = songs.status === 'fulfilled' ? (songs.value.songs || []).map(jsTrack).filter(Boolean) : [];
    return { id, kind: 'artist', title: dec(a.name || tracks[0]?.artist || 'Artist'),
      subtitle: a.followerCount ? Number(a.followerCount).toLocaleString('en-IN') + ' fans' : '',
      art: bestImg(a.image) || tracks[0]?.art || '', tracks, shelves: [] };
  }
  if (id.startsWith('yt:mood:')) {
    const mood = decodeURIComponent(id.slice(8));
    const r = await ytSearch(mood + ' hindi songs');
    return { id, kind: 'page', title: mood, subtitle: 'YouTube', art: r.songs[0]?.art || '', tracks: r.songs, shelves: [] };
  }
  if (id.startsWith('yt:FEmusic_')) {
    const feed = id.includes('charts') ? await ytSearch('top hindi songs 2026')
      : id.includes('new_releases') ? await ytSearch('new bollywood song')
      : null;
    if (feed) return { id, kind: 'page', title: id.includes('charts') ? 'Charts' : 'New releases', subtitle: 'YouTube Music', art: feed.songs[0]?.art || '', tracks: feed.songs, shelves: [] };
    return { id, kind: 'page', title: 'Moods & genres', subtitle: '', art: '', tracks: [], shelves: [], moods: MOODS };
  }
  throw new Error('This page needs the local server version');
}
// One normalised view of a video's streams + related, whichever backend answered:
// audio picks in preference order, video renditions by height, a muxed (audio+video)
// URL for when there is no audio-only stream (common on Piped — its 360p progressive
// stream plays fine in the audio element and as the video picture), related tracks.
function finishDetails(audio, vids, related) {
  const usable = vids.filter((v) => v.height >= 240);
  const byHeight = new Map();
  for (const v of usable) {
    const cur = byHeight.get(v.height);
    if (!cur || (v.bitrate || 0) > (cur.bitrate || 0)) byHeight.set(v.height, v);
  }
  const video = [...byHeight.values()].sort((x, y) => x.height - y.height)
    .map(({ height, label, url }) => ({ height, label, url }));
  const muxed = usable.filter((v) => v.muxed).sort((x, y) => x.height - y.height)[0];
  return {
    audio, video, muxedUrl: muxed?.url || '',
    related: dedupe(related.filter(Boolean)
      .filter((t) => t.duration > 60 && t.duration < 900 && !SPAM.test(t.title))),
  };
}
function invDetails(d) {
  const audio = (d.adaptiveFormats || []).filter((f) => String(f.type).startsWith('audio') && f.url)
    .sort((a, b) => (String(b.itag) === '140') - (String(a.itag) === '140') || (+b.bitrate || 0) - (+a.bitrate || 0))
    .map((f) => ({ url: f.url, kbps: Math.round((+f.bitrate || 0) / 1000) }));
  const vids = [
    ...(d.adaptiveFormats || []).map((f) => ({ ...f, muxed: false })),
    ...(d.formatStreams || []).map((f) => ({ ...f, muxed: true })),
  ].filter((f) => String(f.type).startsWith('video/mp4') && f.url && f.qualityLabel)
    .map((f) => ({ height: parseInt(f.qualityLabel) || 0, label: f.qualityLabel, url: f.url, muxed: f.muxed, bitrate: +f.bitrate || 0 }));
  return finishDetails(audio, vids, (d.recommendedVideos || []).map(ytTrack));
}
function pipedDetails(d) {
  const kbps = (n) => (+n > 1000 ? Math.round(+n / 1000) : +n || 0);
  const audio = (d.audioStreams || []).filter((s) => s.url)
    .sort((a, b) => String(b.mimeType).includes('mp4') - String(a.mimeType).includes('mp4') || (+b.bitrate || 0) - (+a.bitrate || 0))
    .map((s) => ({ url: s.url, kbps: kbps(s.bitrate) }));
  const vids = (d.videoStreams || []).filter((s) => s.url && String(s.mimeType || '').includes('mp4'))
    .map((s) => ({
      height: parseInt(s.quality) || 0, label: (parseInt(s.quality) || 0) + 'p',
      url: s.url, muxed: !s.videoOnly, bitrate: +s.bitrate || 0,
    }));
  return finishDetails(audio, vids, (d.relatedStreams || []).map(pipedTrack));
}
const _ytDetails = new Map();
const _ytDetailsInflight = new Map();
async function ytDetails(videoId, usable) {
  const hit = _ytDetails.get(videoId);
  const fresh = hit && Date.now() - hit.at < 30 * 60e3;
  if (fresh && usable(hit.data)) return hit.data;
  // One shared fetch per video: ytStream + ytVideo + related resolving together
  // ride the same request instead of queueing three backend round-trips.
  if (_ytDetailsInflight.has(videoId)) {
    const data = await _ytDetailsInflight.get(videoId).catch(() => null);
    if (data && usable(data)) return data;
    if (hit && usable(hit.data)) return hit.data;
    // Shared fetch answered but not usable for this job — fall through and ask again.
  }
  const job = ytDetailsRace(videoId, usable, hit, fresh);
  _ytDetailsInflight.set(videoId, job);
  try { return await job; }
  catch (e) { if (hit && usable(hit.data)) return hit.data; throw e; }
  finally { if (_ytDetailsInflight.get(videoId) === job) _ytDetailsInflight.delete(videoId); }
}
// Hedged race: preferred backend starts at once; the others join after 700 ms if
// it hasn't answered. First usable answer wins and the rest are aborted — a slow
// Invidious no longer taxes video start with its full 8 s timeout before Piped
// even gets asked (measured 2026-12-12: Invidious ~1.35 s, Piped ~1.2-2.2 s).
async function ytDetailsRace(videoId, usable, hit, fresh) {
  const order = ytOrder('streams').filter((b) => !(fresh && b.id === hit?.backend));
  const backends = order.length ? order : ytOrder('streams');
  return await new Promise((resolve, reject) => {
    let settled = false, started = 0, failed = 0, lastErr = null;
    const ctls = [];
    const timers = [];
    const finish = (fn, v) => { if (settled) return; settled = true; timers.forEach(clearTimeout); ctls.forEach((c) => { try { c.abort(); } catch {} }); fn(v); };
    const launch = (b) => {
      if (settled) return;
      started++;
      const ctl = new AbortController(); ctls.push(ctl);
      (async () => {
        const d = isPiped(b)
          ? await getJson(b.base + '/streams/' + videoId, 6000, ctl.signal)
          : await getJson(b.base + '/api/v1/videos/' + videoId, 6000, ctl.signal);
        const data = isPiped(b) ? pipedDetails(d) : invDetails(d);
        if (!usable(data)) throw new Error('No usable streams');
        const merged = hit ? {
          audio: data.audio.length ? data.audio : hit.data.audio,
          video: data.video.length ? data.video : hit.data.video,
          muxedUrl: data.muxedUrl || hit.data.muxedUrl,
          related: data.related.length ? data.related : hit.data.related,
        } : data;
        _ytDetails.set(videoId, { at: Date.now(), backend: b.id, data: merged });
        _ytWorking.set('streams', { id: b.id, at: Date.now() });
        finish(resolve, merged);
      })().catch((e) => {
        if (settled) return;
        lastErr = e; failed++;
        // A failure launches the next backend immediately instead of waiting out the hedge.
        if (started < backends.length) launch(backends[started]);
        else if (failed >= backends.length) finish(reject, lastErr || new Error('YouTube unavailable'));
      });
    };
    launch(backends[0]);
    backends.slice(1).forEach((b, i) => timers.push(setTimeout(() => { if (started <= i + 1) launch(b); }, 700 * (i + 1))));
  });
}
/** Warm the stream cache for a video (next track / video mode) without playing it. */
export function prefetchYt(videoId) {
  if (!videoId) return;
  ytDetails(videoId, (x) => x.video.length > 0 || x.audio.length > 0).catch(() => {});
}
export async function related(id) {
  if (id.startsWith('yt:')) {
    const vid = id.slice(3);
    try {
      const d = await ytDetails(vid, (x) => x.related.length > 0);
      const tracks = d.related.filter((t) => t.videoId !== vid);
      if (tracks.length) return { tracks, seed: null };
    } catch { /* fall through */ }
    const r = await ytSearch('hindi songs');
    return { tracks: r.songs.filter((t) => t.videoId !== vid), seed: null };
  }
  if (id.startsWith('js:')) {
    // The mirror's /suggestions endpoint is broken, so build radio from the song itself:
    // same artist first, then the album, then a similar-title search.
    const d = await saavn('/songs?ids=' + encodeURIComponent(id.slice(3))).catch(() => null);
    const seed = jsTrack(Array.isArray(d) ? d[0] : null);
    const out = []; const seen = new Set([id]);
    const push = (list) => { for (const t of list || []) if (t && !seen.has(t.id)) { seen.add(t.id); out.push(t); } };
    if (seed?.artists?.[0]?.id) {
      const aid = seed.artists[0].id.slice(6);
      const s = await saavn('/artists/' + encodeURIComponent(aid) + '/songs?page=0&sortBy=popularity&sortOrder=desc').catch(() => null);
      push((s?.songs || []).map(jsTrack));
    }
    if (out.length < 10 && seed?.artist) push((await jsSearch(seed.artist.split(',')[0] + ' hits').catch(() => ({ songs: [] }))).songs);
    if (out.length < 10) push((await jsSearch('top hindi songs').catch(() => ({ songs: [] }))).songs);
    return { tracks: dedupe(out).slice(0, 20) };
  }
  throw new Error('bad id');
}
export async function stream(id) {
  if (!id.startsWith('js:')) throw new Error('bad id');
  const d = await saavn('/songs?ids=' + encodeURIComponent(id.slice(3)));
  const song = Array.isArray(d) ? d[0] : d?.[0];
  const track = jsTrack(song);
  if (!track?.urls?.length) throw new Error('No stream for this song');
  const want = settings.quality === 'low' ? 96 : settings.quality === 'medium' ? 160 : 320;
  const sorted = [...track.urls].sort((a, b) => a.q - b.q);
  const pick = [...sorted].reverse().find((u) => u.q <= want) || sorted[0];
  return { url: pick.url, kbps: pick.q, codec: 'AAC', track };
}
export async function ytStream(videoId) { return cached('ytst:' + videoId, 30 * 60e3, () => ytStreamRaw(videoId)); }
async function ytStreamRaw(videoId) {
  // Direct audio stream so YouTube songs play in a plain <audio> element — that is
  // what keeps playing with the screen off / tab in background, unlike the official
  // embedded iframe player. Invidious first, Piped fallback; when Piped has no
  // audio-only stream its muxed 360p stream plays in the audio element instead.
  const d = await ytDetails(videoId, (x) => x.audio.length > 0 || !!x.muxedUrl);
  if (d.audio.length) return d.audio[0];
  return { url: d.muxedUrl, kbps: 0 };
}
export async function ytVideo(videoId) {
  return cached('ytvid:' + videoId, 30 * 60e3, async () => {
    const d = await ytDetails(videoId, (x) => x.video.length > 0);
    return d.video;
  });
}
export async function match(t, to) {
  const q = (t.title + ' ' + (t.artist || '').split(',')[0]).trim();
  // Cached: Song|Video on a JioSaavn song needs the YouTube match every time —
  // re-searching it was seconds of the video-start wait.
  return cached('match:' + to + ':' + q.toLowerCase(), 30 * 60e3, async () => {
    if (to === 'yt') { const r = await ytSearch(q); return { track: r.songs[0] || null }; }
    const r = await jsSearch(q);
    return { track: r.songs[0] || null };
  });
}

/** Synced lyrics from LRCLIB (free, open, no key; it allows browser requests directly). */
export async function lyrics(t) {
  const clean = (s) => String(s || '').replace(/\s*[([].*?(official|video|audio|lyric|from|feat|ft\.).*?[)\]]/gi, '').trim();
  const q = new URLSearchParams({ track_name: clean(t.title), artist_name: (t.artist || '').split(',')[0].trim() });
  if (t.duration) q.set('duration', String(Math.round(t.duration)));
  if (t.album) q.set('album_name', t.album);
  const get = async (url) => { const r = await fetch(url); return r.ok ? r.json() : null; }; // no custom headers: a simple CORS request
  let hit = await get('https://lrclib.net/api/get?' + q).catch(() => null);
  if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) {
    const list = await get(`https://lrclib.net/api/search?q=${encodeURIComponent(clean(t.title) + ' ' + (t.artist || '').split(',')[0])}`).catch(() => null);
    hit = (list || []).find((x) => x.syncedLyrics) || (list || [])[0] || null;
  }
  if (!hit) return null;
  if (hit.syncedLyrics) {
    const lines = [];
    for (const raw of hit.syncedLyrics.split('\n')) {
      const m = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
      if (m) lines.push({ t: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() || '♪' });
    }
    if (lines.length) return { synced: true, lines };
  }
  return hit.plainLyrics ? { synced: false, lines: hit.plainLyrics.split('\n').map((text) => ({ t: 0, text })) } : null;
}
