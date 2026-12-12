// Everything UpZe Web remembers lives in this browser's localStorage: likes, playlists, history, follows, settings.
// Nothing is sent anywhere. Export / Import in Settings moves it between browsers.

const K = 'upze.';
const read = (k, d) => { try { const v = localStorage.getItem(K + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(K + k, JSON.stringify(v)); } catch { /* storage full: keep going in memory */ } };

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (what) => listeners.forEach((fn) => fn(what));

export const DEFAULTS = {
  theme: 'dark',            // dark | light | system
  pureBlack: false,
  artColors: true,          // accent + surfaces follow the artwork (the app's dynamic scheme)
  accent: '#B9C3FF',
  corners: 1,               // 0.5 – 1.5
  reduceMotion: false,
  homeSource: 'yt',         // yt | js  (Home feed)
  searchSource: 'all',      // all | yt | js
  priority: 'yt',           // which source a search plays first
  ytViaSaavn: false,        // play YouTube songs from JioSaavn when a close match exists (background play, no ads)
  infinite: true,           // Infinite play: keep going with related songs
  quality: 'high',          // high | low (JioSaavn 320/160 kbps vs 96 kbps)
  region: 'IN',
  languages: 'hindi,english',
  pauseHistory: false,
  eqOn: false, eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bass: 0, eqPreset: 'Flat',
  normalize: false,
  speed: 1,
  volume: 0.9,
  videoSongMode: 'AUDIO', // AUDIO | VIDEO (Song|Video switch, like the app)
  videoQuality: 'auto',   // auto | 360 | 480 | 720 | 1080
  crossfade: 0,           // seconds 0-12 (Android default 0)
  gapless: true,          // preload + instant switch at song end
  sponsorBlock: true,     // skip intro/outro/sponsor on YouTube songs
  visualizer: false,      // beat bars in player (JioSaavn/downloaded/local only)
  coverShape: 'square',   // square | circle | vinyl (Aura player cover shape)
  progressStyle: 'bar',   // bar | ring
  libraryGrid: false,     // Library: playlists as a list or a grid
  plSort: 'recent',       // recent | name | size
  themePreset: '',        // '' = none, else Android preset id
  searchType: 'all',      // all|songs|videos|albums|artists|playlists
};

export const settings = { ...DEFAULTS, ...read('settings', {}) };
export function setSetting(key, value) { settings[key] = value; write('settings', settings); emit('settings:' + key); }

// ---- tracks: stored lean, so lists stay small ---------------------------------------------------------------------------
export const lean = (t) => t && ({
  id: t.id, kind: t.kind === 'video' ? 'video' : 'song', src: t.src, videoId: t.videoId, title: t.title, artist: t.artist,
  artists: (t.artists || []).slice(0, 4), album: t.album || '', albumId: t.albumId || null, duration: t.duration || 0, art: t.art || '', explicit: !!t.explicit, urls: t.urls || undefined, localUrl: t.localUrl || undefined, downloaded: !!t.downloaded || undefined,
});

// ---- likes ----------------------------------------------------------------------------------------------------------------
let liked = read('liked', []);
export const likedList = () => liked;
export const isLiked = (id) => liked.some((t) => t.id === id);
export function toggleLike(t) {
  if (!t) return false;
  const on = !isLiked(t.id);
  liked = on ? [{ ...lean(t), likedAt: Date.now() }, ...liked] : liked.filter((x) => x.id !== t.id);
  write('liked', liked); emit('liked');
  if (on) bump(t, 'likes', 4); // liked songs weigh 4× in taste, as in the app
  return on;
}

// ---- history & stats (PlayStats.kt): counted plays, repeats, starts (for skips) and plays per part of the day ---------
let history = read('history', []);
let stats = read('stats', { tracks: {}, artists: {} });
let playlog = read('playlog', []); // [[id, at]] of counted plays, newest last (Wrapped ranges)
let lastCounted = read('lastCounted', null);
let statsDirty = 0;
const flushStats = () => { statsDirty = 0; write('stats', stats); write('playlog', playlog); };
const queueFlush = () => { if (!statsDirty) { statsDirty = setTimeout(flushStats, 1500); } };
window.addEventListener('pagehide', () => { if (statsDirty) { clearTimeout(statsDirty); flushStats(); } });
export const historyList = () => history;
const partOfHour = (h) => (h >= 5 && h < 12 ? 0 : h >= 12 && h < 17 ? 1 : h >= 17 && h < 22 ? 2 : 3);
function statOf(t) {
  const s = stats.tracks[t.id] || (stats.tracks[t.id] = { t: lean(t), plays: 0, likes: 0, repeats: 0, starts: 0, last: 0, lastStart: 0, dp: [0, 0, 0, 0] });
  if (!s.dp) s.dp = [0, 0, 0, 0];
  s.t = lean(t); return s;
}
/** A song became the playing one (counts towards skip signals; a skip = a start that never became a counted play). */
export function recordStart(t) {
  if (settings.pauseHistory || !t || t.src === 'local') return;
  const s = statOf(t); s.starts = (s.starts || 0) + 1; s.lastStart = Date.now(); queueFlush();
}
/** A counted play: 30 s of listening, or half a short song (Taste.countThreshold). */
export function addHistory(t) {
  if (settings.pauseHistory || !t) return;
  const now = Date.now();
  const prev = history.find((h) => h.id === t.id);
  history = [{ ...lean(t), at: now, plays: (prev?.plays || 0) + 1 }, ...history.filter((h) => h.id !== t.id)].slice(0, 500);
  write('history', history);
  if (t.src !== 'local') {
    const s = statOf(t);
    s.plays = (s.plays || 0) + 1; s.last = now; s.dp[partOfHour(new Date(now).getHours())]++;
    if (lastCounted && lastCounted[0] === t.id && now - lastCounted[1] < 20 * 6e4) s.repeats = (s.repeats || 0) + 1;
    lastCounted = [t.id, now]; write('lastCounted', lastCounted);
    playlog.push([t.id, now]); if (playlog.length > 6000) playlog = playlog.slice(-5000);
    bumpArtists(t, 1);
    queueFlush();
  }
  emit('history');
}
function bumpArtists(t, w) {
  for (const a of (t.artists?.length ? t.artists : [{ id: null, name: (t.artist || '').split(',')[0] }])) {
    if (!a.name) continue;
    const key = a.name.toLowerCase();
    const as = stats.artists[key] || { name: a.name, id: a.id, art: t.art, score: 0 };
    as.score += w; if (a.id && !as.id) as.id = a.id; as.art = as.art || t.art;
    stats.artists[key] = as;
  }
}
function bump(t, field, w) { const s = statOf(t); s[field] = (s[field] || 0) + 1; bumpArtists(t, w); queueFlush(); }
export function clearHistory() { history = []; stats = { tracks: {}, artists: {} }; playlog = []; write('history', history); write('stats', stats); write('playlog', playlog); emit('history'); }
export function removeHistory(id) { history = history.filter((h) => h.id !== id); write('history', history); emit('history'); }
/** "On repeat" (old shape, kept for callers): most played in the last 30 days. */
export function onRepeat(n = 5) {
  const since = Date.now() - 30 * 864e5;
  return Object.values(stats.tracks).filter((s) => s.t && s.last >= since && s.plays >= 2).sort((a, b) => b.plays - a.plays).slice(0, n).map((s) => ({ ...s.t, plays: s.plays }));
}
export const statsData = () => stats;
export const statsList = () => Object.values(stats.tracks).filter((s) => s && s.t && s.t.id);
export const playLog = () => playlog;
export const topArtists = (n = 10) => Object.values(stats.artists).sort((a, b) => b.score - a.score).slice(0, n);

// ---- Not interested (songs and artists; filtered from Home, radio and Infinite play) ---------------------------------
let blocked = read('blocked', { songs: [], artists: [], songMeta: {} });
export const blockedData = () => blocked;
export function blockSong(t) { if (!blocked.songs.includes(t.id)) { blocked.songs.unshift(t.id); blocked.songMeta[t.id] = { title: t.title, artist: t.artist, art: t.art }; write('blocked', blocked); emit('blocked'); } }
export function blockArtist(key, display) { if (key && !blocked.artists.includes(key)) { blocked.artists.unshift(key); blocked.songMeta['ar:' + key] = { title: display || key }; write('blocked', blocked); emit('blocked'); } }
export function unblock(kind, id) {
  if (kind === 'song') blocked.songs = blocked.songs.filter((x) => x !== id); else blocked.artists = blocked.artists.filter((x) => x !== id);
  delete blocked.songMeta[kind === 'song' ? id : 'ar:' + id]; write('blocked', blocked); emit('blocked');
}

// ---- Pinned to Home (Pack 7 "Pin to Home") -----------------------------------------------------------------------------
let pinned = read('pinned', []);
export const pinnedList = () => pinned;
export const isPinned = (id) => pinned.some((t) => t.id === id);
export function togglePin(t) { const on = !isPinned(t.id); pinned = on ? [lean(t), ...pinned].slice(0, 24) : pinned.filter((x) => x.id !== t.id); write('pinned', pinned); emit('pinned'); return on; }

// ---- Home layout (Customize Home: order + hidden sections) ----------------------------------------------------------
export const HOME_SECTIONS = [
  ['pinned', 'Pinned'], ['quick', 'Quick picks'], ['repeat', 'On repeat'], ['mixes', 'Made for you'],
  ['tod', 'Time of day picks'], ['library', 'Your mixes & playlists'], ['context', 'Because you played & Daylist'],
  ['more', 'More for you'], ['discover', 'Discover'], ['moods', 'Mood chips'], ['artists', 'Artists you like'],
];
let homeLayout = read('homeLayout', { order: [], hidden: [] });
export const homeLayoutData = () => homeLayout;
export function saveHomeLayout(l) { homeLayout = l; write('homeLayout', l); emit('homeLayout'); }
export function homeOrder() { const ids = HOME_SECTIONS.map((s) => s[0]); const o = homeLayout.order.filter((x) => ids.includes(x)); return [...o, ...ids.filter((x) => !o.includes(x))]; }

// ---- Queues (multiple named queues, up to 10) -------------------------------------------------------------------------
let queues = read('queues', []);
export const queueList = () => queues;
export function saveQueue(name, queue, index) {
  const q = { id: 'q' + Date.now().toString(36), name: name || `Queue ${queues.length + 1}`, queue: queue.slice(0, 300).map(lean), index, at: Date.now() };
  queues = [q, ...queues].slice(0, 10); write('queues', queues); emit('queues'); return q;
}
export function deleteQueue(id) { queues = queues.filter((q) => q.id !== id); write('queues', queues); emit('queues'); }
export function renameQueue(id, name) { const q = queues.find((x) => x.id === id); if (q) { q.name = name; write('queues', queues); emit('queues'); } }

// ---- playlists ----------------------------------------------------------------------------------------------------------
let playlists = read('playlists', []);
export const playlistList = () => playlists;
export const getPlaylist = (id) => playlists.find((p) => p.id === id);
const pid = () => 'lp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export function createPlaylist(name, tracks = []) {
  const p = { id: pid(), name: name || `Playlist ${playlists.length + 1}`, tracks: tracks.map(lean), created: Date.now() };
  playlists = [p, ...playlists]; write('playlists', playlists); emit('playlists'); return p;
}
export function savePlaylist(p) { playlists = playlists.map((x) => (x.id === p.id ? p : x)); write('playlists', playlists); emit('playlists'); }
export function deletePlaylist(id) { playlists = playlists.filter((p) => p.id !== id); write('playlists', playlists); emit('playlists'); }
export function addToPlaylist(id, tracks) {
  const p = getPlaylist(id); if (!p) return 0;
  const fresh = tracks.filter((t) => !p.tracks.some((x) => x.id === t.id)).map(lean);
  p.tracks = [...p.tracks, ...fresh]; savePlaylist(p); return fresh.length;
}

// ---- follows & saved collections ------------------------------------------------------------------------------------------
let follows = read('follows', []);
let saved = read('saved', []);
export const followList = () => follows;
export const isFollowed = (id) => follows.some((a) => a.id === id);
export function toggleFollow(a) {
  const on = !isFollowed(a.id);
  follows = on ? [{ id: a.id, title: a.title, art: a.art, at: Date.now() }, ...follows] : follows.filter((x) => x.id !== a.id);
  write('follows', follows); emit('follows'); return on;
}
export const savedList = () => saved;
export const isSaved = (id) => saved.some((c) => c.id === id);
export function toggleSaved(c) {
  const on = !isSaved(c.id);
  saved = on ? [{ id: c.id, kind: c.kind, title: c.title, subtitle: c.subtitle || '', art: c.art, at: Date.now() }, ...saved] : saved.filter((x) => x.id !== c.id);
  write('saved', saved); emit('saved'); return on;
}

// ---- searches ---------------------------------------------------------------------------------------------------------
let searches = read('searches', []);
export const recentSearches = () => searches;
export function addSearch(q) { if (settings.pauseHistory) return; searches = [q, ...searches.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 12); write('searches', searches); }
export function clearSearches() { searches = []; write('searches', searches); }

// ---- player session (queue survives reloads) ------------------------------------------------------------------------------
export const loadSession = () => read('session', null);
export const saveSession = (s) => write('session', s);

// ---- quick-picks rotation (QuickNewRotation.kt: new songs from followed artists rotate, never pinned) --------------------
export const rotation = () => read('rotation', { shown: {} });
export const saveRotation = (r) => write('rotation', r);

// ---- backup -----------------------------------------------------------------------------------------------------------
export function exportAll() {
  return JSON.stringify({ app: 'UpZe Web', version: 1, at: new Date().toISOString(), settings, liked, history, stats, playlog, playlists, follows, saved, searches, blocked, pinned, homeLayout, queues });
}
export function importAll(json) {
  const d = JSON.parse(json);
  if (d.app !== 'UpZe Web') throw new Error('Not an UpZe Web backup');
  if (d.settings) { Object.assign(settings, d.settings); write('settings', settings); }
  liked = d.liked || []; history = d.history || []; stats = d.stats || { tracks: {}, artists: {} };
  playlists = d.playlists || []; follows = d.follows || []; saved = d.saved || []; searches = d.searches || [];
  playlog = d.playlog || []; blocked = d.blocked || { songs: [], artists: [], songMeta: {} }; pinned = d.pinned || [];
  homeLayout = d.homeLayout || { order: [], hidden: [] }; queues = d.queues || [];
  for (const [k, v] of Object.entries({ liked, history, stats, playlog, playlists, follows, saved, searches, blocked, pinned, homeLayout, queues })) write(k, v);
  emit('all');
}
export function resetAll() { Object.keys(localStorage).filter((k) => k.startsWith(K)).forEach((k) => localStorage.removeItem(k)); location.reload(); }

// ---- local files (this session only; object URLs die on reload) ----
let locals = [];
export const localList = () => locals;
export function addLocal(tracks) { locals = [...tracks, ...locals.filter((x) => !tracks.some((t) => t.id === x.id))]; emit('locals'); return locals; }
export function removeLocal(id) { locals = locals.filter((x) => x.id !== id); emit('locals'); }
