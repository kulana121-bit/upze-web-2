// UpZe Web: shell, router, mini player / Orb dock, click delegation and keyboard shortcuts.
import * as S from './store.js?v=20';
import { icon } from './icons.js?v=20';
import { player } from './player.js?v=20';
import * as V from './views.js?v=20';
import * as H from './home.js?v=20';
import * as NP from './nowplaying.js?v=20';
import {
  $, esc, img, fmt, listOf, openItem, trackMenu, toast, prompt, confirmDialog, pickPlaylist, go, closeMenus,
  applyTheme, artColors, resetRegistry, startRadio, downloadAllFlow, PLACEHOLDER,
} from './ui.js?v=20';
import { localFilesToTracks } from './extras.js?v=20';
import * as api from './api.js?v=20';
import * as DL from './downloads.js?v=20';

const TABS = [
  ['home', 'Home', '#/home'], ['explore', 'Explore', '#/explore'], ['search', 'Search', '#/search'],
  ['library_music', 'Library', '#/library'], ['settings', 'Settings', '#/settings'],
];

// Any artwork that fails to load (dead URL on an old saved song) becomes the
// music-note tile instead of a blank/broken box.
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t?.tagName === 'IMG' && !t.src.startsWith('data:image/svg')) t.src = PLACEHOLDER;
}, true);

function shell() {
  $('#app').innerHTML = `
  <aside id="side">
    <a class="brand" href="#/home"><img src="icons/icon-192.png" alt=""><span>Up<b>Ze</b></span></a>
    ${TABS.map(([ic, label, href]) => `<a class="nav" href="${href}" data-tab="${href}">${icon(ic)}<span>${label}</span></a>`).join('')}
    <div class="side-sec">Your music</div>
    <a class="side-pl" href="#/liked"><span class="iconbtn" style="width:36px;height:36px;background:var(--accent-c);border-radius:var(--r8)">${icon('favorite', true, 'sm')}</span><span>Liked songs</span></a>
    <a class="side-pl" href="#/downloads"><span class="iconbtn" style="width:36px;height:36px;background:var(--s2);border-radius:var(--r8)">${icon('download', false, 'sm')}</span><span>Downloads</span></a>
    <a class="side-pl" href="#/stats"><span class="iconbtn" style="width:36px;height:36px;background:var(--s2);border-radius:var(--r8)">${icon('leaderboard', false, 'sm')}</span><span>Your stats</span></a>
    <a class="side-pl" href="#/saved"><span class="iconbtn" style="width:36px;height:36px;background:var(--s2);border-radius:var(--r8)">${icon('bookmark', false, 'sm')}</span><span>Albums & artists</span></a>
    <a class="side-pl" href="#/history"><span class="iconbtn" style="width:36px;height:36px;background:var(--s2);border-radius:var(--r8)">${icon('history', false, 'sm')}</span><span>History</span></a>
    <div id="side-pls"></div>
    <button class="side-pl" data-new-pl style="margin-top:4px"><span class="iconbtn" style="width:36px;height:36px;border:1px dashed var(--text3);border-radius:var(--r8)">${icon('add', false, 'sm')}</span><span>New playlist</span></button>
  </aside>
  <main id="main"><div id="view"></div></main>
  <footer id="bar" class="empty-bar">
    <div class="np-l" data-open-np><img id="b-img" alt=""><div style="min-width:0"><div class="tt ell" id="b-title"></div><div class="ta ell" id="b-artist"></div></div>
      <button class="iconbtn" data-like-cur aria-label="Like" id="b-like">${icon('favorite')}</button></div>
    <div class="np-c"><div class="np-btns">
        <button class="iconbtn tog" data-shuffle aria-label="Shuffle" id="b-shuf">${icon('shuffle')}</button>
        <button class="iconbtn" data-prev aria-label="Previous">${icon('skip_previous', true)}</button>
        <button class="pp" data-toggle aria-label="Play/pause" id="b-pp">${icon('play_arrow', true)}</button>
        <button class="iconbtn" data-next aria-label="Next">${icon('skip_next', true)}</button>
        <button class="iconbtn tog" data-repeat aria-label="Repeat" id="b-rep">${icon('repeat')}</button></div>
      <div class="np-seek"><span id="b-pos">0:00</span><div class="seek" id="b-seek"><div class="buf"></div><div class="fill"></div><div class="knob"></div></div><span id="b-dur">0:00</span></div></div>
    <div class="np-r">
      <button class="iconbtn" data-open-pane="lyrics" aria-label="Lyrics">${icon('lyrics')}</button>
      <button class="iconbtn" data-open-pane="queue" aria-label="Queue">${icon('queue_music')}</button>
      <button class="iconbtn" data-mute aria-label="Mute" id="b-vol-ic">${icon('volume_up')}</button>
      <input type="range" class="slim vol" min="0" max="1" step="0.01" id="b-vol" aria-label="Volume">
    </div>
  </footer>
  <nav id="dock">
    <div class="pill">${TABS.map(([ic, label, href]) => `<a href="${href}" data-tab="${href}" aria-label="${label}">${icon(ic)}</a>`).join('')}</div>
    <div class="orb hidden" id="orb" role="button" aria-label="Now playing" tabindex="0">
      <svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" stroke="var(--s3)"/><circle id="orb-ring" cx="32" cy="32" r="30" stroke="var(--accent)" stroke-linecap="round" stroke-dasharray="188.5" stroke-dashoffset="188.5"/></svg>
      <img id="orb-img" alt=""><button class="opp" data-toggle aria-label="Play/pause" id="orb-pp">${icon('play_arrow', true)}</button></div>
  </nav>`;
}

function sidePlaylists() {
  $('#side-pls').innerHTML = S.playlistList().slice(0, 12).map((p) => `<a class="side-pl" href="#/playlist/${p.id}"><img class="art" src="${img(p.tracks[0]?.art)}" alt=""><span class="ell">${esc(p.name)}</span></a>`).join('');
}

let lastTab = '#/home';
// ---- router --------------------------------------------------------------------------------------------------------
function route() {
  closeMenus(); resetRegistry();
  const h = location.hash || '#/home';
  const [path, qs] = h.slice(1).split('?');
  const q = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  const p0 = parts[0] || 'home';
  if (['home', 'explore', 'search', 'library', 'settings'].includes(p0)) lastTab = '#/' + p0;
  else if (['liked', 'history', 'downloads', 'stats', 'playlist', 'saved', 'local'].includes(p0)) lastTab = '#/library';
  const tab = lastTab;
  document.querySelectorAll('[data-tab]').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  const v = $('#view'); v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter');
  $('#main').scrollTop = 0;
  switch (parts[0] || 'home') {
    case 'home': return H.home();
    case 'explore': return H.explore();
    case 'search': return V.search(q.get('q') || '');
    case 'library': return H.library();
    case 'saved': return H.savedView();
    case 'local': return H.localView();
    case 'shelf': return H.shelfView();
    case 'settings': return V.settingsView(parts[1] || '');
    case 'liked': return V.liked();
    case 'history': return V.history();
    case 'downloads': return V.downloadsView();
    case 'stats': return H.statsView();
    case 'playlist': return V.localPlaylist(parts[1]);
    case 'page': return V.page(decodeURIComponent(parts.slice(1).join('/')), q.get('title') || '');
    default: return H.home();
  }
}

// ---- player chrome -----------------------------------------------------------------------------------------------------
function paintTrack() {
  const t = player.current;
  $('#bar').classList.toggle('empty-bar', !t);
  $('#orb').classList.toggle('hidden', !t);
  if (!t) return;
  $('#b-img').src = t.art || ''; $('#orb-img').src = t.art || '';
  $('#b-title').textContent = t.title; $('#b-artist').textContent = t.artist;
  document.title = `${t.title} · ${t.artist} — UpZe`;
  paintLike();
  document.querySelectorAll('.trk').forEach((r) => {
    const it = listOf(r.dataset.list)[+r.dataset.i];
    r.classList.toggle('now', !!it && it.id === t.id);
  });
  artColors(t.art).then(applyTheme);
  H.paintDeck();
}
function paintLike() { const t = player.current; const on = !!t && S.isLiked(t.id); const b = $('#b-like'); b.classList.toggle('on', on); b.innerHTML = icon('favorite', on); }
function paintState() {
  const ic = player.buffering ? `<svg class="ic spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="40 60"/></svg>` : icon(player.playing ? 'pause' : 'play_arrow', true);
  $('#b-pp').innerHTML = ic; $('#b-pp').classList.toggle('playing', player.playing);
  $('#orb-pp').innerHTML = icon(player.playing ? 'pause' : 'play_arrow', true);
  $('#b-shuf').classList.toggle('on', player.shuffle);
  $('#b-rep').classList.toggle('on', player.repeat !== 'off'); $('#b-rep').innerHTML = icon(player.repeat === 'one' ? 'repeat_one' : 'repeat');
  document.body.classList.toggle('playing-now', player.playing);
  document.body.classList.toggle('paused', !player.playing);
  const vol = $('#b-vol'); vol.value = S.settings.volume; vol.style.setProperty('--v', S.settings.volume * 100 + '%');
  $('#b-vol-ic').innerHTML = icon(S.settings.volume === 0 ? 'volume_off' : 'volume_up');
  if (stateKey !== (stateKey = `${player.playing}|${player.current?.id}`)) H.paintDeck();
}
let stateKey = '';
function paintTime(pos) {
  const d = player.duration;
  const s = $('#b-seek');
  if (!s.classList.contains('drag')) s.style.setProperty('--p', d ? (pos / d) * 100 + '%' : '0%');
  s.style.setProperty('--b', d ? (player.buffered / d) * 100 + '%' : '0%');
  $('#b-pos').textContent = fmt(pos); $('#b-dur').textContent = fmt(d);
  $('#orb-ring').setAttribute('stroke-dashoffset', String(188.5 * (1 - (d ? pos / d : 0))));
}

// ---- one click handler for the whole app --------------------------------------------------------------------------------
async function onClick(e) {
  const el = e.target;
  const t = (sel) => el.closest(sel);
  let x;
  if ((x = t('[data-more]')) && !t('#np')) { e.preventDefault(); const [l, i] = x.dataset.more.split(':'); const tr = listOf(l)[+i]; return tr && trackMenu(x, tr, { list: listOf(l), index: +i, extra: playlistExtra(l, +i) }); }
  if ((x = t('[data-play]'))) {
    e.stopPropagation(); const [l, i] = x.dataset.play.split(':'); const list = listOf(l); const it = list[+i];
    if (it?.kind === 'local') return playLocal(it);
    if (it && (it.kind === 'song' || it.kind === 'video')) return openItem(it, list);
    if (it) { try { const { page } = await import('./api.js?v=20'); const p = await page(it.id); player.playList(p.tracks || [], 0, { context: { title: p.title } }); } catch (err) { toast(err.message); } }
    return;
  }
  if ((x = t('[data-see-all]'))) return H.openShelf(x.dataset.title, listOf(x.dataset.seeAll), x.dataset.sub || '');
  if ((x = t('[data-mix]'))) { const [l, i] = x.dataset.mix.split(':'); const m = listOf(l)[+i]; return m && H.playMix(m); }
  if (t('[data-local-pick]')) return V.pickLocalFiles();
  if ((x = t('a.trk[href]'))) return;
  if ((x = t('.trk[data-list], .jcard[data-list], .pin[data-list]')) && !t('#np') && !t('.dialog')) {
    const list = listOf(x.dataset.list); const it = list[+x.dataset.i];
    if (it && player.current?.id === it.id && x.classList.contains('pin')) return player.toggle(); return player.playList(list, +x.dataset.i, { context: { title: ctxTitle() } }); }
  if ((x = t('[data-item]'))) {
    const [l, i] = x.dataset.item.split(':'); const list = listOf(l); const it = list[+i];
    if (it?.kind === 'local') return go(it.id === '#liked' ? '#/liked' : '#/playlist/' + it.id.slice(4));
    return openItem(it, list);
  }
  if ((x = t('[data-playall]'))) return player.playList(listOf(x.dataset.playall), 0, { context: { title: ctxTitle() } });
  if ((x = t('[data-shuffleall]'))) return player.playList(listOf(x.dataset.shuffleall), 0, { shuffle: true, context: { title: ctxTitle() } });
  if ((x = t('[data-dlall]'))) return downloadAllFlow(listOf(x.dataset.dlall));
  if ((x = t('[data-queue-all]'))) { player.addToQueue(listOf(x.dataset.queueAll)); return toast('Added to queue'); }
  if ((x = t('[data-pl-add]'))) return pickPlaylist(listOf(x.dataset.plAdd));
  if (t('[data-back]')) return history.length > 1 ? history.back() : go('#/home');
  if (t('[data-retry]')) return route();
  if ((x = t('[data-src]'))) { S.setSetting('searchSource', x.dataset.src); return route(); }
  if (t('[data-clear]')) { const i = $('#q'); i.value = ''; i.focus(); return go('#/search'); }
  if (t('[data-clear-searches]')) { S.clearSearches(); toast('Search history cleared'); return route(); }
  if (t('[data-clear-history]')) { if (await confirmDialog('Clear listening history?', 'History, On repeat and your top artists start over.', 'Clear')) { S.clearHistory(); toast('History cleared'); route(); } return; }
  if (t('[data-new-pl]')) { const name = await prompt('New playlist', '', 'Create'); if (name) { const p = S.createPlaylist(name); go('#/playlist/' + p.id); } return; }
  if ((x = t('[data-rename-pl]'))) { const p = S.getPlaylist(x.dataset.renamePl); const name = await prompt('Rename playlist', p.name); if (name) { p.name = name; S.savePlaylist(p); route(); } return; }
  if ((x = t('[data-delete-pl]'))) { const p = S.getPlaylist(x.dataset.deletePl); if (await confirmDialog(`Delete "${p.name}"?`, 'The songs stay on YouTube Music / JioSaavn; only this playlist goes.')) { S.deletePlaylist(p.id); go('#/library'); } return; }
  if (t('[data-export]')) return exportBackup();
  if (t('[data-import]')) return importBackup();
  if (t('[data-spot-play]')) { const h = S.historyList()[0]; if (player.current) player.toggle(); else if (h) player.playTrack(h); return; }
  if (t('[data-spot-radio]')) { const tr = player.current || S.historyList()[0]; return tr && startRadio(tr); }
  if (t('[data-shuffle-liked]')) { const l = S.likedList(); return l.length ? player.playList(l, 0, { shuffle: true, context: { title: 'Liked songs' } }) : toast('Like a few songs first'); }
  // player chrome (bar + orb)
  if (t('#bar [data-toggle], #orb [data-toggle]')) { e.stopPropagation(); return player.toggle(); }
  if (t('#bar [data-prev]')) return player.prev();
  if (t('#bar [data-next]')) return player.next();
  if (t('#bar [data-shuffle]')) return player.toggleShuffle();
  if (t('#bar [data-repeat]')) return player.cycleRepeat();
  if (t('[data-like-cur]')) { e.stopPropagation(); const c = player.current; if (c) toast(S.toggleLike(c) ? 'Added to Liked songs' : 'Removed from Liked songs'); return paintLike(); }
  if (t('[data-mute]')) { const v = S.settings.volume; player.setVolume(v > 0 ? 0 : (S.settings._lastVol || 0.8)); if (v > 0) S.setSetting('_lastVol', v); return; }
  if ((x = t('[data-open-pane]'))) return NP.open(x.dataset.openPane);
  if (t('[data-open-np]') || t('#orb')) return NP.open();
}

const ctxTitle = () => document.querySelector('#view h1')?.textContent || '';

function playlistExtra(listId, i) {
  const m = location.hash.match(/^#\/playlist\/(\w+)/);
  if (m) {
    const p = S.getPlaylist(m[1]);
    if (p) return [{ icon: 'delete', label: 'Remove from this playlist', run: () => { p.tracks.splice(i, 1); S.savePlaylist(p); route(); } }];
  }
  if (location.hash.startsWith('#/downloads')) {
    const tr = listOf(listId)[i];
    return [{ icon: 'delete', label: 'Delete download', run: async () => { await DL.deleteDownload(tr.id); toast('Download deleted'); route(); } }];
  }
  if (location.hash.startsWith('#/liked')) return [];
  return [];
}

function playLocal(it) {
  const list = it.id === '#liked' ? S.likedList() : (S.getPlaylist(it.id.slice(4))?.tracks || []);
  if (!list.length) return toast('This playlist is empty');
  player.playList(list, 0, { context: { title: it.title } });
}

function exportBackup() {
  const blob = new Blob([S.exportAll()], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `upze-web-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Backup saved');
}
function importBackup() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try { S.importAll(await f.text()); toast('Backup restored'); artColors(player.current?.art).then(applyTheme); route(); } catch (e) { toast(e.message); }
  };
  inp.click();
}

// ---- keyboard ----------------------------------------------------------------------------------------------------------
function onKey(e) {
  if (e.target.closest('input, select, textarea, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) {
    if (e.key === 'Escape') e.target.blur?.();
    return;
  }
  const k = e.key;
  if (k === ' ' || k === 'k') { e.preventDefault(); player.toggle(); }
  else if (k === 'ArrowRight' && e.shiftKey) player.next();
  else if (k === 'ArrowLeft' && e.shiftKey) player.prev();
  else if (k === 'ArrowRight') player.seek(player.position + 10);
  else if (k === 'ArrowLeft') player.seek(player.position - 10);
  else if (k === 'ArrowUp') { e.preventDefault(); player.setVolume(S.settings.volume + 0.05); }
  else if (k === 'ArrowDown') { e.preventDefault(); player.setVolume(S.settings.volume - 0.05); }
  else if (k === 'l' || k === 'L') { const c = player.current; if (c) { toast(S.toggleLike(c) ? 'Added to Liked songs' : 'Removed from Liked songs'); paintLike(); } }
  else if (k === 's' || k === 'S') { player.toggleShuffle(); toast(player.shuffle ? 'Shuffle on' : 'Shuffle off'); }
  else if (k === 'r' || k === 'R') { player.cycleRepeat(); toast({ off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' }[player.repeat]); }
  else if (k === 'm' || k === 'M') $('[data-mute]').click();
  else if (k === 'f' || k === 'F') NP.isOpen() ? NP.close() : NP.open();
  else if (k === '/') { e.preventDefault(); go('#/search'); setTimeout(() => $('#q')?.focus(), 50); }
  else if (k === 'Escape') { closeMenus(); NP.close(); }
}

// ---- start -------------------------------------------------------------------------------------------------------------
function start() {
  shell();
  NP.mountNowPlaying();
  NP.bindSeek($('#b-seek'));
  sidePlaylists();
  applyTheme(null);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => artColors(player.current?.art).then(applyTheme));
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-item], .trk[data-list], .jcard[data-list]')) { e.preventDefault(); e.target.click(); return; }
    onKey(e);
  });
  $('#b-vol').addEventListener('input', (e) => player.setVolume(Number(e.target.value)));
  // Orb: swipe left / right skips, swipe up opens the player (CapsuleDock OrbNowPlaying).
  const orb = $('#orb'); let ox = null; let oy = null; let swiped = false;
  orb.addEventListener('touchstart', (e) => { ox = e.touches[0].clientX; oy = e.touches[0].clientY; swiped = false; }, { passive: true });
  orb.addEventListener('touchmove', (e) => { if (ox == null) return; const dx = e.touches[0].clientX - ox; orb.style.transform = `translateX(${dx * 0.35}px)`; }, { passive: true });
  orb.addEventListener('touchend', (e) => {
    orb.style.transform = ''; if (ox == null) return;
    const dx = e.changedTouches[0].clientX - ox; const dy = e.changedTouches[0].clientY - oy; ox = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { swiped = true; dx < 0 ? player.next() : player.prev(); }
    else if (dy < -50) { swiped = true; NP.open(); }
  });
  orb.addEventListener('click', (e) => { if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; } }, true);
  player.addEventListener('track', paintTrack);
  player.addEventListener('state', paintState);
  player.addEventListener('time', (e) => paintTime(e.detail));
  player.addEventListener('error', (e) => toast(e.detail));
  player.addEventListener('toast', (e) => toast(e.detail));
  S.onChange((what) => {
    if (what === 'playlists' || what === 'all') sidePlaylists();
    if (what === 'liked') paintLike();
  });
  window.addEventListener('hashchange', route);
  // Drag & drop local audio files anywhere.
  document.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('drop-hint'); } });
  document.addEventListener('dragleave', () => document.body.classList.remove('drop-hint'));
  document.addEventListener('drop', async (e) => {
    document.body.classList.remove('drop-hint');
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(f.name));
    if (!files.length) return;
    e.preventDefault();
    const tracks = await localFilesToTracks(files);
    if (!tracks.length) return toast('No audio files found');
    S.addLocal(tracks); toast(`${tracks.length} local file${tracks.length > 1 ? 's' : ''} added`);
    player.playList(tracks, 0, { context: { title: 'Local files' } });
  });
  paintTrack(); paintState(); paintTime(player._resumeAt || 0);
  route();
  // Installable app (PWA): service workers run on localhost and on https.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.)/.test(location.hostname))) {
    navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swReloaded || sessionStorage.getItem('upze2-sw-v20')) return;
      swReloaded = true; sessionStorage.setItem('upze2-sw-v20', '1'); location.reload();
    });
  }
}

start();

// Warm Explore in idle time so the first Browse tap is not a cold wait.
setTimeout(() => { (window.requestIdleCallback || ((f) => f()))(() => api.explore().catch(() => {})); }, 3000);
