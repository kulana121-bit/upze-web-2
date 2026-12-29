// Home (simple shelves), Explore (Browse), Library, Albums & artists, saved queues
// and "See all" shelves. Lite: no Focus Bento deck, Daylist, mixes or Customize Home.
import * as api from './api.js?v=24';
import * as S from './store.js?v=24';
import * as L from './logic.js?v=24';
import { icon } from './icons.js?v=24';
import { player } from './player.js?v=24';
import {
  $, esc, img, imgBig, reg, cardRow, quickPicks, shelf, skeleton, emptyState, card, trackRow,
  toast, go, applyTheme, artColors, dialog, menu, prompt,
} from './ui.js?v=24';
import { nextToken, currentToken } from './views.js?v=24';

const view = () => $('#view');
const isTrack = (x) => x && (x.kind === 'song' || x.kind === 'video');
let token = 0;
const fresh = () => (token = nextToken());
const alive = (t) => t === token && t === currentToken();
const errorBlock = (e) => emptyState('cloud_off', "Couldn't load this", e?.message || String(e), '<button class="btn tonal" data-retry>Retry</button>');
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

/** Feed shelves → HTML: dense song shelves become Quick picks–style grids. */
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

// ---- Home: greeting, your rows (recent / on repeat / liked / playlists), then feed shelves ------------------------------
export async function home() {
  const t = fresh();
  if (player.current) artColors(player.current.art).then((c) => alive(t) && applyTheme(c));
  const bl = S.blockedData();
  const hist = L.unblocked(S.historyList(), bl);
  const favs = L.unblocked(L.favourites(S.statsList(), S.likedList(), Date.now()), bl);
  const liked = S.likedList();
  const v = view();
  let personal = '';
  if (hist.length) {
    const recent = dedupe(hist).slice(0, 20);
    personal += shelf('Recently played', cardRow(recent), { sub: 'Pick up where you left off', ...seeAll('Recently played', recent) });
  }
  if (favs.length >= 2) {
    const top = favs.slice(0, 5); const lid = reg(top); const all = reg(favs);
    personal += `<section class="shelf"><div class="shelf-h"><div><h2 class="big">On repeat</h2><div class="sub">Your top songs right now</div></div>
      <div class="act"><button class="iconbtn" data-shuffleall="${all}" aria-label="Shuffle On repeat">${icon('shuffle')}</button><button class="btn primary sm" data-playall="${all}">${icon('play_arrow', true)}Play all</button></div></div>
      <div class="tracks toplist">${top.map((x, i) => trackRow(x, lid, i, { num: true })).join('')}</div></section>`;
  }
  if (liked.length) {
    const items = liked.slice(0, 20);
    personal += shelf('Liked songs', cardRow(items), { sub: `${liked.length} songs`, actions: '<a class="seeall" href="#/liked">See all' + icon('keyboard_arrow_right') + '</a>' });
  }
  const libItems = [
    ...S.playlistList().map((p) => ({ id: '#pl:' + p.id, kind: 'local', title: p.name, subtitle: `${p.tracks.length} songs`, art: p.tracks[0]?.art })),
    ...S.savedList(),
  ].slice(0, 20);
  if (libItems.length) personal += shelf('Your playlists', cardRow(libItems), { sub: 'From your library', actions: '<a class="seeall" href="#/library">See all' + icon('keyboard_arrow_right') + '</a>' });

  v.innerHTML = `<header class="hhead"><div style="min-width:0;flex:1"><h1>${L.greeting()}</h1>${player.current ? `<div class="muted ell">Playing ${esc(player.current.title)}</div>` : ''}</div></header>
    ${personal}
    <div id="h-feed">${navigator.onLine ? skeleton(2) : ''}</div>`;
  if (!navigator.onLine) {
    $('#h-feed').innerHTML = hist.length || liked.length ? '' : emptyState('cloud_off', "You're offline", 'Your liked songs and history are still here.', '<a class="btn tonal" href="#/liked">Liked songs</a>');
    return;
  }
  const src = S.settings.homeSource; const other = src === 'yt' ? 'js' : 'yt';
  try {
    const [a, b] = await Promise.allSettled([api.home(src), api.home(other)]);
    if (!alive(t)) return;
    const main = a.status === 'fulfilled' ? a.value.shelves : [];
    const more = b.status === 'fulfilled' ? b.value.shelves.map((s) => ({ ...s, sub: other === 'js' ? 'From JioSaavn' : 'From YouTube Music' })) : [];
    const shelves = [...main, ...more].map((s) => ({ ...s, items: L.unblocked(s.items, bl) })).filter((s) => s.items.length);
    if (!shelves.length) throw (a.reason || b.reason || new Error('Nothing came back'));
    const moods = ['Romance', 'Party', 'Workout', 'Chill', 'Sad', 'Devotional', 'Punjabi', '90s', 'Lo-fi', 'Focus']
      .map((x) => ({ id: 'yt:mood:' + encodeURIComponent(x), kind: 'mood', title: x }));
    const mid = reg(moods);
    $('#h-feed').innerHTML = `<div class="mchips-row">${moods.map((m, i) => `<button class="moodchip" data-item="${mid}:${i}">${esc(m.title)}</button>`).join('')}</div>`
      + feedShelves(shelves);
  } catch (e) {
    if (alive(t)) $('#h-feed').innerHTML = errorBlock(e);
  }
}

// ---- Explore (Browse): Featured · Charts · New · Moods ------------------------------------------------------------------
const SEGS = ['Featured', 'Charts', 'New', 'Moods'];
const MOOD_HUES = [345, 28, 140, 200, 260, 45, 300, 15, 175, 230];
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
      if (newYt) html += shelf('New releases', cardRow(newYt.items.slice(0, 12)), { sub: 'Fresh this week', actions: `<button class="seeall" data-seg-go="2">See all${icon('keyboard_arrow_right')}</button>` });
      html += shelf('Browse all', genreGrid(moods.slice(0, 6)), { actions: `<button class="seeall" data-seg-go="3">See all${icon('keyboard_arrow_right')}</button>` });
      if (pls) html += shelf(pls.title, cardRow(pls.items), { sub: 'From JioSaavn' });
    } else if (seg === 1) {
      const id = reg(charts);
      if (charts.length) html += shelf('Top songs', `<div class="acts" style="margin-bottom:10px"><button class="btn primary sm" data-playall="${id}">${icon('play_arrow', true)}Play</button></div><div class="tracks">${charts.map((x, i) => trackRow(x, id, i, { num: true })).join('')}</div>`, { sub: `Trending in ${S.settings.region} · YouTube Music` });
      if (trendJs) { const j = reg(trendJs.items); html += shelf(trendJs.title, `<div class="tracks">${trendJs.items.map((x, i) => trendJs.items[i].kind === 'song' ? trackRow(x, j, i, { num: true }) : '').join('')}</div>`, { sub: 'JioSaavn charts' }); }
    } else if (seg === 2) {
      if (newYt) html += feedShelves([{ ...newYt, title: 'New releases', sub: 'YouTube Music' }]);
      if (newJs) html += feedShelves([newJs]);
      html += feedShelves(ytShelves.filter((s) => s !== newYt));
    }
    $('#x-body').innerHTML = html || emptyState('explore', 'Nothing to explore right now', 'Tap Retry to try again.', '<button class="btn tonal" data-retry>Retry</button>');
    $('#x-body').querySelectorAll('[data-seg-go]').forEach((b) => b.addEventListener('click', () => { seg = +b.dataset.segGo; explore(); }));
  } catch (e) { if (alive(t)) $('#x-body').innerHTML = errorBlock(e); }
}

// ---- Library ----------------------------------------------------------------------------------------------------------
const count = (n, noun) => (n === 0 ? 'None yet' : `${n} ${noun}${n === 1 ? '' : 's'}`);
export function library() {
  fresh();
  const liked = S.likedList(); const saved = S.savedList(); const follows = S.followList();
  const sort = S.settings.plSort; const grid = S.settings.libraryGrid;
  let pls = S.playlistList().slice();
  if (sort === 'name') pls.sort((a, b) => a.name.localeCompare(b.name)); else if (sort === 'size') pls.sort((a, b) => b.tracks.length - a.tracks.length);
  const tile = (href, ic, title, sub) => `<a class="ltile" href="${href}"><span class="lti">${icon(ic, true)}</span><div style="min-width:0"><b class="ell">${title}</b><span class="ell">${sub}</span></div></a>`;
  const plRow = (p) => `<a class="plrow" href="#/playlist/${p.id}"><img src="${img(p.tracks[0]?.art)}" alt="" loading="lazy"><div style="min-width:0;flex:1"><b class="ell">${esc(p.name)}</b><span class="ell">${p.tracks.length ? `${p.tracks.length} songs · ${Math.round(p.tracks.reduce((a, x) => a + (x.duration || 0), 0) / 60)} min` : 'Empty'}</span></div><button class="iconbtn" data-plmenu="${p.id}" aria-label="Options for ${esc(p.name)}">${icon('more_vert')}</button></a>`;
  const plCard = (p) => `<a class="plcard" href="#/playlist/${p.id}"><img src="${img(p.tracks[0]?.art)}" alt="" loading="lazy"><div class="plcard-t"><div style="min-width:0;flex:1"><b class="ell">${esc(p.name)}</b><span class="ell">${p.tracks.length ? p.tracks.length + ' songs' : 'Empty'}</span></div><button class="iconbtn" data-plmenu="${p.id}" aria-label="Options">${icon('more_vert')}</button></div></a>`;
  const navRow = (attr, ic, title, sub) => `<button class="navrow" ${attr}>${icon(ic)}<div><b>${title}</b><span>${sub}</span></div>${icon('keyboard_arrow_right')}</button>`;
  const nq = S.queueList().length;
  view().innerHTML = `<header class="hhead"><h1 style="flex:1">Library</h1>
      <button class="iconbtn glassbtn" data-new-pl aria-label="New playlist">${icon('add')}</button></header>
    <div class="ltiles">
      ${tile('#/liked', 'favorite', 'Liked songs', count(liked.length, 'song'))}
      ${tile('#/history', 'history', 'History', count(S.historyList().length, 'song'))}
      ${tile('#/saved', 'bookmark', 'Albums & artists', count(saved.length + follows.length, 'saved item'))}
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
      ${navRow('data-go="#/settings"', 'download', 'Backup & restore', 'Move your library to another browser')}
      ${navRow('data-go="#/settings"', 'block', 'Not interested', 'Songs and artists you hid')}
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
