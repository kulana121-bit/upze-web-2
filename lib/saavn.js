// JioSaavn public catalogue (the same endpoints the UpZe Android app uses in sources/.../JioSaavn.kt).
// Runs on your own server only because jiosaavn.com sends no CORS headers, so a browser page cannot call it.
// Audio itself is NOT relayed: the browser plays the signed saavncdn.com URL directly.
'use strict';

const API = 'https://www.jiosaavn.com/api.php';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const ID = /^[A-Za-z0-9_,-]+$/;

async function call(method, params = {}, { ctx = 'web6dot0', lang = 'hindi,english' } = {}) {
  const u = new URL(API);
  u.searchParams.set('__call', method);
  u.searchParams.set('_format', 'json');
  u.searchParams.set('_marker', '0');
  u.searchParams.set('api_version', '4');
  u.searchParams.set('ctx', ctx);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  const res = await fetch(u, {
    headers: { 'User-Agent': UA, Cookie: `L=${encodeURIComponent(lang)}; DL=english`, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`JioSaavn ${method}: HTTP ${res.status}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error(`JioSaavn ${method}: invalid JSON`); }
}

const ENT = { '&amp;': '&', '&quot;': '"', '&#039;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const un = (s) => (s == null ? '' : String(s).replace(/&(amp|quot|#0?39|lt|gt|nbsp);/g, (m) => ENT[m] || m));
const hiRes = (u) => (u ? String(u).replace(/^http:\/\//, 'https://').replace(/\d+x\d+/, '500x500') : '');

function toTrack(o) {
  if (!o || !o.id || !ID.test(o.id)) return null;
  if (o.type && o.type !== 'song') return null;
  const info = o.more_info || {};
  const primary = (info.artistMap?.primary_artists || []).map((a) => un(a.name)).filter(Boolean);
  return {
    id: `js:${o.id}`,
    kind: 'song',
    src: 'js',
    title: un(o.title || o.song),
    artist: primary.join(', ') || un(info.primary_artists || o.subtitle?.split(' - ')[0] || ''),
    artists: (info.artistMap?.primary_artists || []).map((a) => ({ id: `js:ar:${a.id}`, name: un(a.name) })),
    album: un(info.album || ''),
    albumId: info.album_id ? `js:al:${info.album_id}` : null,
    duration: Number(info.duration || o.duration || 0),
    art: hiRes(o.image),
    explicit: o.explicit_content === '1',
    year: o.year || '',
    hq: String(info['320kbps']) === 'true',
    enc: info.encrypted_media_url || null,
  };
}

function toCollection(o) {
  if (!o || !o.id) return null;
  const type = o.type;
  if (type === 'song') return null;
  const kind = type === 'album' ? 'album' : type === 'artist' ? 'artist' : type === 'playlist' ? 'playlist' : null;
  if (!kind) return null;
  const prefix = kind === 'album' ? 'js:al:' : kind === 'artist' ? 'js:ar:' : 'js:pl:';
  return {
    id: prefix + o.id,
    kind,
    title: un(o.title || o.name),
    subtitle: un(o.subtitle || o.description || o.more_info?.music || ''),
    art: hiRes(o.image),
  };
}

async function search(q, limit = 20, lang) {
  const [songs, albums, playlists, artists] = await Promise.allSettled([
    call('search.getResults', { q, n: limit, p: 1 }, { lang }),
    call('search.getAlbumResults', { q, n: 8, p: 1 }, { lang }),
    call('search.getPlaylistResults', { q, n: 8, p: 1 }, { lang }),
    call('search.getArtistResults', { q, n: 6, p: 1 }, { lang }),
  ]);
  const pick = (r, fn) => (r.status === 'fulfilled' ? (r.value.results || []).map(fn).filter(Boolean) : []);
  return {
    songs: pick(songs, toTrack),
    albums: pick(albums, (o) => toCollection({ ...o, type: 'album' })),
    playlists: pick(playlists, (o) => toCollection({ ...o, type: 'playlist' })),
    artists: pick(artists, (o) => toCollection({ ...o, type: 'artist' })),
  };
}

async function home(lang) {
  const d = await call('webapi.getLaunchData', {}, { lang });
  const order = Object.entries(d.modules || {}).sort((a, b) => (a[1].position || 0) - (b[1].position || 0));
  const shelves = [];
  for (const [key, mod] of order) {
    const list = d[key];
    if (!Array.isArray(list) || !list.length) continue;
    if (/podcast|radio|city/i.test(key + mod.title)) continue; // podcasts / radio stations aren't songs
    const items = list.map((o) => toTrack(o) || toCollection(o)).filter(Boolean);
    if (items.length) shelves.push({ title: un(mod.title), src: 'js', items });
  }
  return { shelves };
}

async function album(id) {
  const o = await call('content.getAlbumDetails', { albumid: id });
  return {
    id: `js:al:${id}`, kind: 'album', title: un(o.title), subtitle: un(o.subtitle || o.primary_artists || ''),
    art: hiRes(o.image), year: o.year || '', tracks: (o.list || []).map(toTrack).filter(Boolean),
  };
}

async function playlist(id) {
  const o = await call('playlist.getDetails', { listid: id, n: 150 });
  return {
    id: `js:pl:${id}`, kind: 'playlist', title: un(o.title), subtitle: un(o.subtitle || o.header_desc || ''),
    art: hiRes(o.image), tracks: (o.list || []).map(toTrack).filter(Boolean),
  };
}

async function artist(id) {
  const o = await call('artist.getArtistPageDetails', { artistId: id, n_song: 50, n_album: 20, page: 0, category: '', sort_order: '' });
  return {
    id: `js:ar:${id}`, kind: 'artist', title: un(o.name), subtitle: o.follower_count ? `${Number(o.follower_count).toLocaleString('en-IN')} fans` : '',
    art: hiRes(o.image),
    tracks: (o.topSongs || []).map(toTrack).filter(Boolean),
    shelves: [
      { title: 'Albums', src: 'js', items: (o.topAlbums || []).map((a) => toCollection({ ...a, type: 'album' })).filter(Boolean) },
      { title: 'Singles', src: 'js', items: (o.singles || []).map((a) => toCollection({ ...a, type: 'album' })).filter(Boolean) },
      { title: 'Similar artists', src: 'js', items: (o.similarArtists || []).map((a) => toCollection({ ...a, type: 'artist', title: a.name })).filter(Boolean) },
    ].filter((s) => s.items.length),
  };
}

async function details(id) {
  const d = await call('song.getDetails', { pids: id });
  const song = d[id] || (d.songs || [])[0];
  if (!song) throw new Error('JioSaavn: song not found');
  return song;
}

/** A signed saavncdn.com URL for the best rendition (320 kbps AAC when the catalogue has it). */
async function stream(id, quality = 'high') {
  if (!ID.test(id)) throw new Error('bad id');
  const song = await details(id);
  const info = song.more_info || {};
  const enc = info.encrypted_media_url;
  if (!enc) throw new Error('JioSaavn: no media url');
  const kbps = quality === 'low' ? 96 : String(info['320kbps']) === 'true' ? 320 : 160;
  const t = await call('song.generateAuthToken', { url: enc, bitrate: kbps });
  const url = String(t.auth_url || '').replace(/^http:\/\//, 'https://');
  let host = '';
  try { host = new URL(url).hostname; } catch { /* checked below */ }
  if (!(host === 'saavncdn.com' || host.endsWith('.saavncdn.com'))) throw new Error('JioSaavn: unexpected media url');
  return { url, kbps, codec: 'AAC', track: toTrack(song) };
}

/** Songs JioSaavn recommends after a seed song (used for Infinite play / Related). */
async function radio(id) {
  const r = await call('reco.getreco', { pid: id }, { ctx: 'android' });
  const list = Array.isArray(r) ? r : (r[id] || Object.values(r).find(Array.isArray) || []);
  return list.map(toTrack).filter(Boolean);
}

module.exports = { search, home, album, playlist, artist, stream, radio, ID };
