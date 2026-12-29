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
  coverShape: 'square',   // square | circle | vinyl (Aura player cover shape)
  progressStyle: 'bar',   // bar | ring
  reduceMotion: false,
  homeSource: 'yt',         // yt | js  (Home feed)
  searchSource: 'all',      // all | yt | js
  priority: 'yt',           // which source a search plays first
  ytViaSaavn: false,        // play YouTube songs from JioSaavn when a close match exists
  infinite: true,           // Infinite play: keep going with related songs
  quality: 'high',          // high | low (JioSaavn 320/160 kbps vs 96 kbps)
  region: 'IN',
  languages: 'hindi,english',
  pauseHistory: false,
  speed: 1,
  volume: 0.9,
  libraryGrid: false,
  plSort: 'recent',
  searchType: 'all',        // all|songs|videos|albums|artists|playlists
};

export const settings = { ...DEFAULTS, ...read('settings', {}) };
export function setSetting(key, value) { settings[key] = value; write('settings', settings); emit('settings:' + key); }

// ---- tracks: stored lean, so lists stay small ---------------------------------------------------------------------------
export const lean = (t) => t && ({
  id: t.id, kind: t.kind === 'video' ? 'video' : 'song', src: t.src, videoId: t.videoId, title: t.title, artist: t.artist,
  artists: (t.artists || []).slice(0, 4), album: t.album || '', albumId: t.albumId || null, duration: t.duration || 0, art: t.art || '', explicit: !!t.explicit, urls: t.urls || undefined,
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
let lastCounted = read('lastCounted', null);
let statsDirty = 0;
const flushStats = () => { statsDirty = 0; write('stats', stats); };
const queueFlush = () => { if (!statsDirty) { statsDirty = setTimeout(flushStats, 1500); } };
window.addEventListener('pagehide', () => { if (statsDirty) { clearTimeout(statsDirty); flushStats(); } });
export const historyList = () => history;
export const statsList = () => Object.values(stats.tracks).filter((x) => x && x.t && x.t.id);
const partOfHour = (h) => (h >= 5 && h < 12 ? 0 : h >= 12 && h < 17 ? 1 : h >= 17 && h < 22 ? 2 : 3);
function statOf(t) {
  const s = stats.tracks[t.id] || (stats.tracks[t.id] = { t: lean(t), plays: 0, likes: 0, repeats: 0, starts: 0, last: 0, lastStart: 0, dp: [0, 0, 0, 0] });
  if (!s.dp) s.dp = [0, 0, 0, 0];
  s.t = lean(t); return s;
}
/** A song became the playing one (counts towards skip signals; a skip = a start that never became a counted play). */
export function recordStart(t) {
  if (settings.pauseHistory || !t) return;
  const s = statOf(t); s.starts = (s.starts || 0) + 1; s.lastStart = Date.now(); queueFlush();
}
/** A counted play: 30 s of listening, or half a short song (Taste.countThreshold). */
export function addHistory(t) {
  if (settings.pauseHistory || !t) return;
  const now = Date.now();
  const prev = history.find((h) => h.id === t.id);
  history = [{ ...lean(t), at: now, plays: (prev?.plays || 0) + 1 }, ...history.filter((h) => h.id !== t.id)].slice(0, 500);
  write('history', history);
  {
    const s = statOf(t);
    s.plays = (s.plays || 0) + 1; s.last = now; s.dp[partOfHour(new Date(now).getHours())]++;
    if (lastCounted && lastCounted[0] === t.id && now - lastCounted[1] < 20 * 6e4) s.repeats = (s.repeats || 0) + 1;
    lastCounted = [t.id, now]; write('lastCounted', lastCounted);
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
export function clearHistory() { history = []; stats = { tracks: {}, artists: {} }; write('history', history); write('stats', stats); emit('history'); }
export function removeHistory(id) { history = history.filter((h) => h.id !== id); write('history', history); emit('history'); }
// ---- Not interested (songs and artists; filtered from Home, radio and Infinite play) ---------------------------------
let blocked = read('blocked', { songs: [], artists: [], songMeta: {} });
export const blockedData = () => blocked;
export function blockSong(t) { if (!blocked.songs.includes(t.id)) { blocked.songs.unshift(t.id); blocked.songMeta[t.id] = { title: t.title, artist: t.artist, art: t.art }; write('blocked', blocked); emit('blocked'); } }
export function blockArtist(key, display) { if (key && !blocked.artists.includes(key)) { blocked.artists.unshift(key); blocked.songMeta['ar:' + key] = { title: display || key }; write('blocked', blocked); emit('blocked'); } }
export function unblock(kind, id) {
  if (kind === 'song') blocked.songs = blocked.songs.filter((x) => x !== id); else blocked.artists = blocked.artists.filter((x) => x !== id);
  delete blocked.songMeta[kind === 'song' ? id : 'ar:' + id]; write('blocked', blocked); emit('blocked');
}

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

// ---- backup -----------------------------------------------------------------------------------------------------------
export function exportAll() {
  return JSON.stringify({ app: 'UpZe Web', version: 1, at: new Date().toISOString(), settings, liked, history, stats, playlists, follows, saved, searches, blocked, queues });
}
export function importAll(json) {
  const d = JSON.parse(json);
  if (d.app !== 'UpZe Web') throw new Error('Not an UpZe Web backup');
  if (d.settings) { Object.assign(settings, d.settings); write('settings', settings); }
  liked = d.liked || []; history = d.history || []; stats = d.stats || { tracks: {}, artists: {} };
  playlists = d.playlists || []; follows = d.follows || []; saved = d.saved || []; searches = d.searches || [];
  blocked = d.blocked || { songs: [], artists: [], songMeta: {} }; queues = d.queues || [];
  for (const [k, v] of Object.entries({ liked, history, stats, playlists, follows, saved, searches, blocked, queues })) write(k, v);
  emit('all');
}
export function resetAll() { Object.keys(localStorage).filter((k) => k.startsWith(K)).forEach((k) => localStorage.removeItem(k)); location.reload(); }

