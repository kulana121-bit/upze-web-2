// Offline downloads: song audio blobs in IndexedDB, keyed by track id.
// JioSaavn tracks carry their own stream URLs (track.urls, saavncdn allows CORS, so fetch can read them).
// YouTube tracks have no downloadable URL here — the caller resolves a JioSaavn match first
// (api.match(t, 'js')) and passes it as { track } or a direct { url }; the download is still stored
// under the original track's id, so isDownloaded(ytId) / downloadUrl(ytId) work for playback.
// Standalone on purpose: no imports at all. player.js will import this module, so importing
// ui.js/player.js (or anything that reaches them) would be circular; callers toast the errors.

const DB_NAME = 'upze-web2-downloads';
const STORE = 'tracks';

// ---- IndexedDB plumbing -------------------------------------------------------------------------------------------------
let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { dbPromise = null; return reject(new Error('Downloads are not supported in this browser (no IndexedDB)')); }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(new Error('Could not open downloads storage: ' + (req.error?.message || 'unknown error'))); };
  });
  return dbPromise;
}

/** Run one request in a transaction; resolves with the request result once the transaction commits. */
async function tx(mode, run) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    let req;
    try { req = run(t.objectStore(STORE)); } catch (e) { return reject(e); }
    let result;
    if (req) {
      req.onsuccess = () => { result = req.result; };
      req.onerror = () => reject(req.error || new Error('Downloads storage request failed'));
    }
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('Downloads storage transaction failed'));
    t.onabort = () => reject(t.error || new Error('Downloads storage transaction aborted'));
  });
}

// ---- track meta -----------------------------------------------------------------------------------------------------------------
/** Stored meta mirrors store.js lean() — same fields, never the blob, never ad-hoc extras. */
function metaTrack(t) {
  const artists = (t.artists || []).map((a) => (typeof a === 'string' ? { id: null, name: a } : { id: a?.id ?? null, name: a?.name || '' })).filter((a) => a.name).slice(0, 4);
  return {
    id: t.id, kind: t.kind === 'video' ? 'video' : 'song', src: t.src, videoId: t.videoId, title: t.title,
    artist: t.artist || artists.map((a) => a.name).join(', '), artists,
    album: t.album || '', albumId: t.albumId || null, duration: t.duration || t.dur || 0,
    art: t.art || '', explicit: !!t.explicit, urls: t.urls || undefined,
  };
}

/** Highest-quality stream URL a track carries (urls: [{ q: kbps, url }]), or null. */
function bestUrl(t) {
  const urls = (t?.urls || []).filter((u) => u && typeof u.url === 'string' && u.url);
  if (!urls.length) return null;
  return [...urls].sort((a, b) => (parseInt(b.q) || 0) - (parseInt(a.q) || 0))[0].url;
}

const report = (fn, info) => { try { fn?.(info); } catch { /* a broken progress callback must not kill the download */ } };

async function fetchBlob(url, track, onProgress) {
  const title = track.title || track.id;
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`Download failed for "${title}": network error, or the stream host blocked the request (${e.message || e})`, { cause: e });
  }
  if (!res.ok) throw new Error(`Download failed for "${title}": HTTP ${res.status} — the stream link may have expired; try again`);
  const total = Number(res.headers.get('content-length')) || 0;
  const type = res.headers.get('content-type') || 'audio/mp4';
  const progress = (loaded, tot = total) => report(onProgress, { track, loaded, total: tot, ratio: tot ? loaded / tot : null });
  progress(0);
  if (!res.body?.getReader) { // very old browser: no streaming reader, take the whole blob at once
    const blob = await res.blob();
    progress(blob.size, total || blob.size);
    return blob;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      progress(loaded);
    }
  } catch (e) {
    throw new Error(`Download interrupted for "${title}" at ${fmtSize(loaded)}${total ? ' of ' + fmtSize(total) : ''} (${e.message || e})`, { cause: e });
  }
  const blob = new Blob(chunks, { type });
  progress(blob.size, total || blob.size);
  return blob;
}

// ---- public API -------------------------------------------------------------------------------------------------------------------
const urlCache = new Map(); // id -> object URL (revoked on delete / re-download)

/**
 * Download one track into IndexedDB. Returns the stored record { id, track, blob, size, ts }.
 * Already-downloaded tracks return the existing record without fetching (pass { force: true } to re-download).
 * Options: { onProgress({ track, loaded, total, ratio }), url, track, force }
 *   url / track override where the audio comes from — required for YouTube tracks (no urls of their own):
 *   pass a resolved JioSaavn match as { track: saavnTrack } or its stream as { url }.
 *   The record is always keyed by the first argument's id, with its meta.
 * Throws an Error with a user-readable message on any failure; nothing is stored then.
 */
export async function downloadTrack(track, { onProgress, url, track: sourceTrack, force = false } = {}) {
  if (!track?.id) throw new Error('Nothing to download: track has no id');
  if (!force) {
    const existing = await getDownload(track.id);
    if (existing?.blob) return existing;
  }
  const src = url || bestUrl(sourceTrack) || bestUrl(track);
  if (!src) {
    throw new Error(track.src === 'yt' || track.videoId
      ? `Can't download "${track.title || track.id}" directly from YouTube — resolve a JioSaavn match first and pass it as { track } or { url }`
      : `No stream URL available to download "${track.title || track.id}"`);
  }
  const blob = await fetchBlob(src, track, onProgress);
  if (!blob.size) throw new Error(`Download failed for "${track.title || track.id}": the stream returned no audio`);
  const record = { id: track.id, track: metaTrack(track), blob, size: blob.size, ts: Date.now() };
  try {
    await tx('readwrite', (s) => s.put(record));
  } catch (e) {
    if (e?.name === 'QuotaExceededError') throw new Error('Not enough storage for this download — delete some downloads and try again', { cause: e });
    throw new Error('Could not save the download: ' + (e?.message || e), { cause: e });
  }
  const stale = urlCache.get(track.id);
  if (stale) { URL.revokeObjectURL(stale); urlCache.delete(track.id); }
  navigator.storage?.persist?.().catch(() => {}); // best effort: keep downloads from being evicted
  return record;
}

/** All downloads, newest first, as { id, track, size, ts } (no blob — use getDownload/downloadUrl for audio). */
export async function listDownloads() {
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all
    .map(({ id, track, size, ts, blob }) => ({ id, track, size: size ?? blob?.size ?? 0, ts: ts || 0 }))
    .sort((a, b) => b.ts - a.ts);
}

/** Full stored record { id, track, blob, size, ts }, or null. */
export async function getDownload(id) {
  if (!id) return null;
  return (await tx('readonly', (s) => s.get(id))) || null;
}

export async function isDownloaded(id) {
  if (!id) return false;
  return (await tx('readonly', (s) => s.getKey(id))) !== undefined;
}

/** Delete a download (revoking its cached object URL). Returns true if one existed. Stop playback of it first. */
export async function deleteDownload(id) {
  if (!id) return false;
  const existed = await isDownloaded(id);
  await tx('readwrite', (s) => s.delete(id));
  const cached = urlCache.get(id);
  if (cached) { URL.revokeObjectURL(cached); urlCache.delete(id); }
  return existed;
}

/**
 * Object URL for offline playback, cached per id (same URL on repeat calls until delete/re-download).
 * Returns null — never throws — when the track isn't downloaded or storage is unavailable,
 * so the player can fall back to streaming without a try/catch.
 */
export async function downloadUrl(id) {
  if (!id) return null;
  const cached = urlCache.get(id);
  if (cached) return cached;
  try {
    const record = await getDownload(id);
    if (!record?.blob) return null;
    const url = URL.createObjectURL(record.blob);
    urlCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/** Total bytes held by downloads. */
export async function totalSize() {
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all.reduce((sum, r) => sum + (r.size ?? r.blob?.size ?? 0), 0);
}

export function fmtSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} ${units[i]}`;
}

/**
 * Download many tracks one at a time (gentle on data/storage), continuing past failures.
 * Entries are tracks, or { track, url } / { track, sourceTrack } wrappers (url/sourceTrack as in downloadTrack).
 * options.resolve(track) may return a URL string, { url }, { track: saavnTrack }, or a saavn track —
 * use it to resolve YouTube tracks to JioSaavn matches just before their turn.
 * onProgress({ phase: 'start'|'progress'|'done'|'failed', index, count, track, loaded, total, ratio, completed, failed })
 * Returns { downloaded: [{ id, track, size, ts }], failures: [{ id, title, error }] } (error is a message string).
 */
export async function downloadMany(tracks, onProgress, { resolve, force = false } = {}) {
  const seen = new Set();
  const queue = (tracks || [])
    .map((entry) => (entry?.track?.id ? entry : { track: entry }))
    .filter(({ track }) => track?.id && !seen.has(track.id) && seen.add(track.id));
  const downloaded = [];
  const failures = [];
  for (let index = 0; index < queue.length; index++) {
    const entry = queue[index];
    const { track } = entry;
    const base = { index, count: queue.length, track, completed: downloaded.length, failed: failures.length };
    report(onProgress, { ...base, phase: 'start', loaded: 0, total: 0, ratio: null });
    try {
      let opts = { url: entry.url, track: entry.sourceTrack || (entry.track !== track ? entry.track : undefined), force };
      if (!opts.url && !bestUrl(opts.track) && !bestUrl(track) && resolve) {
        const r = await resolve(track);
        if (typeof r === 'string') opts = { ...opts, url: r };
        else if (r?.url || r?.track) opts = { ...opts, url: r.url, track: r.track };
        else if (r?.urls) opts = { ...opts, track: r };
      }
      const record = await downloadTrack(track, {
        ...opts,
        onProgress: (p) => report(onProgress, { ...base, phase: 'progress', loaded: p.loaded, total: p.total, ratio: p.ratio }),
      });
      downloaded.push({ id: record.id, track: record.track, size: record.size, ts: record.ts });
      report(onProgress, { ...base, phase: 'done', loaded: record.size, total: record.size, ratio: 1, completed: downloaded.length });
    } catch (e) {
      failures.push({ id: track.id, title: track.title || '', error: e?.message || String(e) });
      report(onProgress, { ...base, phase: 'failed', loaded: 0, total: 0, ratio: null, failed: failures.length, error: e?.message || String(e) });
    }
  }
  return { downloaded, failures };
}
