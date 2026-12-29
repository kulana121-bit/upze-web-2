// Screens: Search, collection / artist pages, Liked, History, playlists, small Settings.
import * as api from './api.js?v=25';
import * as S from './store.js?v=25';
import { icon } from './icons.js?v=25';
import { player } from './player.js?v=25';
import {
  $, esc, img, fmt, reg, tracksBlock, cardRow, quickPicks, shelf, skeleton, emptyState, card, trackRow,
  toast, confirmDialog, applyTheme, artColors, menu, go, songs,
} from './ui.js?v=25';
import * as L from './logic.js?v=25';

const view = () => $('#view');
const isTrack = (x) => x && (x.kind === 'song' || x.kind === 'video');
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

let token = 0; // bumps on every navigation so a slow load never paints over a newer page
export const nextToken = () => ++token;
export const currentToken = () => token;
const alive = (t) => t === token;

function topbar(title, extra = '') {
  return `<div class="topbar">${location.hash.split('/').length > 2 ? `<button class="iconbtn" data-back aria-label="Back">${icon('arrow_back')}</button>` : ''}<h1>${esc(title)}</h1><div style="flex:1"></div>${extra}</div>`;
}
const errorBlock = (e, retry = true) => emptyState('cloud_off', "Couldn't load this", e.message || String(e), retry ? '<button class="btn tonal" data-retry>Retry</button>' : '');

/** Feed shelves → HTML; song-only shelves become Quick-picks style when they're the first one. */
function feedShelves(shelves, { label = '' } = {}) {
  return shelves.map((s) => {
    const seen = new Set(); s = { ...s, items: s.items.filter((t) => { if (!t) return false; const keys = shelfKeys(t); if (keys.some((k) => seen.has(k))) return false; keys.forEach((k) => seen.add(k)); return true; }) };
    const songs = s.items.filter(isTrack);
    const sub = label || (s.src === 'js' ? 'JioSaavn' : '');
    if (songs.length === s.items.length && songs.length >= 8 && /quick|mix|picks|songs|trending/i.test(s.title)) {
      const id = reg(songs);
      return shelf(s.title, quickPicks(songs), { sub, actions: `<button class="btn tonal" data-playall="${id}">${icon('play_arrow', true)}Play all</button>` });
    }
    return shelf(s.title, cardRow(s.items), { sub });
  }).join('');
}

// ---- Search ----------------------------------------------------------------------------------------------------------
let sugTimer;
export async function search(q = '') {
  const t = nextToken();
  const src = S.settings.searchSource;
  const type = S.settings.searchType || 'all';
  view().innerHTML = `<div class="topbar"><div class="sbox">${icon('search')}<input id="q" type="search" placeholder="Songs, artists, albums, playlists" value="${esc(q)}" autocomplete="off" spellcheck="false" aria-label="Search">
      <button class="iconbtn clear ${q ? '' : 'hidden'}" data-clear aria-label="Clear">${icon('close')}</button><div class="sugg hidden" id="sugg"></div></div></div>
    <div class="chips srow" style="margin:4px 0 6px"><button class="chip on" data-src-menu>${icon('explore')}${{ all: 'All sources', yt: 'YouTube Music', js: 'JioSaavn' }[src] || 'All sources'}${icon('expand_more')}</button>
      ${[['all', 'All'], ['songs', 'Songs'], ['videos', 'Videos'], ['albums', 'Albums'], ['artists', 'Artists'], ['playlists', 'Playlists']].map(([k, l]) => `<button class="chip ${type === k ? 'on' : ''}" data-type="${k}">${l}</button>`).join('')}</div>
    <div id="results"></div>`;
  view().querySelector('[data-src-menu]').addEventListener('click', (e) => menu(e.currentTarget, [['all', 'All sources'], ['yt', 'YouTube Music'], ['js', 'JioSaavn']].map(([k, l]) => ({ icon: src === k ? 'check' : 'search', label: l, run: () => { S.setSetting('searchSource', k); search(q); } }))));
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
    // SearchTop: exact artist matches first, then a small personal lift; Top result is never a video.
    const now = Date.now(); const w = L.artistWeights(S.statsList(), S.likedList(), now); const likedIds = new Set(S.likedList().map((x) => x.id));
    const songsA = L.rerankSearch(q, (first[0].songs || []), w, likedIds); const songsB = L.rerankSearch(q, (first[1].songs || []), w, likedIds);
    const yTop = y.top && y.top.kind !== 'video' ? y.top : null;
    const top = yTop && S.settings.priority !== 'js' && !songsA.length ? yTop : (songsA[0] || songsB[0] || yTop);
    let html = '';
    if (want('songs') && (top || songsA.length)) {
      const topId = top ? reg(isTrack(top) ? [top, ...songsA.filter((x) => x.id !== top.id)] : [top]) : null;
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
      <div class="muted">${esc(p.subtitle || '')}${tracks.length && !isArtist ? ` · ${songs(tracks.length)}${total ? ' · ' + Math.round(total / 60) + ' min' : ''}` : ''}</div>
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
  if (p.art) artColors(p.art).then((c) => { if (alive(t) && !player.current) applyTheme(c); });
  const v = view();
  v.querySelector('[data-follow]')?.addEventListener('click', (e) => {
    const on = S.toggleFollow(meta); toast(on ? `Following ${p.title}` : `Unfollowed ${p.title}`);
    e.currentTarget.className = `btn ${on ? 'tonal' : 'ghost'}`; e.currentTarget.innerHTML = `${icon(on ? 'person_check' : 'person_add')}${on ? 'Following' : 'Follow'}`;
  });
  v.querySelector('[data-save]')?.addEventListener('click', (e) => {
    const on = S.toggleSaved(meta); toast(on ? 'Saved to your library' : 'Removed from your library');
    e.currentTarget.classList.toggle('on', on); e.currentTarget.innerHTML = icon(on ? 'library_add_check' : 'library_add');
  });
}

export function liked() {
  nextToken();
  const list = S.likedList(); const id = reg(list);
  view().innerHTML = topbar('Liked songs') + `<div class="hero"><div class="hero-bg" style="background:linear-gradient(135deg,var(--accent),transparent)"></div>
    <img src="${img(list[0]?.art)}" alt=""><div><div class="kind">Playlist</div><h1>Liked songs</h1><div class="muted">${songs(list.length)}</div>
    <div class="acts">${list.length ? `<button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button>` : ''}</div></div></div>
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
      : emptyState('history', S.settings.pauseHistory ? 'History is paused' : 'Nothing played yet', S.settings.pauseHistory ? 'Turn it back on in Settings.' : 'Songs you play show up here.'));
}

export function localPlaylist(pid) {
  nextToken();
  const p = S.getPlaylist(pid);
  if (!p) { view().innerHTML = topbar('Playlist') + emptyState('queue_music', 'Playlist not found', 'It may have been deleted.'); return; }
  const id = reg(p.tracks);
  view().innerHTML = topbar('') + `<div class="hero"><div class="hero-bg" style="background-image:url('${img(p.tracks[0]?.art)}')"></div>
    <img src="${img(p.tracks[0]?.art)}" alt=""><div style="min-width:0"><div class="kind">Your playlist</div><h1>${esc(p.name)}</h1>
    <div class="muted">${songs(p.tracks.length)} · ${Math.round(p.tracks.reduce((a, t) => a + (t.duration || 0), 0) / 60)} min</div>
    <div class="acts">${p.tracks.length ? `<button class="btn primary" data-playall="${id}">${icon('play_arrow', true)}Play</button><button class="btn tonal" data-shuffleall="${id}">${icon('shuffle')}Shuffle</button>` : ''}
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

// ---- Settings (Lite: one small page) ------------------------------------------------------------------------------------------------------------
const sw = (key, label, sub, ic) => `<label class="set">${icon(ic)}<div class="lbl"><b>${label}</b><span>${sub}</span></div><span class="switch"><input type="checkbox" data-set="${key}" ${S.settings[key] ? 'checked' : ''}><i></i></span></label>`;
const sel = (key, label, sub, ic, opts) => `<div class="set">${icon(ic)}<div class="lbl"><b>${label}</b><span>${sub}</span></div><select class="field" data-set="${key}">${opts.map(([v, l]) => `<option value="${v}" ${String(S.settings[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;

export function settingsView() {
  nextToken();
  const b = S.blockedData();
  const unblockRow = (kind, id, m) => `<div class="set">${kind === 'song' ? `<img src="${img(m?.art)}" alt="" style="width:40px;height:40px;border-radius:var(--r8);object-fit:cover">` : icon('person')}<div class="lbl"><b>${esc(m?.title || id)}</b><span>${kind === 'song' ? esc(m?.artist || '') : "Artist · won't be recommended"}</span></div><button class="btn ghost sm" data-unblock="${kind}:${esc(id)}">Remove</button></div>`;
  view().innerHTML = topbar('Settings') + `
    <div class="set-group"><h3>Playback</h3>
      ${sel('quality', 'JioSaavn quality', 'Data saver uses the 96 kbps stream', 'speed', [['high', 'High (320 kbps when available)'], ['low', 'Data saver (96 kbps)']])}
      ${sw('infinite', 'Infinite play', 'When the queue ends, keep going with related songs', 'all_inclusive')}
      ${sw('ytViaSaavn', 'Play YouTube songs from JioSaavn when possible', 'Same song from JioSaavn: background play, no ads', 'graphic_eq')}
      ${sel('speed', 'Playback speed', 'Both sources', 'speed', [[0.75, '0.75×'], [1, 'Normal'], [1.1, '1.1×'], [1.25, '1.25×'], [1.5, '1.5×'], [2, '2×']])}
      <div class="set">${icon('bedtime')}<div class="lbl"><b>Sleep timer</b><span>Player ke Tools chip se set hota hai</span></div></div>
    </div>
    <div class="set-group"><h3>Appearance</h3>
      ${sel('theme', 'Theme', 'Dark, light or follow your system', 'dark_mode', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']])}
      ${sw('pureBlack', 'Pure black', 'True black surfaces in dark theme (OLED)', 'dark_mode')}
      ${sw('artColors', 'Colours from artwork', 'The whole app takes its colours from what is playing', 'palette')}
      ${sw('reduceMotion', 'Reduce motion', 'Instant transitions, no drifting artwork', 'auto_awesome')}
    </div>
    <div class="set-group"><h3>Sources</h3>
      ${sel('homeSource', 'Home feed', 'Which catalogue fills Home first', 'home', [['yt', 'YouTube Music'], ['js', 'JioSaavn']])}
      ${sel('priority', 'Search priority', 'Whose songs come first in search results', 'search', [['yt', 'YouTube Music first'], ['js', 'JioSaavn first']])}
      ${sel('searchSource', 'Search source', 'Default source filter on Search', 'search', [['all', 'All'], ['yt', 'YouTube Music'], ['js', 'JioSaavn']])}
      ${sel('region', 'Region', 'Charts and recommendations from YouTube Music', 'explore', [['IN', 'India'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['AE', 'UAE'], ['PK', 'Pakistan'], ['BD', 'Bangladesh'], ['NP', 'Nepal'], ['LK', 'Sri Lanka'], ['SG', 'Singapore'], ['DE', 'Germany'], ['FR', 'France'], ['JP', 'Japan'], ['KR', 'South Korea'], ['BR', 'Brazil']])}
      ${sel('languages', 'JioSaavn languages', 'Home and charts from JioSaavn', 'music_note', [['hindi,english', 'Hindi + English'], ['hindi', 'Hindi'], ['english', 'English'], ['punjabi,hindi', 'Punjabi + Hindi'], ['tamil', 'Tamil'], ['telugu', 'Telugu'], ['marathi', 'Marathi'], ['gujarati', 'Gujarati'], ['bengali', 'Bengali'], ['kannada', 'Kannada'], ['malayalam', 'Malayalam'], ['bhojpuri', 'Bhojpuri'], ['haryanvi', 'Haryanvi'], ['rajasthani', 'Rajasthani'], ['odia', 'Odia'], ['assamese', 'Assamese']])}
    </div>
    <div class="set-group"><h3>Your data</h3>
      ${sw('pauseHistory', 'Pause history', 'Plays and searches are not saved while this is on', 'history')}
      <button class="set" data-clear-history style="width:100%;text-align:left">${icon('delete')}<div class="lbl"><b>Clear listening history</b><span>History, On repeat and your top artists</span></div></button>
      <button class="set" data-clear-searches style="width:100%;text-align:left">${icon('search')}<div class="lbl"><b>Clear search history</b><span>Recent searches</span></div></button>
      <button class="set" data-export style="width:100%;text-align:left">${icon('download')}<div class="lbl"><b>Export backup</b><span>Likes, playlists, follows, history and settings as a file</span></div></button>
      <button class="set" data-import style="width:100%;text-align:left">${icon('upload')}<div class="lbl"><b>Import backup</b><span>Restore from an UpZe Web backup file</span></div></button>
      <button class="set" data-reset style="width:100%;text-align:left">${icon('refresh')}<div class="lbl"><b>Reset UpZe Web</b><span>Deletes everything stored in this browser</span></div></button>
      <div class="set">${icon('info')}<div class="lbl"><b>Where your data is</b><span>Only in this browser (localStorage). Kuch bhi server pe nahi jata.</span></div></div>
    </div>
    <div class="set-group"><h3>Not interested</h3>
      ${b.songs.length || b.artists.length ? [...b.artists.map((a) => unblockRow('artist', a, b.songMeta['ar:' + a])), ...b.songs.map((x) => unblockRow('song', x, b.songMeta[x]))].join('')
        : `<div class="set">${icon('info')}<div class="lbl"><b>Nothing hidden</b><span>Use ⋮ › Not interested on a song. They stay out of Home, radio and Infinite play.</span></div></div>`}
    </div>
    <div class="set-group"><h3>About</h3>
      <div class="set"><img src="icons/icon-64.png" alt="" style="width:40px;height:40px;border-radius:var(--r12)"><div class="lbl"><b>UpZe Web Lite</b><span>Halki version — YouTube Music + JioSaavn, background playback, synced lyrics (LRCLIB).</span></div></div>
      <div class="set">${icon('keyboard')}<div class="lbl"><b>Keyboard shortcuts</b><span>
        <span class="kbd">Space</span> play/pause · <span class="kbd">←</span><span class="kbd">→</span> seek 10 s · <span class="kbd">Shift</span>+<span class="kbd">←</span><span class="kbd">→</span> previous/next ·
        <span class="kbd">↑</span><span class="kbd">↓</span> volume · <span class="kbd">L</span> like · <span class="kbd">S</span> shuffle · <span class="kbd">R</span> repeat · <span class="kbd">M</span> mute · <span class="kbd">F</span> full player · <span class="kbd">/</span> search</span></div></div>
    </div>`;
  const v = view();
  v.querySelectorAll('[data-set]').forEach((el) => {
    const key = el.dataset.set;
    el.addEventListener('change', () => {
      const val = el.type === 'checkbox' ? el.checked : el.value;
      if (key === 'speed') { player.setSpeed(Number(val)); return; }
      S.setSetting(key, val);
      if (['theme', 'pureBlack', 'artColors', 'reduceMotion'].includes(key)) artColors(player.current?.art).then(applyTheme);
      if (['region', 'languages', 'homeSource'].includes(key)) toast('Home and Explore will use this from now');
    });
  });
  v.querySelectorAll('[data-unblock]').forEach((btn) => btn.addEventListener('click', () => { const [k, ...id] = btn.dataset.unblock.split(':'); S.unblock(k, id.join(':')); settingsView(); }));
  v.querySelector('[data-reset]')?.addEventListener('click', async () => {
    if (await confirmDialog('Reset UpZe Web?', 'Likes, playlists, follows, history and settings in this browser will be deleted. Export a backup first if you want to keep them.', 'Reset')) S.resetAll();
  });
}
