// Screens: Home (Spotlight), Explore, Search, Library, collection / artist pages, Liked, History, playlists, Settings.
import * as api from './api.js?v=15';
import * as S from './store.js?v=15';
import { icon } from './icons.js?v=15';
import { player, EQ_PRESETS, EQ_FREQS } from './player.js?v=15';
import {
  $, esc, img, fmt, reg, listOf, tracksBlock, cardRow, quickPicks, shelf, skeleton, emptyState, card, trackRow,
  toast, prompt, confirmDialog, go, openItem, applyTheme, artColors, downloadAllFlow,
} from './ui.js?v=15';
import * as DL from './downloads.js?v=15';
import { THEME_PRESETS, voiceSearch, localFilesToTracks, computeStats } from './extras.js?v=15';

const view = () => $('#view');
const isTrack = (x) => x && (x.kind === 'song' || x.kind === 'video');
let token = 0; // bumps on every navigation so a slow load never paints over a newer page
export const nextToken = () => ++token;
const alive = (t) => t === token;

function topbar(title, extra = '') {
  return `<div class="topbar">${location.hash.split('/').length > 2 ? `<button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button>` : ''}<h1>${esc(title)}</h1><div style="flex:1"></div>${extra}</div>`;
}
const errorBlock = (e, retry = true) => emptyState('cloud_off', "Couldn't load this", e.message || String(e), retry ? '<button class="btn tonal" data-retry>Retry</button>' : '');

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Late night vibes' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Late night vibes';
}

/** Feed shelves → HTML; song-only shelves become Quick-picks style when they're the first one. */
function feedShelves(shelves, { label = '' } = {}) {
  return shelves.map((s) => {
    const songs = s.items.filter(isTrack);
    const sub = label || (s.src === 'js' ? 'JioSaavn' : '');
    if (songs.length === s.items.length && songs.length >= 8 && /quick|mix|picks|songs|trending/i.test(s.title)) {
      const id = reg(songs);
      return shelf(s.title, quickPicks(songs), { sub, actions: `<button class="btn tonal" data-playall="${id}">${icon('play_arrow', true)}Play all</button>` });
    }
    return shelf(s.title, cardRow(s.items), { sub });
  }).join('');
}

// ---- Home ------------------------------------------------------------------------------------------------------------
export async function home() {
  const t = nextToken();
  const hist = S.historyList();
  const spot = player.current || hist[0];
  const v = view();
  v.innerHTML = `${spotlight(spot)}${bubbles()}<div id="h-personal"></div><div id="h-feed">${skeleton(3)}</div>`;
  if (spot) artColors(spot.art).then((c) => { if (alive(t) && !player.current) applyTheme(c); });
  personal();
  const src = S.settings.homeSource;
  const other = src === 'yt' ? 'js' : 'yt';
  try {
    const [a, b] = await Promise.allSettled([api.home(src), api.home(other)]);
    if (!alive(t)) return;
    const main = a.status === 'fulfilled' ? a.value.shelves : [];
    const more = b.status === 'fulfilled' ? b.value.shelves : [];
    if (!main.length && !more.length) throw (a.reason || b.reason || new Error('Nothing came back'));
    let qp = '';
    const firstSongs = main.find((s) => s.items.filter(isTrack).length >= 8);
    if (firstSongs) {
      const songs = await withFollowedNew(firstSongs.items.filter(isTrack));
      if (!alive(t)) return;
      const id = reg(songs);
      qp = shelf('Quick picks', quickPicks(songs), { sub: 'Start here', actions: `<button class="btn tonal" data-playall="${id}">${icon('play_arrow', true)}Play all</button>` });
    }
    $('#h-feed').innerHTML = qp + feedShelves(main.filter((s) => s !== firstSongs)) + feedShelves(more, { label: other === 'js' ? 'From JioSaavn' : 'From YouTube Music' });
  } catch (e) {
    if (alive(t)) $('#h-feed').innerHTML = errorBlock(e);
  }
}

function spotlight(t) {
  if (!t) {
    return `<section class="spot"><div class="spot-in"><div><div class="greet">${greeting()}</div><h1>What do you want to hear?</h1>
      <div class="by">YouTube Music and JioSaavn, in one place.</div><div class="acts"><a class="btn primary" href="#/search">${icon('search')}Search</a><a class="btn tonal" href="#/explore">${icon('explore')}Explore</a></div></div></div></section>`;
  }
  const playingNow = player.current?.id === t.id;
  return `<section class="spot"><div class="spot-bg" style="background-image:url('${img(t.art)}')"></div><div class="spot-in">
    <img class="spot-art" src="${img(t.art)}" alt="">
    <div style="min-width:0"><div class="greet">${playingNow && player.playing ? 'Now playing' : playingNow ? 'Continue listening' : greeting() + ' · jump back in'}</div><h1>${esc(t.title)}</h1><div class="by">${esc(t.artist)}</div>
    <div class="acts"><button class="btn primary" data-spot-play>${icon(playingNow && player.playing ? 'pause' : 'play_arrow', true)}${playingNow && player.playing ? 'Pause' : 'Play'}</button>
    <button class="btn tonal" data-spot-radio>${icon('all_inclusive')}Radio</button>
    <button class="btn ghost" data-shuffle-liked>${icon('shuffle')}Shuffle liked</button></div></div></div></section>`;
}

function bubbles() {
  const b = (href, ic, label) => `<a class="bubble" href="${href}"><span class="c">${icon(ic, true)}</span>${label}</a>`;
  return `<div class="bubbles">${b('#/liked', 'favorite', 'Liked')}${b('#/history', 'history', 'History')}${b('#/library', 'library_music', 'Library')}${b('#/explore', 'explore', 'Explore')}${b('#/search', 'search', 'Search')}</div>`;
}

function personal() {
  const hist = S.historyList();
  let html = '';
  if (hist.length) {
    const recent = hist.slice(0, 10);
    const id = reg(recent);
    html += shelf('Jump back in', `<div class="jump">${recent.map((t, i) => `<div class="jcard" data-list="${id}" data-i="${i}" role="button" tabindex="0"><img src="${img(t.art)}" alt=""><div style="min-width:0"><div class="ell" style="font-weight:600">${esc(t.title)}</div><div class="ell muted" style="font-size:13px">${esc(t.artist)}</div></div></div>`).join('')}</div>`,
      { actions: '<a class="btn ghost" href="#/history">See all</a>' });
  }
  const rep = S.onRepeat(5);
  if (rep.length >= 3) {
    const id = reg(rep);
    html += `<div class="repeat-list">${shelf('On repeat', `<div class="tracks">${rep.map((t, i) => trackRow(t, id, i, { num: true })).join('')}</div>`, { sub: 'Your top songs right now', actions: `<button class="btn tonal" data-playall="${id}">${icon('play_arrow', true)}Play all</button>` })}</div>`;
  }
  const arts = S.topArtists(12).filter((a) => a.id);
  if (arts.length >= 3) html += shelf('Your top artists', cardRow(arts.map((a) => ({ id: a.id, kind: 'artist', title: a.name, art: a.art, subtitle: 'Artist' }))));
  $('#h-personal').innerHTML = html;
}

/**
 * Quick picks get 1–2 new songs from artists you follow, rotating on each visit and never pinned
 * (the app's QuickNewRotation: a song shown is skipped for a while, then forgotten after 45 days).
 */
async function withFollowedNew(songs) {
  const follows = S.followList().filter((a) => a.id?.startsWith('yt:') || a.id?.startsWith('js:ar:'));
  if (!follows.length) return songs;
  const rot = S.rotation(); const now = Date.now();
  for (const [k, at] of Object.entries(rot.shown)) if (now - at > 45 * 864e5) delete rot.shown[k];
  const pick = follows.sort(() => Math.random() - 0.5).slice(0, 2);
  const found = [];
  await Promise.all(pick.map(async (a) => {
    try {
      const p = await api.page(a.id);
      const heard = new Set(S.historyList().map((h) => h.id));
      const cand = (p.tracks || []).filter((x) => !heard.has(x.id) && !rot.shown[x.id] && !songs.some((s) => s.id === x.id));
      if (cand[0]) found.push(cand[0]);
    } catch { /* artist page unavailable: skip */ }
  }));
  found.slice(0, 2).forEach((x, i) => { rot.shown[x.id] = now; songs.splice(Math.min(songs.length, i === 0 ? 1 : 5), 0, x); });
  S.saveRotation(rot);
  return songs;
}

// ---- Explore ---------------------------------------------------------------------------------------------------------
export async function explore() {
  const t = nextToken();
  view().innerHTML = topbar('Explore') + `<div class="chips">
      <a class="chip" href="#/page/${encodeURIComponent('yt:FEmusic_new_releases')}">${icon('new_releases')}New releases</a>
      <a class="chip" href="#/page/${encodeURIComponent('yt:FEmusic_charts')}">${icon('leaderboard')}Charts</a>
      <a class="chip" href="#/page/${encodeURIComponent('yt:FEmusic_moods_and_genres')}">${icon('mood')}Moods &amp; genres</a></div>
    <div id="x-follow"></div><div id="x-feed">${skeleton(3)}</div>`;
  newFromFollowed(t);
  try {
    const d = await api.explore();
    if (!alive(t)) return;
    const moods = (d.explore.moods || []).filter((m) => !/^FEmusic_/.test(m.id.slice(3).split('|')[0]) || m.id.includes('|')).slice(0, 16);
    const ex = d.explore.shelves.filter((s) => !s.items.every((i) => i.kind === 'mood'));
    let html = '';
    if (ex[0]) html += feedShelves([ex[0]]);
    if (moods.length) {
      const id = reg(moods);
      html += shelf('Moods & genres', `<div class="moods">${moods.map((m, i) => `<div class="mood" data-item="${id}:${i}" role="button" tabindex="0" style="${m.color ? `border-left-color:${m.color}` : ''}">${esc(m.title)}</div>`).join('')}</div>`,
        { actions: `<a class="btn ghost" href="#/page/${encodeURIComponent('yt:FEmusic_moods_and_genres')}">See all</a>` });
    }
    html += feedShelves(ex.slice(1));
    html += feedShelves(d.charts.shelves.filter((s) => !/podcast/i.test(s.title)), { label: 'Charts' });
    html += feedShelves(d.saavn.shelves, { label: 'From JioSaavn' });
    $('#x-feed').innerHTML = html || emptyState('explore', 'Nothing to explore right now', 'Tap Retry to try again.', '<button class="btn tonal" data-retry>Retry</button>');
  } catch (e) { if (alive(t)) $('#x-feed').innerHTML = errorBlock(e); }
}

/** Explore › New: new albums & singles from the artists you follow (NewFromFollowed.kt). */
async function newFromFollowed(t) {
  const follows = S.followList().slice(0, 8);
  const box = $('#x-follow');
  if (!follows.length) {
    box.innerHTML = shelf('New from your artists', `<div class="jcard" style="max-width:520px;cursor:default">${icon('person_add')}<div>Follow artists (the button on any artist page) and their new songs show up here and in Quick picks.</div></div>`);
    return;
  }
  const items = [];
  await Promise.all(follows.map(async (a) => {
    try {
      const p = await api.page(a.id);
      const rel = (p.shelves || []).filter((s) => /single|album|release/i.test(s.title)).flatMap((s) => s.items.slice(0, 2));
      items.push(...rel.map((x) => ({ ...x, subtitle: `${a.title} · ${x.subtitle || ''}`.replace(/ · $/, '') })));
    } catch { /* skip that artist */ }
  }));
  if (!alive(t)) return;
  box.innerHTML = items.length ? shelf('New from your artists', cardRow(items.slice(0, 20)), { sub: 'From artists you follow' }) : '';
}

// ---- Search ----------------------------------------------------------------------------------------------------------
let sugTimer;
export async function search(q = '') {
  const t = nextToken();
  const src = S.settings.searchSource;
  const type = S.settings.searchType || 'all';
  view().innerHTML = `<div class="topbar"><div class="sbox">${icon('search')}<input id="q" type="search" placeholder="Songs, artists, albums, playlists" value="${esc(q)}" autocomplete="off" spellcheck="false" aria-label="Search">
      <button class="iconbtn" data-voice aria-label="Voice search">${icon('mic')}</button>
      <button class="iconbtn clear ${q ? '' : 'hidden'}" data-clear aria-label="Clear">${icon('close')}</button><div class="sugg hidden" id="sugg"></div></div></div>
    <div class="chips" style="margin:4px 0 6px">${[['all', 'All'], ['yt', 'YouTube Music'], ['js', 'JioSaavn']].map(([k, l]) => `<button class="chip ${src === k ? 'on' : ''}" data-src="${k}">${l}</button>`).join('')}</div>
    <div class="chips" style="margin:0 0 6px">${[['all', 'All'], ['songs', 'Songs'], ['videos', 'Videos'], ['albums', 'Albums'], ['artists', 'Artists'], ['playlists', 'Playlists']].map(([k, l]) => `<button class="chip ${type === k ? 'on' : ''}" data-type="${k}">${l}</button>`).join('')}</div>
    <div id="results"></div>`;
  view().querySelector('[data-voice]').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const ctl = voiceSearch({
      lang: 'hi-IN',
      onResult: (text, meta) => { if (meta && !meta.isFinal) { const i = $('#q'); if (i) i.value = text; return; } btn.classList.remove('mic-live'); if (text) go('#/search?q=' + encodeURIComponent(text)); },
      onError: (err) => { btn.classList.remove('mic-live'); toast(err?.message || 'Voice search failed'); },
    });
    if (!ctl) { toast('Voice search is not supported in this browser'); return; }
    btn.classList.add('mic-live'); toast('Listening… boliye');
  });
  view().querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
    S.setSetting('searchType', b.dataset.type);
    view().querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('on', x === b));
    if (lastSearch && q) renderResults(lastSearch.q, lastSearch.r);
  }));
  const input = $('#q');
  if (!q) { input.focus(); recent(); } else results(q, t);
  wireSearchBox(input);
}

function recent() {
  const r = S.recentSearches();
  $('#results').innerHTML = r.length
    ? shelf('Recent searches', `<div class="chips">${r.map((s) => `<a class="chip" href="#/search?q=${encodeURIComponent(s)}">${icon('history')}${esc(s)}</a>`).join('')}</div>`, { actions: '<button class="btn ghost" data-clear-searches>Clear</button>' })
    : emptyState('search', 'Search YouTube Music and JioSaavn', 'One search covers both. Tip: press / anywhere to start typing.');
}

function wireSearchBox(input) {
  const box = $('#sugg'); let sel = -1; let items = [];
  const submit = (val) => { const v = val.trim(); if (!v) return; box.classList.add('hidden'); go('#/search?q=' + encodeURIComponent(v)); };
  input.addEventListener('input', () => {
    $('[data-clear]').classList.toggle('hidden', !input.value);
    clearTimeout(sugTimer);
    const v = input.value.trim();
    if (!v) { box.classList.add('hidden'); return; }
    sugTimer = setTimeout(async () => {
      items = await api.suggest(v).catch(() => []);
      if (input.value.trim() !== v || !items.length) { box.classList.add('hidden'); return; }
      sel = -1;
      box.innerHTML = items.map((s, i) => `<button data-s="${i}">${icon('search')}<span>${esc(s)}</span></button>`).join('');
      box.classList.remove('hidden');
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    const btns = [...box.querySelectorAll('button')];
    if (e.key === 'ArrowDown' && btns.length) { sel = (sel + 1) % btns.length; btns.forEach((b, i) => b.classList.toggle('sel', i === sel)); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && btns.length) { sel = (sel - 1 + btns.length) % btns.length; btns.forEach((b, i) => b.classList.toggle('sel', i === sel)); e.preventDefault(); }
    else if (e.key === 'Enter') submit(sel >= 0 ? items[sel] : input.value);
    else if (e.key === 'Escape') box.classList.add('hidden');
  });
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) submit(items[+b.dataset.s]); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.sbox')) box.classList.add('hidden'); }, { once: true });
}

let lastSearch = null;
async function results(q, t) {
  const box = $('#results');
  box.innerHTML = `<div class="sk" style="height:150px;margin-top:20px"></div>${skeleton(2)}`;
  S.addSearch(q);
  try {
    const src = S.settings.searchSource;
    const r = await api.search(q, src);
    if (!alive(t)) return;
    lastSearch = { q, r };
    renderResults(q, r);
  } catch (e) { if (alive(t)) box.innerHTML = errorBlock(e); }
}
function renderResults(q, r) {
  const box = $('#results'); if (!box) return;
  const type = S.settings.searchType || 'all';
  const want = (k) => type === 'all' || type === k;
    const y = r.yt || {}; const j = r.js || {};
    const first = S.settings.priority === 'js' ? [j, y] : [y, j];
    const songsA = (first[0].songs || []); const songsB = (first[1].songs || []);
    const top = y.top && S.settings.priority !== 'js' ? y.top : (songsA[0] || songsB[0] || y.top);
    let html = '';
    if (want('songs') && (top || songsA.length)) {
      const topId = top ? reg([top]) : null;
      const topHtml = top ? `<div class="top-result ${top.kind === 'artist' ? 'artist' : ''}" data-item="${topId}:0" role="button" tabindex="0"><img src="${img(top.art)}" alt="">
          <div style="min-width:0"><div class="dim" style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.08em">Top result · ${esc(top.kind)}</div>
          <div style="font-size:26px;font-weight:700;letter-spacing:-.02em" class="ell">${esc(top.title)}</div><div class="muted ell">${esc(top.artist || top.subtitle || '')}</div>
          ${isTrack(top) ? `<button class="btn primary" style="margin-top:12px" data-play="${topId}:0">${icon('play_arrow', true)}Play</button>` : ''}</div></div>` : '';
      html += songsA.length
        ? `<div class="split" style="margin-top:20px"><div>${shelf('Top result', topHtml)}</div><div>${shelf(first[0] === y ? 'Songs · YouTube Music' : 'Songs · JioSaavn', tracksBlock(songsA.slice(0, 5)))}</div></div>`
        : shelf('Top result', topHtml);
    }
    if (want('songs') && songsA.length > 5) html += shelf('More songs', tracksBlock(songsA.slice(5, 15)));
    if (want('songs') && songsB.length) html += shelf(first[1] === j ? 'Songs · JioSaavn' : 'Songs · YouTube Music', tracksBlock(songsB.slice(0, 10)));
    const artists = [...(y.artists || []), ...(j.artists || [])];
    if (want('artists') && artists.length) html += shelf('Artists', cardRow(artists));
    const albums = [...(y.albums || []), ...(j.albums || [])];
    if (want('albums') && albums.length) html += shelf('Albums', cardRow(albums));
    const pls = [...(y.playlists || []), ...(j.playlists || [])];
    if (want('playlists') && pls.length) html += shelf('Playlists', cardRow(pls));
    if (want('videos') && y.videos?.length) html += shelf('Videos', cardRow(y.videos));
    if (type === 'videos' && !y.videos?.length) html += emptyState('videocam', 'No videos found', 'Try the All or Songs filter.');
    if (r.errors?.length) html += `<div class="dim" style="margin-top:24px;font-size:13px">${esc(r.errors.join(' · '))}</div>`;
    box.innerHTML = html || emptyState('search', `No results for "${q}"`, 'Check the spelling or try other words.');
}

// ---- collection / artist / mood pages ------------------------------------------------------------------------------------
export async function page(id, title = '') {
  const t = nextToken();
  view().innerHTML = topbar(title || '') + `<div class="hero"><div class="sk" style="width:232px;height:232px"></div><div style="flex:1"><div class="sk" style="height:40px;width:60%"></div></div></div>${skeleton(1)}`;
  try {
    const p = await api.page(id);
    if (!alive(t)) return;
    renderPage(p, title, t);
  } catch (e) { if (alive(t)) view().innerHTML = topbar(title || '') + errorBlock(e); }
}

function renderPage(p, title, t) {
  const tracks = p.tracks || [];
  const tid = reg(tracks);
  const isArtist = p.kind === 'artist';
  const canSave = p.kind === 'album' || p.kind === 'playlist';
  const meta = { id: p.id, kind: p.kind, title: p.title, subtitle: p.subtitle, art: p.art };
  const total = tracks.reduce((a, x) => a + (x.duration || 0), 0);
  let html = topbar('');
  if (p.title || p.art) {
    html += `<div class="hero ${isArtist ? 'artist' : ''}"><div class="hero-bg" style="background-image:url('${img(p.art)}')"></div>
      ${p.art ? `<img src="${img(p.art)}" alt="">` : ''}
      <div style="min-width:0"><div class="kind">${esc(p.kind === 'page' ? '' : p.kind)}${p.id.startsWith('js:') ? ' · JioSaavn' : ' · YouTube Music'}</div><h1>${esc(p.title || title)}</h1>
      <div class="muted">${esc(p.subtitle || '')}${tracks.length && !isArtist ? ` · ${tracks.length} songs${total ? ' · ' + Math.round(total / 60) + ' min' : ''}` : ''}</div>
      ${p.description ? `<div class="desc" style="margin-top:8px">${esc(p.description)}</div>` : ''}
      <div class="acts">${tracks.length ? `<button class="btn primary" data-playall="${tid}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${tid}">${icon('shuffle')}Shuffle</button>` : ''}
      ${isArtist ? `<button class="btn ${S.isFollowed(p.id) ? 'tonal' : 'ghost'}" data-follow>${icon(S.isFollowed(p.id) ? 'person_check' : 'person_add')}${S.isFollowed(p.id) ? 'Following' : 'Follow'}</button>` : ''}
      ${canSave ? `<button class="iconbtn ${S.isSaved(p.id) ? 'on' : ''}" data-save aria-label="Save to library">${icon(S.isSaved(p.id) ? 'library_add_check' : 'library_add')}</button>` : ''}
      ${tracks.length ? `<button class="iconbtn" data-pl-add="${tid}" aria-label="Add all to playlist">${icon('playlist_add')}</button><button class="iconbtn" data-queue-all="${tid}" aria-label="Add all to queue">${icon('queue_music')}</button>` : ''}</div></div></div>`;
  } else if (title) html = topbar(title);
  if (tracks.length) html += isArtist ? shelf('Top songs', `<div class="tracks">${tracks.slice(0, 10).map((x, i) => trackRow(x, tid, i)).join('')}</div>`)
    : `<div class="tracks" style="margin-top:8px">${tracks.map((x, i) => trackRow(x, tid, i, { num: p.kind === 'album', showArt: p.kind !== 'album' })).join('')}</div>`;
  if (p.moods?.length) {
    const id = reg(p.moods);
    html += shelf('Moods & genres', `<div class="moods">${p.moods.map((m, i) => `<div class="mood" data-item="${id}:${i}" role="button" tabindex="0" style="${m.color ? `border-left-color:${m.color}` : ''}">${esc(m.title)}</div>`).join('')}</div>`);
  }
  html += feedShelves((p.shelves || []).filter((s) => !s.items.every((i) => i.kind === 'mood')));
  if (!tracks.length && !(p.shelves || []).length && !p.moods?.length) html += emptyState('music_note', 'Nothing here', 'This page has no songs right now.');
  view().innerHTML = html;
  const v = view();
  v.querySelector('[data-follow]')?.addEventListener('click', (e) => {
    const on = S.toggleFollow(meta); toast(on ? `Following ${p.title}` : `Unfollowed ${p.title}`);
    e.currentTarget.className = `btn ${on ? 'tonal' : 'ghost'}`; e.currentTarget.innerHTML = `${icon(on ? 'person_check' : 'person_add')}${on ? 'Following' : 'Follow'}`;
  });
  v.querySelector('[data-save]')?.addEventListener('click', (e) => {
    const on = S.toggleSaved(meta); toast(on ? 'Saved to your library' : 'Removed from your library');
    e.currentTarget.classList.toggle('on', on); e.currentTarget.innerHTML = icon(on ? 'library_add_check' : 'library_add');
  });
  if (p.art) artColors(p.art).then((c) => { if (alive(t) && !player.current) applyTheme(c); });
}

// ---- Library ----------------------------------------------------------------------------------------------------------
export function library() {
  nextToken();
  const pls = S.playlistList(); const liked = S.likedList(); const follows = S.followList(); const saved = S.savedList();
  const plCards = [
    { id: '#liked', kind: 'local', title: 'Liked songs', subtitle: `${liked.length} songs`, art: liked[0]?.art },
    ...pls.map((p) => ({ id: '#pl:' + p.id, kind: 'local', title: p.name, subtitle: `${p.tracks.length} songs`, art: p.tracks[0]?.art })),
  ];
  const pid = reg(plCards);
  let html = topbar('Library', `<button class="btn tonal" data-new-pl>${icon('add')}New playlist</button>`);
  html += shelf('Your playlists', `<div class="row">${plCards.map((c, i) => card(c, pid, i)).join('')}</div>`);
  html += follows.length ? shelf('Artists you follow', cardRow(follows.map((a) => ({ ...a, kind: 'artist', subtitle: 'Artist' }))))
    : shelf('Artists you follow', '<div class="muted">Follow artists from their page. Their new songs show up in Explore and Quick picks.</div>');
  if (saved.length) html += shelf('Saved albums & playlists', cardRow(saved));
  const hist = S.historyList().slice(0, 8);
  if (hist.length) html += shelf('Recently played', tracksBlock(hist), { actions: '<a class="btn ghost" href="#/history">See all</a>' });
  html += shelf('Downloads & local', `<div class="chips">
      <a class="chip" href="#/downloads">${icon('download')}Downloaded songs</a>
      <button class="chip" data-local-pick>${icon('upload')}Play local files</button>
      <a class="chip" href="#/stats">${icon('leaderboard')}Your stats & Wrapped</a></div>
    <div class="dim" style="margin-top:10px;font-size:13px">Downloads play offline. Local files: pick audio from this device, or drag & drop anywhere.</div>
    <div id="lib-locals">${S.localList().length ? tracksBlock(S.localList()) : ''}</div>`);
  html += shelf('Backup', `<div class="chips"><button class="chip" data-export>${icon('download')}Export library</button><button class="chip" data-import>${icon('upload')}Import backup</button></div>
    <div class="dim" style="margin-top:10px;font-size:13px">Everything is kept in this browser only. Export it to move to another browser or computer.</div>`);
  view().innerHTML = html;
  view().querySelector('[data-local-pick]')?.addEventListener('click', pickLocalFiles);
}

export function pickLocalFiles() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'audio/*'; inp.multiple = true;
  inp.onchange = async () => {
    if (!inp.files.length) return;
    const tracks = await localFilesToTracks(inp.files);
    if (!tracks.length) return toast('No audio files found');
    S.addLocal(tracks);
    toast(`${tracks.length} local file${tracks.length > 1 ? 's' : ''} added`);
    player.playList(tracks, 0, { context: { title: 'Local files' } });
  };
  inp.click();
}

export async function downloadsView() {
  const t = nextToken();
  view().innerHTML = topbar('Downloaded songs') + skeleton(1);
  const list = await DL.listDownloads().catch(() => []);
  if (!alive(t)) return;
  const tracks = list.map((d) => ({ ...(d.track || d), downloaded: true }));
  const total = await DL.totalSize().catch(() => list.reduce((a, d) => a + (d.size || 0), 0));
  const id = reg(tracks);
  view().innerHTML = topbar('Downloaded songs') +
    `<div class="muted" style="margin:8px 0 16px">${tracks.length} songs · ${DL.fmtSize(total)} · play offline, no internet needed</div>` +
    (tracks.length ? `<div class="acts" style="margin-bottom:14px"><button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play all</button>
      <button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button></div>
      <div class="tracks">${tracks.map((x, i) => trackRow(x, id, i)).join('')}</div>
      <div class="dim" style="font-size:13px;margin-top:12px">Delete a download from its ⋮ menu in this list.</div>`
      : emptyState('download', 'No downloads yet', 'Use ⋮ → Download for offline on any song. JioSaavn songs download directly; YouTube songs via their JioSaavn match.'));
}

export function statsView() {
  nextToken();
  const st = computeStats({ history: S.historyList(), stats: S.statsData(), liked: S.likedList() });
  const hours = Math.floor((st.totalSeconds || 0) / 3600); const mins = Math.round(((st.totalSeconds || 0) % 3600) / 60);
  const tod = st.timeOfDay || {};
  const buckets = [['Morning', tod.morning || 0], ['Afternoon', tod.afternoon || 0], ['Evening', tod.evening || 0], ['Night', tod.night || 0]];
  const maxB = Math.max(1, ...buckets.map((b) => b[1]));
  const topSongs = st.topSongs || []; const sid = reg(topSongs.map((x) => x.track || x));
  view().innerHTML = topbar('Your stats') + `
    <div class="stat-grid">
      <div class="stat-card"><b>${st.totalPlays || 0}</b><span>Songs played</span></div>
      <div class="stat-card"><b>${hours}h ${mins}m</b><span>Listening time (est.)</span></div>
      <div class="stat-card"><b>${st.streakDays || 0} din</b><span>Day streak</span></div>
      <div class="stat-card"><b>${S.likedList().length}</b><span>Liked songs</span></div>
    </div>
    ${shelf('Kab sunte ho', `<div class="bars">${buckets.map(([l, v]) => `<div style="height:${Math.max(4, v / maxB * 100)}%"><span>${l} · ${v}</span></div>`).join('')}</div><div style="height:24px"></div>`)}
    ${topSongs.length ? shelf('Top songs', `<div class="tracks">${topSongs.map((x, i) => trackRow(x.track || x, sid, i, { num: true })).join('')}</div>`) : emptyState('leaderboard', 'Abhi stats khaali hai', 'Kuch gaane chalao, Wrapped yahi banega.')}
    ${(st.topArtists || []).length ? shelf('Top artists', cardRow(st.topArtists.map((a) => ({ id: a.id || '', kind: 'artist', title: a.name, art: a.art, subtitle: 'Artist' })).filter((a) => a.id))) : ''}
    ${(st.onRepeat || []).length ? shelf('On repeat', tracksBlock(st.onRepeat.map((x) => x.track || x))) : ''}`;
}

export function liked() {
  nextToken();
  const list = S.likedList(); const id = reg(list);
  view().innerHTML = topbar('Liked songs') + `<div class="hero"><div class="hero-bg" style="background:linear-gradient(135deg,var(--accent),transparent)"></div>
    <img src="${img(list[0]?.art)}" alt=""><div><div class="kind">Playlist</div><h1>Liked songs</h1><div class="muted">${list.length} songs</div>
    <div class="acts">${list.length ? `<button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button><button class="btn tonal" data-dlall="${id}">${icon('download')}Download all</button>` : ''}</div></div></div>
    ${list.length ? `<div class="tracks">${list.map((t, i) => trackRow(t, id, i)).join('')}</div>` : emptyState('favorite', 'No liked songs yet', 'Tap the heart on any song and it lands here.')}`;
}

export function history() {
  nextToken();
  const list = S.historyList(); const id = reg(list);
  const groups = new Map();
  list.forEach((t, i) => {
    const d = new Date(t.at); const today = new Date(); const y = new Date(Date.now() - 864e5);
    const label = d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
    if (!groups.has(label)) groups.set(label, []); groups.get(label).push(i);
  });
  view().innerHTML = topbar('History', list.length ? `<button class="btn ghost" data-clear-history>${icon('delete')}Clear</button>` : '') +
    (list.length ? [...groups].map(([label, idx]) => shelf(label, `<div class="tracks">${idx.map((i) => trackRow(list[i], id, i)).join('')}</div>`)).join('')
      : emptyState('history', S.settings.pauseHistory ? 'History is paused' : 'Nothing played yet', S.settings.pauseHistory ? 'Turn it back on in Settings › Privacy.' : 'Songs you play show up here.'));
}

export function localPlaylist(pid) {
  nextToken();
  const p = S.getPlaylist(pid);
  if (!p) { view().innerHTML = topbar('Playlist') + emptyState('queue_music', 'Playlist not found', 'It may have been deleted.'); return; }
  const id = reg(p.tracks);
  view().innerHTML = topbar('') + `<div class="hero"><div class="hero-bg" style="background-image:url('${img(p.tracks[0]?.art)}')"></div>
    <img src="${img(p.tracks[0]?.art)}" alt=""><div style="min-width:0"><div class="kind">Your playlist</div><h1>${esc(p.name)}</h1>
    <div class="muted">${p.tracks.length} songs · ${Math.round(p.tracks.reduce((a, t) => a + (t.duration || 0), 0) / 60)} min</div>
    <div class="acts">${p.tracks.length ? `<button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button><button class="btn tonal" data-dlall="${id}">${icon('download')}Download all</button>` : ''}
    <button class="iconbtn" data-rename-pl="${p.id}" aria-label="Rename">${icon('edit')}</button><button class="iconbtn" data-delete-pl="${p.id}" aria-label="Delete">${icon('delete')}</button></div></div></div>
    ${p.tracks.length ? `<div class="tracks" data-reorder="${p.id}">${p.tracks.map((t, i) => trackRow(t, id, i).replace('class="trk', 'draggable="true" class="trk')).join('')}</div>
      <div class="dim" style="font-size:13px;margin-top:10px">Drag songs to reorder.</div>` : emptyState('playlist_add', 'This playlist is empty', 'Add songs from their ⋮ menu → Add to playlist.')}`;
  const box = view().querySelector('[data-reorder]');
  if (box) dragReorder(box, (from, to) => { const [x] = p.tracks.splice(from, 1); p.tracks.splice(to, 0, x); S.savePlaylist(p); localPlaylist(pid); });
}

export function dragReorder(box, onMove) {
  let from = -1;
  box.addEventListener('dragstart', (e) => { const r = e.target.closest('.trk'); if (!r) return; from = +r.dataset.i; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  box.addEventListener('dragend', (e) => e.target.closest('.trk')?.classList.remove('dragging'));
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above')); e.target.closest('.trk')?.classList.add('drop-above'); });
  box.addEventListener('drop', (e) => { e.preventDefault(); const r = e.target.closest('.trk'); if (!r || from < 0) return; const to = +r.dataset.i; if (to !== from) onMove(from, to); from = -1; });
}

// ---- Settings ------------------------------------------------------------------------------------------------------------
const sw = (key, label, sub, ic) => `<label class="set">${icon(ic)}<div class="lbl"><b>${label}</b><span>${sub}</span></div><span class="switch"><input type="checkbox" data-set="${key}" ${S.settings[key] ? 'checked' : ''}><i></i></span></label>`;
const sel = (key, label, sub, ic, opts) => `<div class="set">${icon(ic)}<div class="lbl"><b>${label}</b><span>${sub}</span></div><select class="field" data-set="${key}">${opts.map(([v, l]) => `<option value="${v}" ${String(S.settings[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;

// Settings home + sub-pages, mirroring Android SettingsHome.kt categories/order/search.
// Categories: Listening (quality, playback, sound, lyrics) · Look & feel (appearance, customize) ·
// Music sources (sources) · Smart features (artists) · Your music & data (stats, storage, backup, privacy) ·
// Help & about (diagnostics, about). Android-only pages (accounts, integrations, AI) have no web equivalent,
// so they are not shown as dummy rows.
const SET_CATS = [
  ['Listening', ['quality', 'playback', 'sound', 'lyrics']],
  ['Look & feel', ['appearance', 'customize']],
  ['Music sources', ['sources']],
  ['Smart features', ['artists']],
  ['Your music & data', ['stats', 'storage', 'backup', 'privacy']],
  ['Help & about', ['diagnostics', 'about']],
];
const SET_ENTRIES = {
  quality: ['speed', 'Quality', 'quality high data saver bitrate 320 96 video 1080p 720p download'],
  playback: ['play_arrow', 'Playback', 'crossfade gapless autoplay infinite radio sleep sponsorblock speed youtube jiosaavn background'],
  sound: ['graphic_eq', 'Sound', 'equalizer eq preset bass levelling normalize visualizer beat'],
  lyrics: ['lyrics', 'Lyrics', 'lrclib synced share card line'],
  appearance: ['palette', 'Appearance', 'theme presets obsidian nord vaporwave amoled dark light pure black dynamic colour artwork accent'],
  customize: ['tune', 'Customize', 'theme presets obsidian nord vaporwave amoled corners roundness reduce motion visualizer'],
  sources: ['explore', 'Sources', 'home feed search priority region languages jiosaavn youtube music'],
  artists: ['person', 'Your artists', 'artists follow favourite top recommendations'],
  stats: ['leaderboard', 'Listen stats', 'stats wrapped top songs artists streak minutes'],
  storage: ['download', 'Storage', 'downloads offline local files clear space size delete'],
  backup: ['upload', 'Backup & restore', 'backup restore export import reset file'],
  privacy: ['history', 'Privacy', 'pause history clear search data browser'],
  diagnostics: ['wifi_off', 'Diagnostics', 'test source status network jiosaavn invidious piped sponsorblock'],
  about: ['info', 'About & licenses', 'version about keyboard shortcuts sources lrclib'],
};
function setSubtitle(page) {
  const st = S.settings;
  switch (page) {
    case 'quality': return st.quality === 'low' ? 'Data saver · 96 kbps' : 'High · 320 kbps when available';
    case 'playback': return [st.gapless ? 'Gapless' : st.crossfade > 0 ? `Crossfade ${st.crossfade}s` : 'No crossfade', st.infinite ? 'Infinite play on' : 'Infinite play off'].join(' · ');
    case 'sound': return st.eqOn ? `EQ: ${st.eqPreset}` : 'EQ off';
    case 'lyrics': return 'LRCLIB · synced lines · share card';
    case 'appearance': return [st.theme, st.artColors ? 'Colours from artwork' : 'Fixed accent', st.pureBlack ? 'Pure black' : null].filter(Boolean).join(' · ');
    case 'customize': return 'Theme presets, corners, motion';
    case 'sources': return `${st.homeSource === 'yt' ? 'YouTube Music' : 'JioSaavn'} home · ${st.region}`;
    case 'artists': { const n = S.followList().length; return n ? `${n} followed` : 'Follow artists to tune Home'; }
    case 'stats': return 'Your most played songs, artists and streak';
    case 'storage': return 'Downloads and local files';
    case 'backup': return 'Save liked songs, playlists, history and settings to a file';
    case 'privacy': return st.pauseHistory ? 'History paused' : 'History, searches, clear data';
    case 'diagnostics': return 'Test every source';
    default: return 'UpZe Web · YouTube Music + JioSaavn';
  }
}

export function settingsView(page = '') {
  nextToken();
  if (page && SET_ENTRIES[page]) return settingsPage(page);
  const row = (p) => { const [ic, title] = SET_ENTRIES[p]; return `<a class="set" href="#/settings/${p}" data-set-row="${p}">${icon(ic)}<div class="lbl"><b>${title}</b><span>${esc(setSubtitle(p))}</span></div>${icon('keyboard_arrow_right')}</a>`; };
  view().innerHTML = topbar('Settings') + `
    <div class="sbox" style="margin:6px 0 18px">${icon('search')}<input id="set-q" type="search" placeholder="Search settings" autocomplete="off" aria-label="Search settings"></div>
    <div id="set-list">${SET_CATS.map(([cat, pages]) => `<div class="set-group" data-cat><h3>${cat}</h3>${pages.map(row).join('')}</div>`).join('')}
    <div class="empty hidden" id="set-none">${icon('search')}<h3>No matching settings</h3><div>Try “crossfade”, “theme” or “download”.</div></div></div>`;
  $('#set-q').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let any = false;
    view().querySelectorAll('[data-cat]').forEach((g) => {
      let shown = 0;
      g.querySelectorAll('[data-set-row]').forEach((r) => {
        const [ic, title, kw] = SET_ENTRIES[r.dataset.setRow];
        const hit = !q || q.split(/\s+/).every((t) => title.toLowerCase().includes(t) || kw.includes(t));
        r.classList.toggle('hidden', !hit); if (hit) shown++;
      });
      g.classList.toggle('hidden', !shown); if (shown) any = true;
    });
    $('#set-none').classList.toggle('hidden', any);
  });
}

const presetPicker = (st) => `<div class="set" style="align-items:flex-start">${icon('palette')}<div class="lbl"><b>Theme presets</b><span>Android app wale 8 themes — Obsidian, Nord, Vaporwave, AMOLED…</span>
      <div class="preset-row">
        <button class="preset ${!st.themePreset ? 'on' : ''}" data-preset=""><span class="sw" style="background:var(--s2)"><i style="background:var(--accent)"></i></span>None<br><small>Artwork colours</small></button>
        ${THEME_PRESETS.map((pr) => `<button class="preset ${st.themePreset === pr.id ? 'on' : ''}" data-preset="${esc(pr.id)}"><span class="sw" style="background:${esc(pr.vars?.['--canvas'] || '#16161A')}"><i style="background:${esc(pr.accent || pr.vars?.['--accent'] || '#B9C3FF')}"></i></span>${esc(pr.name)}</button>`).join('')}
      </div></div></div>`;
function settingsPage(page) {
  const st = S.settings;
  const [, title] = SET_ENTRIES[page];
  let body = '';
  if (page === 'quality') body = `<div class="set-group">
    ${sel('quality', 'JioSaavn quality', 'Data saver uses the 96 kbps stream', 'speed', [['high', 'High (320 kbps when available)'], ['low', 'Data saver (96 kbps)']])}
    ${sel('videoQuality', 'Video song quality', 'Song|Video mode picture quality', 'videocam', [['auto', 'Auto (720p, 360p on data saver)'], ['360', '360p'], ['480', '480p'], ['720', '720p'], ['1080', '1080p']])}
    <div class="set">${icon('download')}<div class="lbl"><b>Downloads</b><span>Downloaded songs keep the quality they were saved at (highest available)</span></div><a class="btn tonal" href="#/downloads">Open</a></div></div>`;
  else if (page === 'playback') body = `<div class="set-group">
    ${sw('infinite', 'Infinite play', 'When the queue ends, keep going with related songs', 'all_inclusive')}
    ${sw('ytViaSaavn', 'Play YouTube songs from JioSaavn when possible', 'Same song from JioSaavn: background play, EQ and downloads work', 'graphic_eq')}
    ${sel('speed', 'Playback speed', 'Both sources', 'speed', [[0.75, '0.75×'], [1, 'Normal'], [1.1, '1.1×'], [1.25, '1.25×'], [1.5, '1.5×'], [2, '2×']])}
    <div class="set">${icon('all_inclusive')}<div class="lbl"><b>Crossfade</b><span>${st.crossfade ? st.crossfade + ' seconds — gaana dusre me ghul jata hai' : 'Off'}</span></div><input type="range" class="slim" min="0" max="12" step="1" value="${st.crossfade}" data-set="crossfade" style="width:180px;--v:${st.crossfade / 12 * 100}%"></div>
    ${sw('gapless', 'Gapless', 'Next song pehle se ready, bina rukawat switch (crossfade off ho tab)', 'queue_music')}
    ${sw('sponsorBlock', 'SponsorBlock', 'YouTube gaano ke intro/outro/sponsor auto-skip', 'skip_next')}
    <div class="set">${icon('bedtime')}<div class="lbl"><b>Sleep timer</b><span>Player ke Sleep chip se set hota hai</span></div></div></div>`;
  else if (page === 'sound') body = `<div class="set-group">
    ${sw('eqOn', 'Equalizer', '10-band EQ for JioSaavn / downloaded / local audio (YouTube stream can\'t be processed)', 'graphic_eq')}
    ${sel('eqPreset', 'Preset', 'Starting point for the bands', 'tune', Object.keys(EQ_PRESETS).map((k) => [k, k.replace('_', ' ')]).concat(st.eqPreset === 'Custom' ? [['Custom', 'Custom']] : []))}
    <div class="eq">${EQ_FREQS.map((f, i) => `<label><span>${st.eq[i] > 0 ? '+' : ''}${st.eq[i]}</span><input type="range" min="-12" max="12" step="1" value="${st.eq[i]}" data-band="${i}" aria-label="${f} Hz"><span>${f >= 1000 ? f / 1000 + 'k' : f}</span></label>`).join('')}</div>
    <div class="set">${icon('volume_up')}<div class="lbl"><b>Bass boost</b><span>${st.bass} dB</span></div><input type="range" class="slim" min="0" max="12" step="1" value="${st.bass}" data-set="bass" style="width:180px;--v:${st.bass / 12 * 100}%"></div>
    ${sw('normalize', 'Volume levelling', 'Evens out loud and quiet songs (JioSaavn audio)', 'graphic_eq')}
    ${sw('visualizer', 'Visualizer', 'Player me beat bars (JioSaavn / downloaded / local songs)', 'graphic_eq')}</div>`;
  else if (page === 'lyrics') body = `<div class="set-group">
    <div class="set">${icon('lyrics')}<div class="lbl"><b>Lyrics provider</b><span>LRCLIB — free community library, synced lines jahan available hain</span></div></div>
    <div class="set">${icon('share')}<div class="lbl"><b>Lyrics share card</b><span>Player › Lyrics › “Share line as card” — current line ka image card banta hai</span></div></div>
    <div class="set">${icon('info')}<div class="lbl"><b>Tap a line</b><span>Synced lyrics me kisi line pe tap karne se gaana wahi se chalta hai</span></div></div></div>`;
  else if (page === 'appearance') body = `<div class="set-group">
    ${sel('theme', 'Theme', 'Dark, light or follow your system', 'dark_mode', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']])}
    ${sw('pureBlack', 'Pure black', 'True black surfaces in dark theme (OLED)', 'dark_mode')}
    ${sw('artColors', 'Colours from artwork', 'The whole app takes its colours from what is playing', 'palette')}
    <div class="set">${icon('palette')}<div class="lbl"><b>Accent colour</b><span>Used when "Colours from artwork" is off</span></div><input type="color" data-set="accent" value="${esc(st.accent)}" style="width:48px;height:36px;border:0;background:none;cursor:pointer"></div>
    ${presetPicker(st)}</div>`;
  else if (page === 'customize') body = `<div class="set-group">
    ${presetPicker(st)}
    <div class="set">${icon('tune')}<div class="lbl"><b>Corner roundness</b><span>${Math.round(st.corners * 100)}% · cards, rows, artwork and sheets</span></div><input type="range" class="slim" min="0.5" max="1.5" step="0.05" value="${st.corners}" data-set="corners" style="width:180px;--v:${(st.corners - 0.5) * 100}%"></div>
    ${sw('reduceMotion', 'Reduce motion', 'Turn off the drifting aura and transitions', 'auto_awesome')}
    ${sw('visualizer', 'Visualizer', 'Player me beat bars', 'graphic_eq')}</div>`;
  else if (page === 'sources') body = `<div class="set-group">
    ${sel('homeSource', 'Home feed', 'Which catalogue fills Home first', 'home', [['yt', 'YouTube Music'], ['js', 'JioSaavn']])}
    ${sel('priority', 'Search priority', 'Whose songs come first in search results', 'search', [['yt', 'YouTube Music first'], ['js', 'JioSaavn first']])}
    ${sel('searchSource', 'Search source', 'Default source filter on Search', 'search', [['all', 'All'], ['yt', 'YouTube Music'], ['js', 'JioSaavn']])}
    ${sel('region', 'Region', 'Charts and recommendations from YouTube Music', 'explore', [['IN', 'India'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['AE', 'UAE'], ['PK', 'Pakistan'], ['BD', 'Bangladesh'], ['NP', 'Nepal'], ['LK', 'Sri Lanka'], ['SG', 'Singapore'], ['DE', 'Germany'], ['FR', 'France'], ['JP', 'Japan'], ['KR', 'South Korea'], ['BR', 'Brazil']])}
    ${sel('languages', 'JioSaavn languages', 'Home and charts from JioSaavn', 'music_note', [['hindi,english', 'Hindi + English'], ['hindi', 'Hindi'], ['english', 'English'], ['punjabi,hindi', 'Punjabi + Hindi'], ['tamil', 'Tamil'], ['telugu', 'Telugu'], ['marathi', 'Marathi'], ['gujarati', 'Gujarati'], ['bengali', 'Bengali'], ['kannada', 'Kannada'], ['malayalam', 'Malayalam'], ['bhojpuri', 'Bhojpuri'], ['haryanvi', 'Haryanvi'], ['rajasthani', 'Rajasthani'], ['odia', 'Odia'], ['assamese', 'Assamese']])}
    <div class="set">${icon('info')}<div class="lbl"><b>YouTube fallback</b><span>Main YouTube source down ho to Piped fallback apne aap lag jata hai</span></div></div></div>`;
  else if (page === 'artists') {
    const follows = S.followList(); const top = S.topArtists(12).filter((a) => a.id);
    body = (follows.length ? shelf('Artists you follow', cardRow(follows.map((a) => ({ ...a, kind: 'artist', subtitle: 'Artist' }))))
      : `<div class="set-group"><div class="set">${icon('person_add')}<div class="lbl"><b>No followed artists yet</b><span>Artist page pe Follow dabao — unke naye gaane Explore aur Quick picks me aayenge</span></div></div></div>`)
      + (top.length >= 3 ? shelf('Your top artists', cardRow(top.map((a) => ({ id: a.id, kind: 'artist', title: a.name, art: a.art, subtitle: 'Artist' })))) : '');
  }
  else if (page === 'stats') body = `<div class="set-group">
    <a class="set" href="#/stats">${icon('leaderboard')}<div class="lbl"><b>Open Listen stats & Wrapped</b><span>Top songs, top artists, streak, kab sunte ho</span></div>${icon('keyboard_arrow_right')}</a></div>`;
  else if (page === 'storage') body = `<div class="set-group">
    <a class="set" href="#/downloads">${icon('download')}<div class="lbl"><b>Downloaded songs</b><span id="set-dl-size">Checking…</span></div>${icon('keyboard_arrow_right')}</a>
    <button class="set" data-local-pick style="width:100%;text-align:left">${icon('upload')}<div class="lbl"><b>Play local files</b><span>Is device ke audio files chuno (ya kahin bhi drag & drop karo)</span></div></button>
    <button class="set" data-clear-downloads style="width:100%;text-align:left">${icon('delete')}<div class="lbl"><b>Delete all downloads</b><span>Offline gaane is browser se hat jayenge</span></div></button></div>`;
  else if (page === 'backup') body = `<div class="set-group">
    <button class="set" data-export style="width:100%;text-align:left">${icon('download')}<div class="lbl"><b>Export backup</b><span>Likes, playlists, follows, history and settings as a file</span></div></button>
    <button class="set" data-import style="width:100%;text-align:left">${icon('upload')}<div class="lbl"><b>Import backup</b><span>Restore from an UpZe Web backup file</span></div></button>
    <button class="set" data-reset style="width:100%;text-align:left">${icon('refresh')}<div class="lbl"><b>Reset UpZe Web</b><span>Deletes everything stored in this browser</span></div></button></div>`;
  else if (page === 'privacy') body = `<div class="set-group">
    ${sw('pauseHistory', 'Pause history', 'Plays and searches are not saved while this is on', 'history')}
    <button class="set" data-clear-history style="width:100%;text-align:left">${icon('delete')}<div class="lbl"><b>Clear listening history</b><span>History, On repeat and your top artists</span></div></button>
    <button class="set" data-clear-searches style="width:100%;text-align:left">${icon('search')}<div class="lbl"><b>Clear search history</b><span>Recent searches</span></div></button>
    <div class="set">${icon('info')}<div class="lbl"><b>Where your data is</b><span>Only in this browser. Downloads IndexedDB me, baaki localStorage me. Kuch bhi server pe nahi jata.</span></div></div></div>`;
  else if (page === 'diagnostics') body = `<div class="set-group" id="diag">
    ${['JioSaavn', 'YouTube (Invidious)', 'YouTube fallback (Piped)', 'SponsorBlock', 'Lyrics (LRCLIB)'].map((n) => `<div class="set">${icon('wifi_off')}<div class="lbl"><b>${n}</b><span data-diag="${n}">Not tested yet</span></div></div>`).join('')}
    <button class="btn primary" data-diag-run style="margin-top:12px">${icon('refresh')}Test every source</button></div>`;
  else if (page === 'about') body = `<div class="set-group">
    <div class="set"><img src="icons/icon-64.png" alt="" style="width:40px;height:40px;border-radius:var(--r12)"><div class="lbl"><b>UpZe Web</b><span>The UpZe music app for your browser. Sources: YouTube Music and JioSaavn, both with background playback. Lyrics: LRCLIB. SponsorBlock data: sponsor.ajay.app.</span></div></div>
    <div class="set">${icon('keyboard')}<div class="lbl"><b>Keyboard shortcuts</b><span>
      <span class="kbd">Space</span> play/pause · <span class="kbd">←</span><span class="kbd">→</span> seek 10 s · <span class="kbd">Shift</span>+<span class="kbd">←</span><span class="kbd">→</span> previous/next ·
      <span class="kbd">↑</span><span class="kbd">↓</span> volume · <span class="kbd">L</span> like · <span class="kbd">S</span> shuffle · <span class="kbd">R</span> repeat · <span class="kbd">M</span> mute · <span class="kbd">F</span> full player · <span class="kbd">/</span> search</span></div></div></div>`;
  view().innerHTML = `<div class="topbar"><button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button><h1>${esc(title)}</h1></div>` + body;
  wireSettings(page);
}

function wireSettings(page) {
  const v = view();
  v.querySelectorAll('[data-set]').forEach((el) => {
    const key = el.dataset.set;
    const ev = el.type === 'range' || el.type === 'color' ? 'input' : 'change';
    el.addEventListener(ev, () => {
      let val = el.type === 'checkbox' ? el.checked : el.value;
      if (['corners', 'bass', 'speed', 'crossfade'].includes(key)) val = Number(val);
      if (el.type === 'range') el.style.setProperty('--v', ((val - el.min) / (el.max - el.min)) * 100 + '%');
      if (key === 'eqPreset') S.setSetting('eq', [...EQ_PRESETS[val]]);
      if (key === 'speed') { player.setSpeed(val); return; }
      S.setSetting(key, val);
      if (['theme', 'pureBlack', 'artColors', 'accent', 'corners', 'reduceMotion'].includes(key)) {
        artColors(player.current?.art).then(applyTheme);
        if (key === 'corners') el.closest('.set').querySelector('.lbl span').textContent = `${Math.round(val * 100)}% · cards, rows, artwork and sheets`;
      }
      if (['eqOn', 'eqPreset', 'bass', 'normalize', 'visualizer'].includes(key)) {
        player.applyEq();
        if (key === 'eqPreset') settingsPage(page);
        if (key === 'bass') el.closest('.set').querySelector('.lbl span').textContent = `${val} dB`;
      }
      if (key === 'crossfade') el.closest('.set').querySelector('.lbl span').textContent = val ? val + ' seconds — gaana dusre me ghul jata hai' : 'Off';
      if (key === 'videoQuality') player.setVideoQuality(val);
      if (['region', 'languages', 'homeSource'].includes(key)) toast('Home and Explore will use this from now');
    });
  });
  v.querySelectorAll('[data-band]').forEach((el) => el.addEventListener('input', () => {
    const eq = [...S.settings.eq]; eq[+el.dataset.band] = Number(el.value);
    S.setSetting('eq', eq); S.setSetting('eqPreset', 'Custom');
    el.previousElementSibling.textContent = (el.value > 0 ? '+' : '') + el.value;
    player.applyEq();
  }));
  v.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    S.setSetting('themePreset', b.dataset.preset);
    const pr = THEME_PRESETS.find((x) => x.id === b.dataset.preset);
    if (pr?.settings) for (const [k, val] of Object.entries(pr.settings)) if (k in S.settings) S.setSetting(k, val);
    artColors(player.current?.art).then(applyTheme);
    settingsPage(page);
  }));
  v.querySelector('[data-local-pick]')?.addEventListener('click', pickLocalFiles);
  v.querySelector('[data-reset]')?.addEventListener('click', async () => {
    if (await confirmDialog('Reset UpZe Web?', 'Likes, playlists, follows, history and settings in this browser will be deleted. Export a backup first if you want to keep them.', 'Reset')) S.resetAll();
  });
  if (page === 'storage') {
    DL.listDownloads().then(async (l) => {
      const el = $('#set-dl-size'); if (el) el.textContent = `${l.length} songs · ${DL.fmtSize(await DL.totalSize().catch(() => 0))} · offline`;
    }).catch(() => {});
    v.querySelector('[data-clear-downloads]')?.addEventListener('click', async () => {
      if (!await confirmDialog('Delete all downloads?', 'Offline songs will be removed from this browser.')) return;
      const l = await DL.listDownloads().catch(() => []);
      for (const d of l) await DL.deleteDownload(d.id);
      toast('Downloads deleted'); settingsPage('storage');
    });
  }
  if (page === 'diagnostics') {
    v.querySelector('[data-diag-run]').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const tests = [
        ['JioSaavn', () => fetch('https://saavnx.vercel.app/api/search/songs?query=tum%20hi%20ho&limit=1')],
        ['YouTube (Invidious)', () => fetch('https://yt.chocolatemoo53.com/api/v1/search?q=tum+hi+ho&type=video')],
        ['YouTube fallback (Piped)', () => fetch('https://pipedapi.ducks.party/search?q=tum+hi+ho&filter=videos')],
        ['SponsorBlock', () => fetch('https://sponsor.ajay.app/api/skipSegments?videoID=dQw4w9WgXcQ&categories=%5B%22sponsor%22%5D')],
        ['Lyrics (LRCLIB)', () => fetch('https://lrclib.net/api/search?track_name=Tum+Hi+Ho')],
      ];
      for (const [name, fn] of tests) {
        const el = v.querySelector(`[data-diag="${name}"]`); if (!el) continue;
        el.textContent = 'Testing…';
        const t0 = performance.now();
        try { const r = await fn(); el.textContent = r.ok || r.status === 404 ? `Working · ${Math.round(performance.now() - t0)} ms` : `Answered ${r.status} · ${Math.round(performance.now() - t0)} ms`; }
        catch { el.textContent = 'Not reachable right now'; }
      }
      e.currentTarget.disabled = false;
    });
  }
}
