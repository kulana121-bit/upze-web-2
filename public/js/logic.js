// UpZe Web Lite — pure taste logic kept for Infinite play + search ranking (Taste/Diversity/SearchTop/ErrorSkipGuard).
// No DOM, no storage, no network: every function takes plain data and returns plain data, so it stays cheap.

const DAY = 864e5;

// ---- Names: one normalisation for artists / titles / recordings ------------------------------------------------------
const MARKS = /[\u0300-\u036f]/g;
const NOISE = /[([{【][^)\]}】]*(official|video|lyric|audio|visualizer|full song|hd|4k|remaster(ed)?|from|feat\.?|ft\.?)[^)\]}】]*[)\]}】]/gi;
export const norm = (s) => String(s || '').normalize('NFKD').replace(MARKS, '').toLowerCase().replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export const nameKey = (s) => norm(s).replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim();
/** Artist keys of a credit line: "A, B & C feat. D" → [a, b, c, d]. A "- Topic" / "VEVO" channel name is cleaned. */
export function artistKeys(artist) {
  return norm(artist).replace(/\s*-\s*topic$/, '').replace(/vevo$/, '')
    .split(/\s*(?:,|&|\band\b|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\/)\s*/)
    .map((a) => nameKey(a)).filter(Boolean).slice(0, 6);
}
export const mainArtistKey = (artist) => artistKeys(artist)[0] || '';
export const mainArtistDisplay = (artist) => String(artist || '').replace(/\s*-\s*Topic$/i, '').split(/\s*(?:,|&|\sfeat\.?\s|\sft\.?\s|\sx\s)\s*/i)[0].trim();
/** Title key without "(Official Video)", "[Lyrics]" and the like. */
export const titleKey = (title) => nameKey(String(title || '').replace(NOISE, '').replace(/\s[-|]\s.*(official|video|lyric).*$/i, ''));
/** One recording: title + main artist (a live take and a remix keep their words, so they stay apart). */
export const recKey = (t) => titleKey(t?.title) + '|' + mainArtistKey(t?.artist);
/** Recording set with the app's 4 s duration guard: same key but very different lengths are different recordings. */
export class RecordingSet {
  constructor() { this.m = new Map(); }
  add(t) {
    const k = recKey(t); const d = t?.duration || 0;
    const prev = this.m.get(k);
    if (prev) { if (!d || prev.some((x) => !x || Math.abs(x - d) <= 4)) return false; prev.push(d); return true; }
    this.m.set(k, [d]); return true;
  }
}
const artists = (t) => artistKeys(t?.artist);

// ---- Taste (Taste.kt) -----------------------------------------------------------------------------------------------
export const HALF_LIFE_DAYS = 21;
export const LIKED_BONUS = 3;
export const COUNT_AFTER_S = 30;
/** A play counts after 30 s of listening, or half the song when it is shorter than a minute. */
export const countThreshold = (durationS) => (durationS > 0 && durationS < COUNT_AFTER_S * 2 ? durationS / 2 : COUNT_AFTER_S);
export const decay = (lastMs, nowMs, halfLife = HALF_LIFE_DAYS) => Math.exp(-Math.LN2 * (Math.max(0, nowMs - lastMs) / DAY) / halfLife);
/** v5.14 multi-timescale blend (7 / 30 / 365 days). */
const blendDecay = (lastMs, nowMs) => 0.5 * decay(lastMs, nowMs, 7) + 0.35 * decay(lastMs, nowMs, 30) + 0.15 * decay(lastMs, nowMs, 365);

export function score(s, liked, likedAt, now) {
  const base = (s?.plays || 0) + 2 * (s?.repeats || 0) + (liked ? LIKED_BONUS : 0);
  const last = Math.max(s?.last || 0, liked ? likedAt : 0);
  return base * decay(last, now);
}

/** "On repeat": played 2+ times, repeated, or liked; plays + 2×repeats + like bonus, decayed by recency. */
export function favourites(stats, liked, now, limit = 20) {
  const likedIds = new Set(liked.map((t) => t.id));
  const byId = new Map(stats.map((s) => [s.t.id, s]));
  const ids = new Set([...byId.keys(), ...likedIds]);
  const rows = [];
  for (const id of ids) {
    const s = byId.get(id); const isLiked = likedIds.has(id);
    if (!isLiked && (!s || (s.plays < 2 && !s.repeats))) continue;
    const t = s?.t || liked.find((x) => x.id === id);
    rows.push([t, score(s, isLiked, now - DAY * 3, now)]);
  }
  rows.sort((a, b) => b[1] - a[1] || String(a[0].title).localeCompare(b[0].title));
  const seen = new RecordingSet();
  return rows.map((r) => r[0]).filter((t) => seen.add(t)).slice(0, limit);
}

/** Artist key → weight (blended decay of plays + 2×repeats, +3 per liked song). */
export function artistWeights(stats, liked, now) {
  const w = new Map();
  for (const s of stats) {
    const v = ((s.plays || 0) + 2 * (s.repeats || 0)) * blendDecay(s.last || 0, now);
    if (v > 0) for (const a of artists(s.t)) w.set(a, (w.get(a) || 0) + v);
  }
  for (const t of liked) for (const a of artists(t)) w.set(a, (w.get(a) || 0) + LIKED_BONUS * 0.4);
  return w;
}

/** Personal signals: song love (0..1), skip penalties, artist skip rate (needs enough starts, so one early skip never punishes). */
export function signals(stats, liked, now) {
  const likedIds = new Set(liked.map((t) => t.id));
  const love = new Map(); let maxLove = 0;
  const skipPenalty = new Map(); const aStarts = new Map(); const aPlays = new Map();
  for (const s of stats) {
    const k = recKey(s.t);
    const l = ((s.plays || 0) + 2 * (s.repeats || 0)) * blendDecay(s.last || 0, now);
    if (l > 0) { love.set(k, (love.get(k) || 0) + l); maxLove = Math.max(maxLove, love.get(k)); }
    const n = s.starts || 0; if (n <= 0) continue;
    const plays = Math.min(s.plays || 0, n);
    if (n >= 3 && !likedIds.has(s.t.id) && plays <= n * 0.34) {
      const days = Math.max(0, now - (s.lastStart || now)) / DAY;
      skipPenalty.set(k, (skipPenalty.get(k) || 0) + 0.5 * Math.pow(0.5, days / 60));
    }
    for (const a of artists(s.t)) { aStarts.set(a, (aStarts.get(a) || 0) + n); aPlays.set(a, (aPlays.get(a) || 0) + plays); }
  }
  const artistSkip = new Map();
  for (const [a, n] of aStarts) {
    if (n < 6) continue;
    const rate = 1 - (aPlays.get(a) || 0) / n;
    if (rate > 0.5) artistSkip.set(a, Math.min(0.5, rate - 0.5));
  }
  if (maxLove > 0) for (const [k, v] of love) love.set(k, v / maxLove);
  return { love, skipPenalty, artistSkip };
}

// ---- Autoplay ranking (Taste.autoplayRankedDetailed) + Diversity -----------------------------------------------------
const prior = (i) => 1 / Math.pow(1 + i, 0.6);
/**
 * Dedupes [candidates] against the queue, recent history and each other (same id or same recording), then scores:
 * prior(rank) + artist + liked + love − artist skips − song skip penalty. Best first, stable.
 */
export function rankCandidates(candidates, { queue = [], recent = [], weights, likedIds, sig, blocked } = {}) {
  const seenIds = new Set(); const seenKeys = new RecordingSet();
  for (const t of [...queue, ...recent]) { seenIds.add(t.id); seenKeys.add(t); }
  const unique = candidates.filter((t) => t?.title && !seenIds.has(t.id) && (seenIds.add(t.id), true) && seenKeys.add(t) && !isBlocked(t, blocked));
  if (!unique.length) return [];
  let maxW = 0; for (const v of (weights || new Map()).values()) maxW = Math.max(maxW, v); maxW = maxW || 1;
  return unique.map((t, i) => {
    const a = artists(t); const k = recKey(t);
    const aw = Math.max(0, ...a.map((x) => weights?.get(x) || 0));
    const love = sig?.love?.get(k) || 0;
    const skip = sig ? Math.max(0, ...a.map((x) => sig.artistSkip.get(x) || 0)) + (sig.skipPenalty.get(k) || 0) : 0;
    const sc = 1.0 * prior(i) + 0.55 * (aw / maxW) + (likedIds?.has(t.id) ? 0.45 : 0) + 0.4 * love - skip;
    return { t, s: sc, i };
  }).sort((x, y) => y.s - x.s || x.i - y.i);
}
/** Diversity: at most 3 per main artist in a batch, never the same main artist twice in a row, ~15 % never-played. */
export function diversify(ranked, n, { playedIds = new Set(), exploreShare = 0.15 } = {}) {
  const pool = ranked.slice();
  const reserve = Math.round(n * exploreShare);
  const fresh = pool.filter((r) => !playedIds.has(r.t.id)).slice(0, reserve).map((r) => r.t.id);
  const out = []; const per = new Map();
  const ok = (t) => { const a = mainArtistKey(t.artist); return (per.get(a) || 0) < 3 && (out.length === 0 || mainArtistKey(out[out.length - 1].artist) !== a); };
  const take = (r) => { out.push(r.t); const a = mainArtistKey(r.t.artist); per.set(a, (per.get(a) || 0) + 1); pool.splice(pool.indexOf(r), 1); };
  // Reserved exploration slots spread through the batch (every ~6th pick).
  let guard = 0;
  while (out.length < n && pool.length && guard++ < 500) {
    const wantFresh = fresh.length && out.length % 6 === 3;
    let r = wantFresh ? pool.find((x) => fresh.includes(x.t.id) && ok(x.t)) : null;
    if (r) fresh.splice(fresh.indexOf(r.t.id), 1);
    r = r || pool.find((x) => ok(x.t));
    if (!r) { r = pool[0]; }
    take(r);
  }
  return out;
}
/** The next radio seed: the unused recent pick closest to the user's taste (later picks win ties). */
export function nextSeed(picked, used, weights, sig) {
  let maxW = 0; for (const v of weights.values()) maxW = Math.max(maxW, v); maxW = maxW || 1;
  let best = null; let bs = -1e9;
  picked.forEach((t, i) => {
    if (used.has(t.id)) return;
    const a = artists(t);
    const s = Math.max(0, ...a.map((x) => weights.get(x) || 0)) / maxW + 0.4 * (sig?.love?.get(recKey(t)) || 0) + i * 1e-6;
    if (s > bs) { bs = s; best = t; }
  });
  return best;
}

// ---- Not interested -------------------------------------------------------------------------------------------------
export function isBlocked(t, blocked) {
  if (!blocked || !t) return false;
  if (blocked.songs?.includes(t.id)) return true;
  if (blocked.artists?.length) { const a = artists(t); if (a.some((x) => blocked.artists.includes(x))) return true; }
  return false;
}
export const unblocked = (list, blocked) => (blocked && (blocked.songs?.length || blocked.artists?.length) ? list.filter((t) => !isBlocked(t, blocked)) : list);

// ---- Home personal rows (HomePersonal) ------------------------------------------------------------------------------
export function greeting(h = new Date().getHours()) {
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 22 ? 'Good evening' : 'Late night vibes';
}
// ---- Search re-rank (SearchTop.rerank) ------------------------------------------------------------------------------
/** Exact artist matches first, then source order with a small personal lift (artist weight 70 %, liked 30 %, max 0.25). */
export function rerankSearch(query, results, weights, likedIds) {
  if (!results || results.length < 2 || !query.trim() || (!weights.size && !likedIds.size)) return results;
  const q = nameKey(query); if (!q) return results;
  const words = q.split(' ').filter(Boolean).length;
  let maxW = 0; for (const v of weights.values()) maxW = Math.max(maxW, v); maxW = maxW || 1;
  const has = (hay, needle) => hay === needle || ` ${hay} `.includes(` ${needle} `);
  const n = results.length;
  return results.map((t, i) => {
    const a = artists(t); const exact = a.includes(q);
    let intent = 0;
    if (!exact && words <= 2) { const ao = a.some((x) => has(x, q)) || has(nameKey(t.album || ''), q); if (ao && !has(nameKey(t.title), q)) intent = 0.5; }
    const aw = Math.max(0, ...a.map((x) => weights.get(x) || 0));
    const lift = 0.25 * (0.7 * Math.min(1, aw / maxW) + 0.3 * (likedIds.has(t.id) ? 1 : 0));
    return { t, i, tier: exact ? 0 : 1, s: 1 - i / n + intent + lift };
  }).sort((x, y) => x.tier - y.tier || y.s - x.s || x.i - y.i).map((r) => r.t);
}

// ---- Error skip guard (ErrorSkipGuard.kt) ---------------------------------------------------------------------------
/** Counts automatic "skip the song that failed" hops; only 3 s of real playback on a later song clears it. */
export class ErrorSkipGuard {
  constructor(max = 5) { this.max = max; this.count = 0; this.proofFor = null; this.from = -1; }
  allow() { return this.count < this.max; }
  record() { this.count++; this.proofFor = null; this.from = -1; }
  observe(id, pos, playing) {
    if (!this.count || !id || !playing) return;
    if (id !== this.proofFor || this.from < 0 || pos < this.from) { this.proofFor = id; this.from = pos; return; }
    if (pos - this.from >= 3) { this.count = 0; this.proofFor = null; this.from = -1; }
  }
}

