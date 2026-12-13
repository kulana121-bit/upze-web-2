// Home (Focus Bento, HomeSpotlight.kt), Explore (Browse, Explore.kt), Library (Library.kt), Albums & artists, Your
// stats (WrappedScreen.kt) and "See all" shelves — laid out like the Android app, light on the browser.
import * as api from './api.js?v=22';
import * as S from './store.js?v=22';
import * as L from './logic.js?v=22';
import { icon } from './icons.js?v=22';
import { player } from './player.js?v=22';
import {
  $, esc, img, imgBig, fmt, reg, listOf, cardRow, quickPicks, shelf, skeleton, emptyState, card, trackRow, tracksBlock,
  toast, go, applyTheme, artColors, dialog, menu, prompt,
} from './ui.js?v=22';
import { nextToken, currentToken } from './views.js?v=22';

const view = () => $('#view');
const isTrack = (x) => x && (x.kind === 'song' || x.kind === 'video');
let token = 0;
const fresh = () => (token = nextToken());
const alive = (t) => t === token && t === currentToken();
const errorBlock = (e) => emptyState('cloud_off', "Couldn't load this", e?.message || String(e), '<button class="btn tonal" data-retry>Retry</button>');
// Same song from two sources has two ids, so dedupe on the recording (title + main artist) too —
// Home shelves were showing e.g. "Tum Hi Ho" three times (audit 2026-12-12).
// Shelf dedupe keys: id + recording (title + ALL artists sorted, so credit order
// "A, B" vs "B, A" still matches) + title+exact duration (same recording listed
// under two albums). recKey alone missed reordered credits (audit 2026-12-13).
const shelfKeys = (t) => {
  const keys = [t.id];
  if (isTrack(t) && t.title) {
    const tk = L.titleKey(t.title);
    if (tk) {
      keys.push('rec2:' + tk + '|' + L.artistKeys(t.artist).sort().join(','));
      if (t.duration) keys.push('recd:' + tk + '|' + t.duration);
    }
  }
  return keys.filter(Boolean);
};
const dedupe = (list) => { const seen = new Set(); return list.filter((t) => { if (!t) return false; const keys = shelfKeys(t); if (keys.some((k) => seen.has(k))) return false; keys.forEach((k) => seen.add(k)); return true; }); };

// ---- "See all" for any song shelf ------------------------------------------------------------------------------------
let shelfStash = null;
export function openShelf(title, items, sub = '') { shelfStash = { title, items, sub }; go('#/shelf/' + encodeURIComponent(title)); }
export function shelfView() {
  fresh();
  const s = shelfStash;
  if (!s) return go('#/home');
  const songs = s.items.filter(isTrack); const id = reg(songs);
  view().innerHTML = `<div class="topbar"><button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button><h1>${esc(s.title)}</h1></div>
    ${s.sub ? `<div class="muted" style="margin:-4px 0 14px">${esc(s.sub)}</div>` : ''}
    ${songs.length ? `<div class="acts" style="margin-bottom:12px"><button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button></div>
    <div class="tracks">${songs.map((t, i) => trackRow(t, id, i)).join('')}</div>` : cardRow(s.items).replace('class="row"', 'class="grid"')}`;
}
const seeAll = (title, items, sub) => { const id = reg(items); return { all: id, allTitle: title, allSub: sub }; };

// ---- Home ----------------------------------------------------------------------------------------------------------
let deckOrder = []; // the deck keeps its order while Home is open (playing a card must not re-sort it)
export async function home() {
  const t = fresh();
  const now = Date.now();
  const bl = S.blockedData();
  const stats = S.statsList(); const liked = S.likedList();
  const hist = L.unblocked(S.historyList(), bl);
  const part = L.partNow();
  const tod = L.unblocked(L.picksFor(stats, part, now), bl);
  const favs = L.unblocked(L.favourites(stats, liked, now), bl);
  const tops = L.topArtists(stats, now);
  const mixes = L.dailyMixes(tops);
  const layout = S.homeLayoutData(); const hidden = new Set(layout.hidden);
  const ctxLine = !navigator.onLine ? "You're offline · downloads still play"
    : player.current ? `Playing ${player.current.title}` : tod.length >= 4 ? `${L.PARTS[part].shelf} are ready` : '';

  const deckBase = dedupe([...hist.slice(0, 10), ...tod]).slice(0, 10);
  deckOrder = [];
  const v = view();
  v.innerHTML = `<header class="hhead"><div style="min-width:0;flex:1"><h1>${L.greeting()}</h1>${ctxLine ? `<div class="muted ell">${esc(ctxLine)}</div>` : ''}</div>
      <button class="iconbtn" data-customize aria-label="Customize Home">${icon('tune')}</button></header>
    <div id="h-deck">${deck(deckBase)}</div>
    <div id="h-secs"></div>
    <div id="h-disc">${navigator.onLine ? skeleton(2) : ''}</div>
    <div class="h-cust"><button class="btn tonal" data-customize>${icon('tune')}${hidden.size ? `Customize Home · ${hidden.size} hidden` : 'Customize Home'}</button></div>`;
  v.querySelectorAll('[data-customize]').forEach((b) => b.addEventListener('click', customizeHome));
  wireDeck();
  if (player.current) artColors(player.current.art).then((c) => alive(t) && applyTheme(c));

  // Personal sections render at once (all on-device); feed-backed ones fill in when the feed lands.
  const ctx = { t, now, stats, liked, hist, part, tod, favs, tops, mixes, bl, hidden, feed: null };
  renderSections(ctx);
  if (!navigator.onLine) { $('#h-disc').innerHTML = hist.length ? '' : emptyState('cloud_off', "You're offline", 'Your downloads still play.', '<a class="btn tonal" href="#/downloads">Downloads</a>'); return; }

  const src = S.settings.homeSource; const other = src === 'yt' ? 'js' : 'yt';
  try {
    const [a, b] = await Promise.allSettled([api.home(src), api.home(other)]);
    if (!alive(t)) return;
    const main = a.status === 'fulfilled' ? a.value.shelves : [];
    const more = b.status === 'fulfilled' ? b.value.shelves.map((s) => ({ ...s, sub: other === 'js' ? 'From JioSaavn' : 'From YouTube Music' })) : [];
    if (!main.length && !more.length) throw (a.reason || b.reason || new Error('Nothing came back'));
    const firstSongs = main.find((s) => s.items.filter(isTrack).length >= 8);
    let quick = firstSongs ? L.unblocked(firstSongs.items.filter(isTrack), bl) : [];
    quick = await withFollowedNew(quick);
    if (!alive(t)) return;
    // Quick picks lean to the artists you play (HomeSpotlight quickGridTracks); deck songs are not repeated.
    const deckIds = new Set(deckOrder.map((x) => x.id));
    const w = L.artistWeights(stats, liked, now);
    let qb = quick.filter((x) => !deckIds.has(x.id)); if (qb.length < 4) qb = quick;
    if (w.size) qb = qb.map((x, i) => [x, i]).sort((p, q) => (Math.max(0, ...L.artistKeys(q[0].artist).map((k) => w.get(k) || 0)) - Math.max(0, ...L.artistKeys(p[0].artist).map((k) => w.get(k) || 0))) || p[1] - q[1]).map((p) => p[0]);
    ctx.feed = { quick: qb.slice(0, 20), shelves: [...main.filter((s) => s !== firstSongs), ...more].map((s) => ({ ...s, items: L.unblocked(s.items, bl) })).filter((s) => s.items.length) };
    if (deckOrder.length < 4 && quick.length) { $('#h-deck').innerHTML = deck(dedupe([...deckOrder, ...quick]).slice(0, 10)); wireDeck(); }
    renderSections(ctx);
    renderDiscover(ctx);
  } catch (e) {
    if (alive(t)) $('#h-disc').innerHTML = errorBlock(e);
  }
}

/** The swipeable song deck (FocusBentoHero): recent first, then time-of-day picks, then quick picks. */
function deck(tracks) {
  const keep = deckOrder.filter((x) => tracks.some((y) => y.id === x.id));
  deckOrder = dedupe([...keep, ...tracks]).slice(0, 10);
  if (!deckOrder.length) {
    return `<a class="deck-empty" href="#/search"><span class="pp">${icon('play_arrow', true)}</span><b>Play something to start your Home</b></a>`;
  }
  const id = reg(deckOrder);
  return `<div class="deck-row" id="deck-row">${deckOrder.map((x, i) => {
    const loaded = player.current?.id === x.id; const playing = loaded && player.playing;
    return `<div class="dcard ${loaded ? 'loaded' : ''}" data-deck="${id}:${i}" role="button" tabindex="0" aria-label="${esc(x.title)}">
      <img src="${imgBig(x.art)}" alt="" loading="${i < 2 ? 'eager' : 'lazy'}" decoding="async">
      ${loaded ? `<span class="dnow"><span class="eq-bars ${playing ? '' : 'still'}"><i></i><i></i><i></i></span></span>` : ''}
      <div class="dmeta"><div><b>${esc(x.title)}</b><span>${esc(x.artist)}</span></div>
      <button class="dpp ${playing ? 'playing' : ''}" data-deck-pp="${id}:${i}" aria-label="${playing ? 'Pause' : 'Play'}">${icon(playing ? 'pause' : 'play_arrow', true)}</button></div></div>`;
  }).join('')}</div>`;
}
function wireDeck() {
  const row = $('#deck-row'); if (!row) return;
  row.addEventListener('click', (e) => {
    const c = e.target.closest('[data-deck]'); if (!c) return;
    const [l, i] = c.dataset.deck.split(':'); const list = listOf(l); const x = list[+i];
    if (player.current?.id === x.id) player.toggle(); else player.playList(list, +i, { context: { title: 'Home' } });
  });
  row.addEventListener('contextmenu', (e) => {
    const c = e.target.closest('[data-deck]'); if (!c) return; e.preventDefault();
    const [l, i] = c.dataset.deck.split(':'); const list = listOf(l); import('./ui.js?v=22').then((u) => u.trackMenu(c, list[+i], { list, index: +i }));
  });
}
/** Repaints the deck's play state in place (no re-render, the scroll position stays). */
export function paintDeck() {
  const row = $('#deck-row'); if (!row) return;
  row.querySelectorAll('.dcard').forEach((c) => {
    const [l, i] = c.dataset.deck.split(':'); const x = listOf(l)[+i]; if (!x) return;
    const loaded = player.current?.id === x.id; const playing = loaded && player.playing;
    c.classList.toggle('loaded', loaded);
    const b = c.querySelector('.dpp'); b.classList.toggle('playing', playing); b.innerHTML = icon(playing ? 'pause' : 'play_arrow', true);
    let n = c.querySelector('.dnow');
    if (loaded && !n) { c.insertAdjacentHTML('beforeend', '<span class="dnow"><span class="eq-bars"><i></i><i></i><i></i></span></span>'); n = c.querySelector('.dnow'); }
    if (!loaded && n) n.remove();
    n?.querySelector('.eq-bars').classList.toggle('still', !playing);
  });
}

function renderSections(c) {
  const out = [];
  for (const id of S.homeOrder()) {
    if (c.hidden.has(id) || id === 'discover' || id === 'moods' || id === 'artists') continue;
    out.push(section(id, c));
  }
  const box = $('#h-secs'); if (box) box.innerHTML = out.join('');
  if (!c.hidden.has('context')) contextShelves(c);
  wireMore();
}

function section(id, c) {
  switch (id) {
    case 'pinned': {
      const p = L.unblocked(S.pinnedList(), c.bl); if (!p.length) return '';
      const lid = reg(p);
      return shelf('Pinned', `<div class="pins">${p.map((x, i) => `<div class="pin ${player.current?.id === x.id ? 'now' : ''}" data-list="${lid}" data-i="${i}" role="button" tabindex="0"><img src="${img(x.art)}" alt="" loading="lazy"><b class="ell">${esc(x.title)}</b><span class="ell">${esc(x.artist)}</span></div>`).join('')}</div>`, { sub: 'Your songs, one tap away' });
    }
    case 'quick': {
      if (!c.feed) return navigator.onLine ? `<section class="shelf"><div class="sk" style="width:180px;height:22px;margin-bottom:12px"></div><div class="sk" style="height:250px"></div></section>` : '';
      if (!c.feed.quick.length) return '';
      const lid = reg(c.feed.quick);
      return shelf('Quick picks', quickPicks(c.feed.quick), { sub: 'For your vibe right now', actions: `<button class="btn tonal sm" data-playall="${lid}">${icon('play_arrow', true)}Play all</button>`, ...seeAll('Quick picks', c.feed.quick) });
    }
    case 'repeat': {
      if (c.favs.length < 2) return '';
      const top = c.favs.slice(0, 5); const lid = reg(top); const all = reg(c.favs);
      return `<section class="shelf"><div class="shelf-h"><div><h2 class="big">On repeat</h2><div class="sub">Your top songs right now</div></div>
        <div class="act"><button class="iconbtn" data-shuffleall="${all}" aria-label="Shuffle On repeat">${icon('shuffle')}</button><button class="btn primary sm" data-playall="${all}">${icon('play_arrow', true)}Play all</button></div></div>
        <div class="tracks toplist">${top.map((x, i) => trackRow(x, lid, i, { num: true })).join('')}</div></section>`;
    }
    case 'mixes': {
      if (!c.mixes.length) return '';
      const lid = reg(c.mixes);
      return shelf('Made for you', `<div class="row mixes">${c.mixes.map((m, i) => `<div class="mixcard" data-mix="${lid}:${i}" role="button" tabindex="0"><div class="mixart"><img src="${img(m.art)}" alt="" loading="lazy"><span class="mixn">${m.n}</span></div><b class="ell">${esc(m.title)}</b><span class="ell">${esc(m.names)}</span></div>`).join('')}</div>`, { sub: 'Daily mixes from your taste' });
    }
    case 'tod': {
      if (c.tod.length < 4) return '';
      const shown = c.tod.filter((x) => !deckOrder.some((d) => d.id === x.id)); const list = shown.length >= 4 ? shown : c.tod;
      return shelf(L.PARTS[c.part].shelf, cardRow(list), { sub: 'What you usually play around this time', ...seeAll(L.PARTS[c.part].shelf, c.tod) });
    }
    case 'library': {
      const items = [
        ...S.playlistList().map((p) => ({ id: '#pl:' + p.id, kind: 'local', title: p.name, subtitle: `${p.tracks.length} songs`, art: p.tracks[0]?.art })),
        ...S.savedList(),
      ].slice(0, 20);
      if (!items.length) return '';
      return shelf('Your mixes & playlists', cardRow(items), { sub: 'From your library', actions: '<a class="seeall" href="#/library">See all' + icon('keyboard_arrow_right') + '</a>' });
    }
    case 'context': return '<div id="h-ctx"></div>';
    case 'more': {
      const fg = L.unblocked(L.forgotten(c.stats, c.now), c.bl); const rw = L.unblocked(L.rewind(c.stats, c.hist, c.now), c.bl);
      const seed = L.moreLikeSeed(c.hist);
      const names = [fg.length && 'Forgotten favourites', rw.length && 'Rewind', seed && navigator.onLine && 'More like this'].filter(Boolean);
      if (!names.length) return '';
      let inner = '';
      if (fg.length) inner += shelf('Forgotten favourites', cardRow(fg), { sub: 'Songs you loved, not played in a while', ...seeAll('Forgotten favourites', fg) });
      if (rw.length) inner += shelf('Rewind', cardRow(rw), { sub: 'Your year’s favourites, back again', ...seeAll('Rewind', rw) });
      if (seed && navigator.onLine) inner += `<div id="h-morelike" data-seed="${esc(seed.id)}" data-title="${esc(seed.title)}"></div>`;
      return `<section class="fold" id="h-more"><button class="fold-h" data-fold>${icon('auto_awesome')}<div><b>More for you</b><span class="ell">${esc(names.join(' · '))}</span></div>${icon('expand_more', false, 'chev')}</button><div class="fold-b hidden">${inner}</div></section>`;
    }
    default: return '';
  }
}

function wireMore() {
  const f = $('#h-more'); if (!f) return;
  f.querySelector('[data-fold]').addEventListener('click', () => {
    const b = f.querySelector('.fold-b'); const open = b.classList.toggle('hidden') === false; f.classList.toggle('open', open);
    const ml = $('#h-morelike');
    if (open && ml && !ml.dataset.done) {
      ml.dataset.done = '1'; ml.innerHTML = `<div class="sk" style="height:200px;margin-top:20px"></div>`;
      api.related(ml.dataset.seed).then((r) => {
        const list = L.unblocked((r.tracks || []).slice(0, 20), S.blockedData());
        ml.innerHTML = list.length ? shelf(`More like ${L.shortTitle(ml.dataset.title)}`, cardRow(list), { sub: 'Songs that fit with it' }) : '';
      }).catch(() => { ml.innerHTML = ''; });
    }
  });
}

/** "Because you played …" (related songs of your most recent song played twice) + the Daylist. Need 30 played songs. */
async function contextShelves(c) {
  const box = $('#h-ctx'); if (!box) return;
  const played = c.stats.filter((s) => s.plays > 0).length;
  if (played < 30) return;
  let html = '';
  const day = L.daylist(c.stats, c.liked, c.now, c.bl);
  const dayHtml = day ? shelf(day.title, cardRow(day.tracks), { sub: day.sub, ...seeAll(day.title, day.tracks, day.sub) }) : '';
  box.innerHTML = dayHtml;
  const seed = L.becauseSeed(c.stats);
  if (!seed || !navigator.onLine) return;
  try {
    const r = await api.related(seed.id);
    if (!alive(c.t)) return;
    const recent = new Set(c.hist.filter((h) => h.at >= c.now - 864e5).map((h) => h.id));
    const rs = new L.RecordingSet(); rs.add(seed);
    const list = L.unblocked((r.tracks || []).filter((x) => x.id !== seed.id && !recent.has(x.id) && rs.add(x)), c.bl).slice(0, 20);
    if (list.length >= 6) html = shelf(`Because you played “${L.shortTitle(seed.title)}”`, cardRow(list), { sub: L.mainArtistDisplay(seed.artist), ...seeAll('Because you played ' + seed.title, list) });
    box.innerHTML = html + dayHtml;
  } catch { /* keep the Daylist alone */ }
}

const MOOD_HUES = [345, 28, 140, 200, 260, 45, 300, 15, 175, 230];
function moodChips(moods) {
  const id = reg(moods);
  return `<div class="mchips-row">${moods.map((m, i) => `<button class="moodchip" data-item="${id}:${i}">${esc(m.title)}</button>`).join('')}</div>`;
}

function renderDiscover(c) {
  const box = $('#h-disc'); if (!box) return;
  const f = c.feed; if (!f) return;
  const showFeed = !c.hidden.has('discover');
  let html = '';
  if (showFeed || !c.hidden.has('artists')) html += `<div class="zone"><span>Discover</span><i></i></div>`;
  if (showFeed) html += '<div id="h-follow"></div>';
  if (showFeed && !c.hidden.has('moods')) html += moodChips([
    ...['Romance', 'Party', 'Workout', 'Chill', 'Sad', 'Devotional', 'Punjabi', '90s', 'Lo-fi', 'Focus'].map((x) => ({ id: 'yt:mood:' + encodeURIComponent(x), kind: 'mood', title: x })),
  ]);
  if (showFeed) html += feedShelves(f.shelves.slice(0, 3));
  // "Artists you like": artists from History and likes that have a page.
  if (!c.hidden.has('artists')) {
    const counts = new Map();
    for (const x of [...c.hist, ...c.liked]) {
      const a = x.artists?.find((y) => y.id); if (!a) continue;
      const cur = counts.get(a.id) || { id: a.id, kind: 'artist', title: a.name, art: x.art, n: 0 }; cur.n++; counts.set(a.id, cur);
    }
    const arts = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 14).map((a) => ({ ...a, subtitle: `${a.n} song${a.n > 1 ? 's' : ''}` }));
    if (arts.length >= 2) html += shelf('Artists you like', cardRow(arts), { sub: 'Based on what you play' });
  }
  if (showFeed) html += feedShelves(f.shelves.slice(3));
  box.innerHTML = html;
  if (showFeed) followedNewShelf(c.t, $('#h-follow'));
}

/** Feed shelves → HTML: dense song shelves become Quick picks–style grids (spotlightShelf). */
export function feedShelves(shelves, { label = '' } = {}) {
  return shelves.map((s) => {
    s = { ...s, items: dedupe(s.items) };
    const songs = s.items.filter(isTrack);
    const sub = s.sub || label || (songs.length ? `${songs.length} songs` : `${s.items.length} albums & playlists`);
    if (songs.length === s.items.length && songs.length >= 8) {
      const id = reg(songs);
      return shelf(s.title, quickPicks(songs.slice(0, 12)).replace('class="qp"', 'class="qp r3"'), { sub, actions: `<button class="btn tonal sm" data-playall="${id}">${icon('play_arrow', true)}Play all</button>`, ...seeAll(s.title, songs, sub) });
    }
    return shelf(s.title, cardRow(s.items), { sub, ...(songs.length ? seeAll(s.title, s.items, sub) : {}) });
  }).join('');
}

/** Quick picks get 1–2 new songs from artists you follow, rotating, never pinned (QuickNewRotation, 45-day memory). */
async function withFollowedNew(songs) {
  const follows = S.followList().filter((a) => a.id?.startsWith('yt:') || a.id?.startsWith('js:ar:'));
  if (!follows.length || !songs.length) return songs;
  const rot = S.rotation(); const now = Date.now();
  for (const [k, at] of Object.entries(rot.shown)) if (now - at > 45 * 864e5) delete rot.shown[k];
  const pick = follows.slice().sort(() => Math.random() - 0.5).slice(0, 2);
  const found = [];
  const heard = new Set(S.historyList().map((h) => h.id));
  await Promise.all(pick.map(async (a) => {
    try {
      const p = await Promise.race([api.page(a.id), new Promise((_, r) => setTimeout(() => r(new Error('slow')), 4000))]);
      const cand = (p.tracks || []).filter((x) => !heard.has(x.id) && !rot.shown[x.id] && !songs.some((s) => s.id === x.id));
      if (cand[0]) found.push(cand[0]);
    } catch { /* artist page slow or unavailable: skip */ }
  }));
  songs = songs.slice();
  found.slice(0, 2).forEach((x, i) => { rot.shown[x.id] = now; songs.splice(Math.min(songs.length, i === 0 ? 1 : 5), 0, x); });
  S.saveRotation(rot);
  return songs;
}

/** New from your artists (NewFromFollowed.kt): recent albums & singles of followed artists, cached 30 min. */
let followCache = null;
async function followedNewShelf(t, box, title = 'New from your artists') {
  if (!box) return;
  const follows = S.followList().slice(0, 8);
  if (!follows.length) { box.innerHTML = ''; return; }
  if (!followCache || Date.now() - followCache.at > 30 * 6e4 || followCache.key !== follows.map((a) => a.id).join()) {
    const items = [];
    await Promise.all(follows.map(async (a) => {
      try {
        const p = await api.page(a.id);
        items.push(...(p.tracks || []).slice(0, 2).map((x) => ({ ...x })));
        const rel = (p.shelves || []).filter((s) => /single|album|release/i.test(s.title)).flatMap((s) => s.items.slice(0, 2));
        items.push(...rel);
      } catch { /* skip that artist */ }
    }));
    followCache = { at: Date.now(), key: follows.map((a) => a.id).join(), items: dedupe(items) };
  }
  if (t !== undefined && !alive(t)) return;
  const items = L.unblocked(followCache.items, S.blockedData()).slice(0, 20);
  box.innerHTML = items.length ? shelf(title, cardRow(items), { sub: 'Fresh from artists you follow' }) : '';
}

// ---- Daily mix: seeds + a radio from the first one ---------------------------------------------------------------------
export async function playMix(m) {
  toast(`Starting ${m.title}…`);
  player.playList(m.seeds, 0, { context: { title: m.title } });
  try {
    const r = await api.related(m.seeds[0].id);
    const known = new Set(m.seeds.map((x) => x.id));
    const extra = L.unblocked((r.tracks || []).filter((x) => !known.has(x.id)), S.blockedData()).slice(0, 30);
    if (extra.length && player.context?.title === m.title) player.addToQueue(extra);
  } catch { /* the seeds alone still play, Infinite play keeps going */ }
}

// ---- Customize Home (HomeCustomizeSheet) --------------------------------------------------------------------------------
export function customizeHome() {
  const l = S.homeLayoutData();
  let order = S.homeOrder(); const hidden = new Set(l.hidden);
  const names = Object.fromEntries(S.HOME_SECTIONS);
  const body = () => order.map((id, i) => `<div class="cust-row"><label class="switch sm"><input type="checkbox" data-h="${id}" ${hidden.has(id) ? '' : 'checked'}><i></i></label><span>${esc(names[id])}</span>
      <button class="iconbtn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('arrow_upward')}</button><button class="iconbtn" data-dn="${i}" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('arrow_downward')}</button></div>`).join('');
  dialog(`<h3>Customize Home</h3><div class="muted" style="margin:-8px 0 12px;font-size:13px">Show, hide and order the sections of Home.</div><div id="cust">${body()}</div>
    <div class="row-btns"><button class="btn ghost" data-reset>Reset</button><button class="btn primary" data-ok>Done</button></div>`, (d, close) => {
    const re = () => { d.querySelector('#cust').innerHTML = body(); };
    d.addEventListener('click', (e) => {
      const u = e.target.closest('[data-up]'); const dn = e.target.closest('[data-dn]');
      if (u) { const i = +u.dataset.up; [order[i - 1], order[i]] = [order[i], order[i - 1]]; re(); }
      if (dn) { const i = +dn.dataset.dn; [order[i + 1], order[i]] = [order[i], order[i + 1]]; re(); }
      if (e.target.closest('[data-reset]')) { order = S.HOME_SECTIONS.map((s) => s[0]); hidden.clear(); re(); }
      if (e.target.closest('[data-ok]')) { S.saveHomeLayout({ order, hidden: [...hidden] }); close(); if (/^#\/(home)?$/.test(location.hash || '#/home') || !location.hash) home(); }
    });
    d.addEventListener('change', (e) => { const c = e.target.closest('[data-h]'); if (c) { if (c.checked) hidden.delete(c.dataset.h); else hidden.add(c.dataset.h); } });
  });
}

// ---- Explore (Browse): Featured · Charts · New · Moods ------------------------------------------------------------------
const SEGS = ['Featured', 'Charts', 'New', 'Moods'];
let seg = 0;
export async function explore() {
  const t = fresh();
  const v = view();
  v.innerHTML = `<header class="hhead"><h1 style="flex:1">Browse</h1><span class="regpill">${esc(S.settings.region)}</span></header>
    <div class="segs">${SEGS.map((s, i) => `<button class="seg ${i === seg ? 'on' : ''}" data-seg="${i}">${s}</button>`).join('')}</div>
    <div id="x-body">${skeleton(2)}</div>`;
  v.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => { seg = +b.dataset.seg; explore(); }));
  const bl = S.blockedData();
  const moods = ['Romance', 'Party', 'Workout', 'Chill', 'Sad', 'Devotional', 'Punjabi', '90s', 'Lo-fi', 'Focus'].map((x) => ({ id: 'yt:mood:' + encodeURIComponent(x), kind: 'mood', title: x }));
  const genreGrid = (list) => { const id = reg(list); return `<div class="genres">${list.map((m, i) => `<div class="genre" data-item="${id}:${i}" role="button" tabindex="0" style="--h:${MOOD_HUES[i % MOOD_HUES.length]}">${esc(m.title)}</div>`).join('')}</div>`; };
  if (seg === 3) { $('#x-body').innerHTML = shelf('Moods & genres', genreGrid(moods), { sub: 'Curated stations' }); return; }
  try {
    const d = await api.explore();
    if (!alive(t)) return;
    const charts = L.unblocked(d.charts.shelves[0]?.items || [], bl);
    const ytShelves = d.explore.shelves.map((s) => ({ ...s, items: L.unblocked(s.items, bl) }));
    const jsShelves = d.saavn.shelves.map((s) => ({ ...s, items: L.unblocked(s.items, bl), sub: 'From JioSaavn' }));
    const newYt = ytShelves.find((s) => /new/i.test(s.title)); const newJs = jsShelves.find((s) => /new/i.test(s.title));
    const trendJs = jsShelves.find((s) => /trend/i.test(s.title));
    const pls = jsShelves.find((s) => s.items.some((x) => x.kind === 'playlist'));
    let html = '';
    if (seg === 0) {
      const cards = [
        ...(newYt?.items || []).slice(0, 2).map((x) => ({ kick: 'NEW RELEASE', x })),
        ...(pls?.items || []).slice(0, 3).map((x) => ({ kick: 'TOP PLAYLIST', x })),
        ...charts.slice(0, 1).map((x) => ({ kick: 'TOP CHART', x })),
      ];
      if (cards.length) {
        const id = reg(cards.map((c) => c.x));
        html += `<div class="edrow">${cards.map((c, i) => `<div class="edcard" data-item="${id}:${i}" role="button" tabindex="0"><small>${c.kick}</small><b class="ell">${esc(c.x.title)}</b><span class="ell">${esc(c.x.artist || c.x.subtitle || '')}</span><div class="edart"><img src="${imgBig(c.x.art)}" alt="" loading="lazy"></div></div>`).join('')}</div>`;
      }
      if (charts.length) { const id = reg(charts); const top = charts.slice(0, 5); const tid = reg(top); html += shelf('Top songs', `<div class="tracks toplist">${top.map((x, i) => trackRow(x, tid, i, { num: true })).join('')}</div>`, { sub: `Trending in ${S.settings.region}`, actions: `<button class="seeall" data-seg-go="1">See all${icon('keyboard_arrow_right')}</button>`, all: id, allTitle: 'Top songs' }); }
      const tod = L.unblocked(L.picksFor(S.statsList(), L.partNow(), Date.now()), bl);
      if (tod.length >= 4) html += shelf(L.PARTS[L.partNow()].shelf, cardRow(tod), { sub: 'Matches this time of day' });
      if (newYt) html += shelf('New releases', cardRow(newYt.items.slice(0, 12)), { sub: 'Fresh this week', actions: `<button class="seeall" data-seg-go="2">See all${icon('keyboard_arrow_right')}</button>` });
      html += shelf('Browse all', genreGrid(moods.slice(0, 6)), { actions: `<button class="seeall" data-seg-go="3">See all${icon('keyboard_arrow_right')}</button>` });
      html += '<div id="x-follow"></div>';
      if (pls) html += shelf(pls.title, cardRow(pls.items), { sub: 'From JioSaavn' });
    } else if (seg === 1) {
      const id = reg(charts);
      if (charts.length) html += shelf('Top songs', `<div class="acts" style="margin-bottom:10px"><button class="btn primary sm" data-playall="${id}">${icon('play_arrow', true)}Play</button></div><div class="tracks">${charts.map((x, i) => trackRow(x, id, i, { num: true })).join('')}</div>`, { sub: `Trending in ${S.settings.region} · YouTube Music` });
      if (trendJs) { const j = reg(trendJs.items); html += shelf(trendJs.title, `<div class="tracks">${trendJs.items.map((x, i) => trendJs.items[i].kind === 'song' ? trackRow(x, j, i, { num: true }) : '').join('')}</div>`, { sub: 'JioSaavn charts' }); }
    } else if (seg === 2) {
      html += '<div id="x-follow"></div>';
      if (newYt) html += feedShelves([{ ...newYt, title: 'New releases', sub: 'YouTube Music' }]);
      if (newJs) html += feedShelves([newJs]);
      html += feedShelves(ytShelves.filter((s) => s !== newYt));
    }
    $('#x-body').innerHTML = html || emptyState('explore', 'Nothing to explore right now', 'Tap Retry to try again.', '<button class="btn tonal" data-retry>Retry</button>');
    $('#x-body').querySelectorAll('[data-seg-go]').forEach((b) => b.addEventListener('click', () => { seg = +b.dataset.segGo; explore(); }));
    followedNewShelf(t, $('#x-follow'), seg === 2 ? 'New from your artists' : 'Your artists');
  } catch (e) { if (alive(t)) $('#x-body').innerHTML = errorBlock(e); }
}

// ---- Library ----------------------------------------------------------------------------------------------------------
const count = (n, noun) => (n === 0 ? 'None yet' : `${n} ${noun}${n === 1 ? '' : 's'}`);
export async function library() {
  const t = fresh();
  const liked = S.likedList(); const saved = S.savedList(); const follows = S.followList();
  const sort = S.settings.plSort; const grid = S.settings.libraryGrid;
  let pls = S.playlistList().slice();
  if (sort === 'name') pls.sort((a, b) => a.name.localeCompare(b.name)); else if (sort === 'size') pls.sort((a, b) => b.tracks.length - a.tracks.length);
  const tile = (href, ic, title, sub, attr = '') => `<a class="ltile" href="${href}" ${attr}><span class="lti">${icon(ic, true)}</span><div style="min-width:0"><b class="ell">${title}</b><span class="ell" ${attr ? 'data-sub' : ''}>${sub}</span></div></a>`;
  const plRow = (p) => `<a class="plrow" href="#/playlist/${p.id}"><img src="${img(p.tracks[0]?.art)}" alt="" loading="lazy"><div style="min-width:0;flex:1"><b class="ell">${esc(p.name)}</b><span class="ell">${p.tracks.length ? `${p.tracks.length} songs · ${Math.round(p.tracks.reduce((a, x) => a + (x.duration || 0), 0) / 60)} min` : 'Empty'}</span></div><button class="iconbtn" data-plmenu="${p.id}" aria-label="Options for ${esc(p.name)}">${icon('more_vert')}</button></a>`;
  const plCard = (p) => `<a class="plcard" href="#/playlist/${p.id}"><img src="${img(p.tracks[0]?.art)}" alt="" loading="lazy"><div class="plcard-t"><div style="min-width:0;flex:1"><b class="ell">${esc(p.name)}</b><span class="ell">${p.tracks.length ? p.tracks.length + ' songs' : 'Empty'}</span></div><button class="iconbtn" data-plmenu="${p.id}" aria-label="Options">${icon('more_vert')}</button></div></a>`;
  const navRow = (attr, ic, title, sub) => `<button class="navrow" ${attr}>${icon(ic)}<div><b>${title}</b><span>${sub}</span></div>${icon('keyboard_arrow_right')}</button>`;
  const nq = S.queueList().length;
  view().innerHTML = `<header class="hhead"><h1 style="flex:1">Library</h1>
      <a class="iconbtn glassbtn" href="#/settings/taste" aria-label="Manage">${icon('tune')}</a><button class="iconbtn glassbtn" data-new-pl aria-label="New playlist">${icon('add')}</button></header>
    <div class="ltiles">
      ${tile('#/liked', 'favorite', 'Liked songs', count(liked.length, 'song'))}
      ${tile('#/downloads', 'download', 'Downloads', 'Checking…', 'data-dlcount')}
      ${tile('#/history', 'history', 'History', count(S.historyList().length, 'song'))}
      ${tile('#/local', 'smartphone', 'On this device', S.localList().length ? count(S.localList().length, 'file') : 'Pick audio files')}
      ${tile('#/saved', 'bookmark', 'Albums & artists', count(saved.length + follows.length, 'saved item'))}
      ${tile('#/stats', 'insights', 'Your stats', 'Top songs & streaks')}
    </div>
    <div class="shelf-h" style="margin-top:26px"><div><h2>Your playlists</h2></div><div class="act">
      <button class="iconbtn" data-plview aria-label="${grid ? 'List view' : 'Grid view'}">${icon(grid ? 'view_list' : 'grid_view')}</button>
      ${pls.length > 1 ? `<button class="iconbtn" data-plsort aria-label="Sort playlists">${icon('sort')}</button>` : ''}
      <button class="seeall" data-new-pl>${icon('add')}New</button></div></div>
    ${pls.length ? (grid ? `<div class="plgrid">${pls.map(plCard).join('')}</div>` : `<div class="pllist">${pls.map(plRow).join('')}</div>`)
      : emptyState('playlist_add', 'No playlists yet', 'Make one, then add songs from any ⋮ menu.', '<button class="btn tonal" data-new-pl>Create playlist</button>')}
    <div class="lgroup"><h3>More</h3>
      ${navRow('data-queues', 'layers', 'Queues', nq ? `${nq} saved queue${nq > 1 ? 's' : ''}` : 'Save and switch between queues')}
      ${navRow('data-new-pl', 'playlist_add', 'New playlist', 'Start an empty playlist')}
      ${navRow('data-local-pick', 'upload', 'Play local files', 'Audio from this device, or drag & drop anywhere')}
      ${navRow('data-go="#/settings/backup"', 'download', 'Backup & restore', 'Move your library to another browser')}
      ${navRow('data-go="#/settings/taste"', 'block', 'Not interested', 'Songs and artists you hid')}
    </div>`;
  const v = view();
  v.querySelector('[data-plview]')?.addEventListener('click', () => { S.setSetting('libraryGrid', !grid); library(); });
  v.querySelector('[data-plsort]')?.addEventListener('click', (e) => menu(e.currentTarget, [['recent', 'Recently added'], ['name', 'Name'], ['size', 'Most songs']].map(([k, l]) => ({ icon: sort === k ? 'check' : 'sort', label: l, run: () => { S.setSetting('plSort', k); library(); } }))));
  v.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  v.querySelectorAll('[data-plmenu]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const p = S.getPlaylist(b.dataset.plmenu); if (!p) return;
    menu(b, [
      { icon: 'play_arrow', label: 'Play', run: () => p.tracks.length && player.playList(p.tracks, 0, { context: { title: p.name } }) },
      { icon: 'shuffle', label: 'Shuffle', run: () => p.tracks.length && player.playList(p.tracks, 0, { shuffle: true, context: { title: p.name } }) },
      { icon: 'queue_music', label: 'Add to queue', run: () => { player.addToQueue(p.tracks); toast('Added to queue'); } },
      '-',
      { icon: 'edit', label: 'Rename', run: async () => { const n = await prompt('Rename playlist', p.name); if (n) { p.name = n; S.savePlaylist(p); library(); } } },
      { icon: 'delete', label: 'Delete', run: () => { S.deletePlaylist(p.id); toast(`Deleted "${p.name}"`, { label: 'Undo', run: () => { S.createPlaylist(p.name, p.tracks); library(); } }); library(); } },
    ]);
  }));
  v.querySelector('[data-queues]')?.addEventListener('click', queuesDialog);
  const DL = await import('./downloads.js?v=22');
  const n = (await DL.listDownloads().catch(() => [])).length;
  if (alive(t)) { const el = v.querySelector('[data-dlcount] [data-sub]'); if (el) el.textContent = count(n, 'song'); }
}

/** Queues (Up next › Queues): save the current queue under a name, switch to a saved one, rename or delete. */
export function queuesDialog() {
  const render = () => {
    const qs = S.queueList();
    return `<h3>Queues</h3><div class="muted" style="margin:-8px 0 12px;font-size:13px">Up to 10 saved queues, each with its songs and position.</div>
      <div class="tracks">${qs.map((q) => `<div class="trk" style="grid-template-columns:48px minmax(0,1fr) auto auto"><img src="${img(q.queue[q.index]?.art || q.queue[0]?.art)}" alt=""><div class="meta"><div class="tt">${esc(q.name)}</div><div class="ta">${q.queue.length} songs</div></div>
        <button class="btn tonal sm" data-qplay="${q.id}">Play</button><button class="iconbtn" data-qmore="${q.id}" aria-label="More">${icon('more_vert')}</button></div>`).join('') || '<div class="muted" style="padding:12px 4px">No saved queues yet.</div>'}</div>
      <div class="row-btns"><button class="btn ghost" data-x>Close</button><button class="btn primary" data-qsave ${player.queue.length ? '' : 'disabled'}>${icon('add')}Save current queue</button></div>`;
  };
  dialog(render(), (d, close) => {
    d.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x]')) return close();
      if (e.target.closest('[data-qsave]')) { const n = await prompt('Name this queue', `Queue ${S.queueList().length + 1}`, 'Save'); if (n) { S.saveQueue(n, player.queue, player.index); toast(`Saved "${n}"`); d.innerHTML = render(); } return; }
      const p = e.target.closest('[data-qplay]');
      if (p) { const q = S.queueList().find((x) => x.id === p.dataset.qplay); if (q) { player.playList(q.queue, q.index || 0, { context: { title: q.name } }); toast(`Playing ${q.name}`); } return close(); }
      const m = e.target.closest('[data-qmore]');
      if (m) {
        const q = S.queueList().find((x) => x.id === m.dataset.qmore); if (!q) return;
        menu(m, [
          { icon: 'queue_music', label: 'Add to current queue', run: () => { player.addToQueue(q.queue); toast('Added to queue'); } },
          { icon: 'playlist_add', label: 'Save as playlist', run: () => { S.createPlaylist(q.name, q.queue); toast(`Playlist "${q.name}" made`); } },
          { icon: 'edit', label: 'Rename', run: async () => { const n = await prompt('Rename queue', q.name); if (n) { S.renameQueue(q.id, n); d.innerHTML = render(); } } },
          { icon: 'delete', label: 'Delete', run: () => { S.deleteQueue(q.id); d.innerHTML = render(); } },
        ]);
      }
    });
  });
}

export function savedView() {
  fresh();
  const saved = S.savedList(); const follows = S.followList();
  view().innerHTML = `<div class="topbar"><button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button><h1>Albums & artists</h1></div>
    ${follows.length ? shelf('Artists you follow', cardRow(follows.map((a) => ({ ...a, kind: 'artist', subtitle: 'Artist' })))) : ''}
    ${saved.length ? shelf('Saved albums & playlists', `<div class="grid">${(() => { const id = reg(saved); return saved.map((c, i) => card(c, id, i)).join(''); })()}</div>`) : ''}
    ${!saved.length && !follows.length ? emptyState('bookmark', 'Nothing saved yet', 'Save albums and playlists, or follow artists, from their pages.') : ''}`;
}

export function localView() {
  fresh();
  const list = S.localList(); const id = reg(list);
  view().innerHTML = `<div class="topbar"><button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button><h1>On this device</h1><div style="flex:1"></div><button class="btn tonal" data-local-pick>${icon('upload')}Pick files</button></div>
    ${list.length ? `<div class="acts" style="margin-bottom:12px"><button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button></div><div class="tracks">${list.map((x, i) => trackRow(x, id, i)).join('')}</div>
      <div class="dim" style="font-size:13px;margin-top:12px">Files stay on this device and need picking again after a reload.</div>`
      : emptyState('smartphone', 'No local files yet', 'Pick audio files from this device, or drag & drop them anywhere in UpZe.', '<button class="btn tonal" data-local-pick>Pick files</button>')}`;
}

// ---- Your stats (Wrapped anytime) ----------------------------------------------------------------------------------------
let range = 'month';
export function statsView() {
  fresh();
  const tracks = S.statsData().tracks;
  const w = L.wrapped(S.playLog(), tracks, range);
  const legacy = !S.playLog().length && S.statsList().some((s) => s.plays > 0);
  const h = Math.floor(w.seconds / 3600); const m = Math.round((w.seconds % 3600) / 60);
  const maxB = Math.max(1, ...w.tod);
  const ts = w.topSongs.map((x) => x.track); const sid = reg(ts);
  view().innerHTML = `<div class="topbar"><button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button><h1>Your stats</h1></div>
    <div class="segs" style="margin:0 0 6px">${[['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All time']].map(([k, l]) => `<button class="seg ${range === k ? 'on' : ''}" data-range="${k}">${l}</button>`).join('')}</div>
    ${legacy ? '<div class="dim" style="font-size:13px;margin:6px 0">Plays from before this version count from now on in the ranges; All time keeps your old top songs.</div>' : ''}
    <div class="stat-grid">
      <div class="stat-card"><b>${w.plays}</b><span>Plays</span></div>
      <div class="stat-card"><b>${h ? h + 'h ' : ''}${m}m</b><span>Listening time</span></div>
      <div class="stat-card"><b>${w.days}</b><span>Listening days</span></div>
      <div class="stat-card"><b>${w.streak}</b><span>Day streak</span></div>
    </div>
    ${w.plays ? shelf('When you listen', `<div class="bars">${w.tod.map((n, i) => `<div style="height:${Math.max(4, n / maxB * 100)}%" class="${w.favTime === L.PARTS[i].label ? 'hi' : ''}"><span>${L.PARTS[i].label}</span></div>`).join('')}</div><div style="height:24px"></div>`, { sub: w.favTime ? `Your favourite time: ${w.favTime.toLowerCase()}` : '' }) : ''}
    ${w.mostRepeated?.track ? `<div class="repcard">${icon('repeat')}<div style="min-width:0"><span>Most repeated</span><b class="ell">${esc(w.mostRepeated.track.title)}</b></div><b>${w.mostRepeated.n}×</b></div>` : ''}
    ${ts.length ? shelf('Top songs', `<div class="tracks toplist">${ts.map((x, i) => trackRow(x, sid, i, { num: true })).join('')}</div>`, { sub: `${w.songs} different songs` }) : emptyState('leaderboard', 'No plays in this range yet', 'Songs count after 30 seconds of listening.')}
    ${w.topArtists.length ? shelf('Top artists', `<div class="tracks toplist">${w.topArtists.map((a, i) => `<${a.id ? `a href="#/page/${encodeURIComponent(a.id)}"` : 'div'} class="trk numbered" style="cursor:${a.id ? 'pointer' : 'default'}"><span class="num">${i + 1}</span><img src="${img(a.art)}" alt="" style="border-radius:50%" loading="lazy"><div class="meta"><div class="tt">${esc(a.name)}</div><div class="ta">${a.n} plays</div></div><span></span><span></span></${a.id ? 'a' : 'div'}>`).join('')}</div>`) : ''}`;
  view().querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { range = b.dataset.range; statsView(); }));
}
