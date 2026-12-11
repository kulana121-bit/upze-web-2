// YouTube Music catalogue through the InnerTube WEB_REMIX client (what music.youtube.com itself uses; the UpZe app's
// sources/.../yt/Innertube.kt does the same). Metadata only: playback in the browser uses YouTube's official
// IFrame player, so no stream is ever downloaded, deciphered or relayed by this server.
'use strict';

const BASE = 'https://music.youtube.com/youtubei/v1/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const CLIENT = { clientName: 'WEB_REMIX', clientVersion: '1.20241210.01.00' };
const SONGS_FILTER = 'EgWKAQIIAWoKEAkQBRAKEAMQBA==';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

async function call(endpoint, body, { gl = 'IN', hl = 'en', query = '' } = {}) {
  const res = await fetch(`${BASE}${endpoint}?prettyPrint=false${query}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'User-Agent': UA,
      Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/',
      'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': CLIENT.clientVersion,
    },
    body: JSON.stringify({ context: { client: { ...CLIENT, hl, gl } }, ...body }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`YouTube Music ${endpoint}: HTTP ${res.status}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error(`YouTube Music ${endpoint}: blocked or invalid reply`); }
}

// ---- generic helpers -------------------------------------------------------------------------------------------------

function walk(o, key, acc = []) {
  if (Array.isArray(o)) for (const v of o) walk(v, key, acc);
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) { if (k === key) acc.push(v); walk(v, key, acc); }
  }
  return acc;
}
const first = (o, key) => walk(o, key)[0];
const text = (t) => (t ? (t.runs ? t.runs.map((r) => r.text).join('') : t.simpleText || '') : '');
const pageType = (ep) => ep?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
const videoType = (ep) => ep?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || '';
const DUR = /^\d{1,2}:\d{2}(:\d{2})?$/;
const secs = (s) => (s && DUR.test(s) ? s.split(':').reduce((a, b) => a * 60 + Number(b), 0) : 0);

function bigArt(url) {
  if (!url) return '';
  let u = url.startsWith('//') ? 'https:' + url : url;
  if (/googleusercontent|ggpht/.test(u)) u = u.replace(/=w\d+-h\d+[^&?]*$/, '=w544-h544-l90-rj').replace(/=s\d+[^&?]*$/, '=s544');
  return u;
}
function thumbOf(o) {
  const list = o?.musicThumbnailRenderer?.thumbnail?.thumbnails || o?.thumbnail?.thumbnails || o?.thumbnails
    || o?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails || first(o, 'thumbnails');
  return bigArt(Array.isArray(list) && list.length ? list[list.length - 1].url : '');
}
function kindOf(pt) {
  if (pt === 'MUSIC_PAGE_TYPE_ALBUM' || pt === 'MUSIC_PAGE_TYPE_AUDIOBOOK') return 'album';
  if (pt === 'MUSIC_PAGE_TYPE_ARTIST' || pt === 'MUSIC_PAGE_TYPE_USER_CHANNEL' || pt === 'MUSIC_PAGE_TYPE_LIBRARY_ARTIST') return 'artist';
  if (pt === 'MUSIC_PAGE_TYPE_PLAYLIST') return 'playlist';
  return null;
}
const LABELS = new Set(['Song', 'Video', 'Album', 'Single', 'EP', 'Playlist', 'Artist', 'Episode', 'Podcast', 'Profile']);

/** Artists, album and duration out of a "Artist & Artist • Album • 3:21" run list. */
function byline(runs = []) {
  const artists = []; let album = null; let duration = 0; const plain = [];
  for (const r of runs) {
    const pt = pageType(r.navigationEndpoint);
    if (kindOf(pt) === 'artist') artists.push({ id: `yt:${r.navigationEndpoint.browseEndpoint.browseId}`, name: r.text });
    else if (kindOf(pt) === 'album') album = { id: `yt:${r.navigationEndpoint.browseEndpoint.browseId}`, name: r.text };
    else if (DUR.test(r.text.trim())) duration = secs(r.text.trim());
    else if (r.text.trim() && r.text !== ' • ' && r.text !== ' & ' && r.text !== ', ') plain.push(r.text.trim());
  }
  if (!artists.length) {
    // Unlinked artists ("Arijit Singh • 4.2M views"): the first plain segment that isn't a label or a count.
    const cand = plain.find((p) => !LABELS.has(p) && !/views|plays|subscribers|listeners|songs|^\d{4}$/i.test(p));
    if (cand) artists.push({ id: null, name: cand });
  }
  return { artists, album, duration };
}

function song(videoId, title, runs, art, vt, extra = {}) {
  if (!videoId || !VIDEO_ID.test(videoId)) return null;
  const b = byline(runs);
  return {
    id: `yt:${videoId}`, kind: vt && vt !== 'MUSIC_VIDEO_TYPE_ATV' ? 'video' : 'song', src: 'yt', videoId,
    title, artist: b.artists.map((a) => a.name).join(', '), artists: b.artists,
    album: b.album?.name || '', albumId: b.album?.id || null, duration: b.duration, art, ...extra,
  };
}

/** musicResponsiveListItemRenderer: a song/video row, or an album/artist/playlist row. */
function fromResponsive(r) {
  const cols = (r.flexColumns || []).map((c) => c.musicResponsiveListItemFlexColumnRenderer?.text);
  const fixed = (r.fixedColumns || []).map((c) => c.musicResponsiveListItemFixedColumnRenderer?.text);
  const titleRuns = cols[0]?.runs || [];
  const title = text(cols[0]);
  const art = thumbOf(r.thumbnail);
  const watch = titleRuns[0]?.navigationEndpoint?.watchEndpoint
    || r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint;
  const videoId = r.playlistItemData?.videoId || watch?.videoId;
  if (videoId) {
    const runs = cols.slice(1).flatMap((c) => c?.runs || []).concat(fixed.flatMap((c) => c?.runs || []));
    const vt = videoType({ watchEndpoint: watch }) || videoType(titleRuns[0]?.navigationEndpoint);
    return song(videoId, title, runs, art, vt);
  }
  const ep = r.navigationEndpoint;
  const kind = kindOf(pageType(ep));
  if (!kind) return null;
  return { id: `yt:${ep.browseEndpoint.browseId}`, kind, title, subtitle: cols.slice(1).map(text).filter(Boolean).join(' • '), art };
}

/** musicTwoRowItemRenderer: a card in a carousel or grid. */
function fromTwoRow(r) {
  const title = text(r.title);
  const art = thumbOf(r.thumbnailRenderer);
  const ep = r.navigationEndpoint;
  if (ep?.watchEndpoint?.videoId) return song(ep.watchEndpoint.videoId, title, r.subtitle?.runs || [], art, videoType(ep));
  const kind = kindOf(pageType(ep));
  if (!kind) return null;
  return { id: `yt:${ep.browseEndpoint.browseId}`, kind, title, subtitle: text(r.subtitle), art };
}

function fromPanel(p) {
  const vt = videoType(p.navigationEndpoint);
  return song(p.videoId, text(p.title), p.longBylineText?.runs || p.shortBylineText?.runs || [], thumbOf(p.thumbnail), vt,
    { duration: secs(text(p.lengthText)) });
}

function itemsOf(list = []) {
  return list.map((c) => (c.musicTwoRowItemRenderer ? fromTwoRow(c.musicTwoRowItemRenderer)
    : c.musicResponsiveListItemRenderer ? fromResponsive(c.musicResponsiveListItemRenderer)
      : c.musicNavigationButtonRenderer ? mood(c.musicNavigationButtonRenderer) : null)).filter(Boolean);
}

function mood(b) {
  const ep = b.clickCommand?.browseEndpoint;
  if (!ep) return null;
  const c = b.solid?.leftStripeColor;
  return {
    id: `yt:${ep.browseId}${ep.params ? '|' + ep.params : ''}`, kind: 'mood', title: text(b.buttonText),
    color: c ? '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0') : null,
  };
}

function shelvesOf(root) {
  const out = [];
  for (const s of walk(root, 'musicCarouselShelfRenderer')) {
    const h = s.header?.musicCarouselShelfBasicHeaderRenderer || s.header?.musicImmersiveCarouselShelfRenderer;
    const items = itemsOf(s.contents);
    const more = h?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint;
    if (items.length) out.push({ title: text(h?.title) || 'More', subtitle: text(h?.strapline), src: 'yt', items, more: more ? `yt:${more.browseId}${more.params ? '|' + more.params : ''}` : null });
  }
  for (const g of walk(root, 'gridRenderer')) {
    const items = itemsOf(g.items);
    if (items.length) out.push({ title: text(g.header?.gridHeaderRenderer?.title) || 'More', src: 'yt', items });
  }
  return out;
}

// ---- endpoints ---------------------------------------------------------------------------------------------------------

async function search(q, opts) {
  const [all, songs] = await Promise.allSettled([
    call('search', { query: q }, opts),
    call('search', { query: q, params: SONGS_FILTER }, opts),
  ]);
  const out = { top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] };
  if (songs.status === 'fulfilled') out.songs = walk(songs.value, 'musicResponsiveListItemRenderer').map(fromResponsive).filter((x) => x && x.kind === 'song');
  if (all.status === 'fulfilled') {
    const card = first(all.value, 'musicCardShelfRenderer');
    if (card) {
      const ep = card.title?.runs?.[0]?.navigationEndpoint;
      const t = ep?.watchEndpoint ? song(ep.watchEndpoint.videoId, text(card.title), card.subtitle?.runs || [], thumbOf(card.thumbnail), videoType(ep))
        : kindOf(pageType(ep)) ? { id: `yt:${ep.browseEndpoint.browseId}`, kind: kindOf(pageType(ep)), title: text(card.title), subtitle: text(card.subtitle), art: thumbOf(card.thumbnail) } : null;
      out.top = t;
    }
    for (const it of walk(all.value, 'musicResponsiveListItemRenderer').map(fromResponsive).filter(Boolean)) {
      if (it.kind === 'video') out.videos.push(it);
      else if (it.kind === 'album') out.albums.push(it);
      else if (it.kind === 'artist') out.artists.push(it);
      else if (it.kind === 'playlist') out.playlists.push(it);
      else if (it.kind === 'song' && !out.songs.some((s) => s.id === it.id)) out.songs.push(it);
    }
  }
  if (all.status === 'rejected' && songs.status === 'rejected') throw all.reason;
  return out;
}

async function suggest(q, opts) {
  const d = await call('music/get_search_suggestions', { input: q }, opts);
  return walk(d, 'searchSuggestionRenderer').map((s) => text(s.suggestion)).filter(Boolean).slice(0, 8);
}

/** Home, Explore, Charts, New releases, a mood page: shelves, following a few continuation pages. */
async function feed(browseId, params, opts, pages = 3) {
  let d = await call('browse', { browseId, ...(params ? { params } : {}) }, opts);
  const pagesSeen = [d];
  for (let i = 0; i < pages; i++) {
    const token = first(d, 'nextContinuationData')?.continuation;
    if (!token) break;
    try {
      d = await call('browse', {}, { ...opts, query: `&ctoken=${encodeURIComponent(token)}&continuation=${encodeURIComponent(token)}&type=next` });
      pagesSeen.push(d);
    } catch { break; }
  }
  const shelves = pagesSeen.flatMap(shelvesOf);
  const moods = pagesSeen.flatMap((p) => walk(p, 'musicNavigationButtonRenderer').map(mood).filter(Boolean));
  // Charts' ranked lists are musicShelfRenderer rows, not carousels.
  for (const s of pagesSeen.flatMap((p) => walk(p, 'musicShelfRenderer'))) {
    const items = itemsOf(s.contents);
    if (items.length) shelves.push({ title: text(s.title) || 'Top songs', src: 'yt', items });
  }
  return { shelves, moods };
}

/** Album, playlist, artist or any browse page: header, tracks, shelves. */
async function page(browseId, params, opts) {
  const d = await call('browse', { browseId, ...(params ? { params } : {}) }, opts);
  const h = first(d, 'musicResponsiveHeaderRenderer') || first(d, 'musicDetailHeaderRenderer') || first(d, 'musicImmersiveHeaderRenderer')
    || first(d, 'musicVisualHeaderRenderer') || first(d, 'musicEditablePlaylistDetailHeaderRenderer') || first(d, 'musicHeaderRenderer') || {};
  const isArtist = !!(first(d, 'musicImmersiveHeaderRenderer') || first(d, 'musicVisualHeaderRenderer'));
  const title = text(h.title);
  const strap = h.straplineTextOne?.runs || h.subtitle?.runs || [];
  const art = thumbOf(h.thumbnail || h.foregroundThumbnail);
  const headArtists = strap.filter((r) => kindOf(pageType(r.navigationEndpoint)) === 'artist')
    .map((r) => ({ id: `yt:${r.navigationEndpoint.browseEndpoint.browseId}`, name: r.text }));
  const kind = isArtist ? 'artist' : browseId.startsWith('MPREb') ? 'album' : browseId.startsWith('VL') || browseId.startsWith('RD') ? 'playlist' : 'page';
  const shelfRows = [...walk(d, 'musicShelfRenderer'), ...walk(d, 'musicPlaylistShelfRenderer')].flatMap((s) => s.contents || []);
  // Album rows carry no artwork or artist of their own: they inherit the album's.
  const tracks = itemsOf(shelfRows).filter((t) => t.kind === 'song' || t.kind === 'video').map((t) => ({
    ...t,
    art: t.art || art,
    artists: t.artists.length ? t.artists : headArtists,
    artist: t.artist || headArtists.map((a) => a.name).join(', '),
    album: t.album || (kind === 'album' ? title : ''),
    albumId: t.albumId || (kind === 'album' ? `yt:${browseId}` : null),
  }));
  return {
    id: `yt:${browseId}${params ? '|' + params : ''}`, kind, title,
    subtitle: [text(h.straplineTextOne), text(h.subtitle), text(h.secondSubtitle)].filter(Boolean).join(' • '),
    description: text(first(h, 'description') || h.description).slice(0, 600),
    art, tracks, shelves: shelvesOf(d),
  };
}

/** Up next / radio for a song: what YouTube Music would play after it (Infinite play, Related). */
async function next(videoId, opts) {
  if (!VIDEO_ID.test(videoId)) throw new Error('bad id');
  const d = await call('next', {
    videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true,
    enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
  }, opts);
  const tracks = walk(d, 'playlistPanelVideoRenderer').map(fromPanel).filter(Boolean);
  return { tracks: tracks.filter((t) => t.videoId !== videoId), seed: tracks.find((t) => t.videoId === videoId) || null };
}

module.exports = { search, suggest, feed, page, next, VIDEO_ID };
