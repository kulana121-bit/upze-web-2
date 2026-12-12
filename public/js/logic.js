// UpZe Web — the Android app's pure taste logic (logic/Taste.kt, TimeOfDay, data/HomeFeed.kt HomePersonal +
// HomeContextShelves, logic/Diversity.kt, SearchTop.kt, ErrorSkipGuard.kt, Wrapped.kt), ported to plain JS.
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

// ---- Time of day (TimeOfDay) ------------------------------------------------------------------------------------------
export const PARTS = [
  { id: 'morning', label: 'Morning', shelf: 'Your morning picks' },
  { id: 'afternoon', label: 'Afternoon', shelf: 'Afternoon focus' },
  { id: 'evening', label: 'Evening', shelf: 'Your evening picks' },
  { id: 'night', label: 'Late night', shelf: 'Late-night chill' },
];
export const partOfHour = (h) => (h >= 5 && h < 12 ? 0 : h >= 12 && h < 17 ? 1 : h >= 17 && h < 22 ? 2 : 3);
export const partNow = (ms = Date.now()) => partOfHour(new Date(ms).getHours());
/** Laplace-smoothed: how much more (> 1) or less (< 1) than its overall share a song is played in [part]. */
export function affinity(b, part) {
  if (!b) return 1; const total = b.reduce((a, x) => a + x, 0);
  if (total <= 0) return 1;
  return ((b[part] || 0) + 1) / (total + 4) * 4;
}
export function artistAffinity(stats, part) {
  const sum = new Map();
  for (const s of stats) {
    if (!s.dp) continue;
    for (const a of artists(s.t)) { const acc = sum.get(a) || [0, 0, 0, 0]; s.dp.forEach((v, i) => { acc[i] += v || 0; }); sum.set(a, acc); }
  }
  const out = new Map(); for (const [a, b] of sum) out.set(a, affinity(b, part)); return out;
}
const daypartBoost = (aff) => (aff > 1 ? Math.min(0.4, (aff - 1) * 0.4) : -Math.min(0.1, (1 - aff) * 0.1));
/** Songs the user tends to play at this part of the day (2+ plays in it, above their overall share). */
export function picksFor(stats, part, now, limit = 20) {
  const rows = [];
  for (const s of stats) {
    const inPart = s.dp?.[part] || 0;
    if (inPart < 2) continue;
    const a = affinity(s.dp, part); if (a <= 1) continue;
    rows.push([s.t, inPart * a * decay(s.last || 0, now)]);
  }
  rows.sort((x, y) => y[1] - x[1]);
  const seen = new RecordingSet();
  return rows.map((r) => r[0]).filter((t) => seen.add(t)).slice(0, limit);
}

// ---- Autoplay ranking (Taste.autoplayRankedDetailed) + Diversity -----------------------------------------------------
const prior = (i) => 1 / Math.pow(1 + i, 0.6);
/**
 * Dedupes [candidates] against the queue, recent history and each other (same id or same recording), then scores:
 * prior(rank) + artist + liked + love + time of day − artist skips − song skip penalty. Best first, stable.
 */
export function rankCandidates(candidates, { queue = [], recent = [], weights, likedIds, sig, dayAff, blocked } = {}) {
  const seenIds = new Set(); const seenKeys = new RecordingSet();
  for (const t of [...queue, ...recent]) { seenIds.add(t.id); seenKeys.add(t); }
  const unique = candidates.filter((t) => t?.title && !seenIds.has(t.id) && (seenIds.add(t.id), true) && seenKeys.add(t) && !isBlocked(t, blocked));
  if (!unique.length) return [];
  let maxW = 0; for (const v of (weights || new Map()).values()) maxW = Math.max(maxW, v); maxW = maxW || 1;
  return unique.map((t, i) => {
    const a = artists(t); const k = recKey(t);
    const aw = Math.max(0, ...a.map((x) => weights?.get(x) || 0));
    const tod = dayAff?.size ? daypartBoost(Math.max(1e-9, ...a.map((x) => dayAff.get(x) || 1))) : 0;
    const love = sig?.love?.get(k) || 0;
    const skip = sig ? Math.max(0, ...a.map((x) => sig.artistSkip.get(x) || 0)) + (sig.skipPenalty.get(k) || 0) : 0;
    const sc = 1.0 * prior(i) + 0.55 * (aw / maxW) + (likedIds?.has(t.id) ? 0.45 : 0) + 0.4 * love + tod - skip;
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
export function ago(at, now = Date.now()) {
  const m = Math.max(0, now - at) / 6e4;
  if (m < 2) return 'Just now'; if (m < 60) return `${Math.floor(m)} min ago`; if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  if (m < 2880) return 'Yesterday'; if (m < 10080) return `${Math.floor(m / 1440)} days ago`;
  if (m < 86400) { const w = Math.floor(m / 10080); return `${w} week${w > 1 ? 's' : ''} ago`; }
  return 'Earlier';
}
/** "Your top artists": songs grouped by main artist, ranked by decayed plays; needs 3 artists with 3+ plays. */
export function topArtists(stats, now, { minPlays = 3, minArtists = 3, limit = 12 } = {}) {
  const groups = new Map();
  for (const s of stats) { if (!(s.plays > 0) || !s.t?.artist) continue; const k = mainArtistKey(s.t.artist); if (!k) continue; (groups.get(k) || groups.set(k, []).get(k)).push(s); }
  const rows = [];
  for (const ss of groups.values()) {
    const plays = ss.reduce((a, s) => a + s.plays, 0); if (plays < minPlays) continue;
    const sc = ss.reduce((a, s) => a + (s.plays + 2 * (s.repeats || 0)) * decay(s.last || 0, now), 0);
    const songs = ss.slice().sort((a, b) => b.plays - a.plays);
    const id = songs.map((s) => s.t.artists?.find((a) => a.id)?.id).find(Boolean) || null;
    rows.push([{ name: mainArtistDisplay(songs[0].t.artist), id, art: songs.find((s) => s.t.art)?.t.art || '', plays, tracks: songs.map((s) => s.t) }, sc]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  return rows.length < minArtists ? [] : rows.slice(0, limit).map((r) => r[0]);
}
/** "Made for you": one Daily Mix per top artist (each with 2+ songs), billed "A, B and C". */
export function dailyMixes(top, limit = 4) {
  const usable = top.filter((a) => a.tracks.length >= 2);
  if (usable.length < 2) return [];
  return usable.slice(0, limit).map((a, i) => {
    const others = usable.filter((x) => x.name !== a.name).slice(i, i + 2).map((x) => x.name);
    const ns = [a.name, ...others];
    return { n: i + 1, title: `Daily Mix ${i + 1}`, names: ns.length >= 3 ? `${ns[0]}, ${ns[1]} and ${ns[2]}` : ns.join(' and '), art: a.art, seeds: a.tracks.slice(0, 6) };
  });
}
/** "Forgotten favourites": played 3+ times, not in 21+ days. */
export function forgotten(stats, now, limit = 20) {
  const cut = now - 21 * DAY;
  const rows = stats.filter((s) => s.plays >= 3 && s.last > 0 && s.last < cut).sort((a, b) => b.plays - a.plays).map((s) => s.t);
  return rows.length < 4 ? [] : rows.slice(0, limit);
}
/** "Rewind": the 365-day favourites not played in the last 30 days. */
export function rewind(stats, history, now, limit = 20) {
  const cut = now - 30 * DAY;
  const recent = new Set(history.filter((h) => h.at >= cut).map((h) => h.id));
  const seen = new RecordingSet();
  const rows = stats.filter((s) => s.plays > 0 && s.last > 0 && s.last < cut && !recent.has(s.t.id))
    .map((s) => [s.t, decay(s.last, now, 365) * (s.plays + 2 * (s.repeats || 0))]).sort((a, b) => b[1] - a[1])
    .map((r) => r[0]).filter((t) => seen.add(t)).slice(0, limit);
  return rows.length < 4 ? [] : rows;
}
/** The newest YouTube song in History, the seed for "More like …". */
export const moreLikeSeed = (history) => history.find((t) => t.src === 'yt' && t.kind !== 'video') || null;
/** "Because you played …" seed: the most recent song played at least twice. */
export const becauseSeed = (stats) => stats.filter((s) => s.plays >= 2 && s.t.kind !== 'video').sort((a, b) => b.last - a.last)[0]?.t || null;
export const shortTitle = (s, max = 28) => { s = String(s || '').trim(); return s.length <= max ? s : s.slice(0, max).trimEnd() + '…'; };

/** Daylist: the listener's own played songs ranked for this moment, with the autoplay diversity pass. Needs 30 played songs. */
export function daylist(stats, liked, now, blocked, batch = 20) {
  const played = stats.filter((s) => s.plays > 0 && s.t.kind !== 'video' && !isBlocked(s.t, blocked));
  if (played.length < 30) return null;
  const d = new Date(now); const part = partOfHour(d.getHours()); const wd = d.getDay(); const weekday = wd > 0 && wd < 6;
  const title = weekday ? ['Morning starter', 'Afternoon focus', 'Evening wind-down', PARTS[3].shelf][part]
    : part === 3 ? (wd === 6 ? 'Saturday night' : 'Sunday night') : PARTS[part].shelf;
  played.sort((a, b) => score(b, false, 0, now) - score(a, false, 0, now));
  const ranked = rankCandidates(played.map((s) => s.t), {
    weights: artistWeights(stats, liked, now), likedIds: new Set(liked.map((t) => t.id)), sig: signals(stats, liked, now), dayAff: artistAffinity(stats, part),
  });
  const tracks = diversify(ranked, batch, { playedIds: new Set(played.map((s) => s.t.id)), exploreShare: 0 });
  return tracks.length ? { title, sub: 'Changes through the day', tracks } : null;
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

// ---- Wrapped (Wrapped.kt): stats for a week / month / year / all time from the play log --------------------------------
export function wrapped(log, tracksById, range = 'month', now = Date.now()) {
  const since = range === 'week' ? now - 7 * DAY : range === 'month' ? now - 30 * DAY : range === 'year' ? now - 365 * DAY : 0;
  const rows = log.filter((r) => r[1] >= since);
  const songs = new Map(); const arts = new Map(); const days = new Set(); const tod = [0, 0, 0, 0];
  let seconds = 0; let prev = null; const repeats = new Map();
  for (const [id, at] of rows) {
    const t = tracksById[id]?.t; if (!t) continue;
    songs.set(id, (songs.get(id) || 0) + 1);
    const a = mainArtistDisplay(t.artist); if (a) { const k = mainArtistKey(t.artist); const cur = arts.get(k) || { name: a, n: 0, art: t.art, id: t.artists?.find((x) => x.id)?.id || null }; cur.n++; arts.set(k, cur); }
    const d = new Date(at); days.add(d.toDateString()); tod[partOfHour(d.getHours())]++;
    seconds += t.duration || 180;
    if (prev === id) repeats.set(id, (repeats.get(id) || 0) + 1);
    prev = id;
  }
  // Streak: consecutive days ending today (or yesterday) across the whole log.
  const all = new Set(log.map((r) => new Date(r[1]).toDateString()));
  let streak = 0; const d = new Date(now);
  if (!all.has(d.toDateString())) d.setDate(d.getDate() - 1);
  while (all.has(d.toDateString())) { streak++; d.setDate(d.getDate() - 1); }
  const topSongs = [...songs].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => ({ track: tracksById[id].t, n }));
  const topArtistsW = [...arts.values()].sort((a, b) => b.n - a.n).slice(0, 10);
  const rep = [...repeats].sort((a, b) => b[1] - a[1])[0];
  const fav = tod.indexOf(Math.max(...tod));
  return {
    plays: rows.length, songs: songs.size, days: days.size, streak, seconds, topSongs, topArtists: topArtistsW, tod,
    favTime: rows.length ? PARTS[fav].label : '', mostRepeated: rep ? { track: tracksById[rep[0]]?.t, n: rep[1] + 1 } : null,
  };
}
