// "Aura" Now Playing, as in the Android app's latest AuraPlayer.kt: one calm stage tone taken from the artwork (no blur,
// no drifting orbs), the floating cover that breathes while playing, a lyrics capsule, a slim seek bar that swells when
// touched, the morphing play button with Shuffle / Repeat toggles, and the Lyrics · Up next · Related · Tools chips.
// A pane (Up next, Lyrics, Related, Credits) replaces the cover with a mini header + pane card + pane switcher.
import * as api from './api.js?v=20';
import * as S from './store.js?v=20';
import { icon } from './icons.js?v=20';
import { player } from './player.js?v=20';
import { $, esc, img, imgBig, fmt, reg, trackRow, toast, menu, trackMenu, go, artColors, applyTheme, listOf, prompt } from './ui.js?v=20';
import { dragReorder } from './views.js?v=20';
import { Visualizer } from './playerfx.js?v=20';
import { shareLyricsCard } from './extras.js?v=20';

const PANES = [['queue', 'queue_music', 'Up next'], ['lyrics', 'lyrics', 'Lyrics'], ['related', 'explore', 'Related'], ['credits', 'info', 'Credits']];
let pane = null; // null = the cover + deck
let lyr = null; let lyrFor = null; let lastUserScroll = 0; let lastLine = -1;
let relFor = null; let relList = [];
const spinner = '<svg class="ic spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="40 60"/></svg>';

export function mountNowPlaying() {
  const np = $('#np');
  np.innerHTML = `<div class="np-bg"></div>
  <div class="np-top">
    <button class="iconbtn" data-np-close aria-label="Collapse player">${icon('keyboard_arrow_down')}</button>
    <div class="np-mid">
      <div class="sv-switch hidden" id="sv-switch" role="tablist" aria-label="Song or video"><span class="sv-thumb"></span>
        <button data-sv="AUDIO" role="tab">${icon('music_note')}Song</button><button data-sv="VIDEO" role="tab">${icon('videocam')}Video</button></div>
      <div class="from" id="np-fromwrap"><span>Playing from</span><b class="ell" id="np-from">Your queue</b></div>
    </div>
    <button class="iconbtn" data-np-more aria-label="More options">${icon('more_horiz')}</button>
  </div>
  <div class="np-body" id="np-body">
    <div class="np-stage" id="np-stage">
      <div class="np-video-stage hidden" id="np-vstage">
        <div class="np-vscreen" id="np-vscreen"><img id="np-vposter" alt=""><video id="np-video-el" muted playsinline preload="auto"></video>
          <button class="np-vpill" id="np-vpill" aria-label="Video quality">${icon('videocam')}<span>Auto</span></button></div>
      </div>
      <div class="np-cover-box" id="np-art"><div class="np-halo"></div><div class="np-cover" id="np-cover"><img id="np-img" alt="Album art"><i class="vinyl-hole"></i></div><div class="np-heart">${icon('favorite', true)}</div></div>
    </div>
    <div class="np-side">
      <div class="deck" id="np-deck">
        <div class="deck-t"><div class="meta"><h2 id="np-title" class="ell"></h2><div class="by ell" id="np-by"></div></div>
          <button class="likebtn" data-like aria-label="Like" id="np-like">${icon('favorite')}</button></div>
        <button class="lcap hidden" id="np-cap" data-pane="lyrics">${icon('lyrics')}<span class="ell"></span></button>
        <div class="np-err hidden" id="np-err"></div>
        <div class="seek" id="np-seek" role="slider" aria-label="Seek" tabindex="0"><div class="buf"></div><div class="fill"></div><div class="knob"></div></div>
        <div class="times"><span id="np-pos">0:00</span><span id="np-src" class="dim ell"></span><span id="np-rem">-0:00</span></div>
        <div class="deck-c">
          <button class="modechip" data-shuffle aria-label="Shuffle">${icon('shuffle')}<i></i></button>
          <button class="iconbtn big" data-prev aria-label="Previous">${icon('skip_previous', true)}</button>
          <button class="pp" data-toggle aria-label="Play/pause" id="np-pp">${icon('play_arrow', true)}</button>
          <button class="iconbtn big" data-next aria-label="Next">${icon('skip_next', true)}</button>
          <button class="modechip" data-repeat aria-label="Repeat">${icon('repeat')}<i></i></button>
        </div>
        <canvas id="np-viz" class="hidden" aria-hidden="true"></canvas>
        <div class="viz-note hidden" id="np-viz-note">The visualizer works on JioSaavn, downloaded and local songs</div>
        <div class="achips">
          <button class="achip" data-pane="lyrics">${icon('lyrics')}<span>Lyrics</span></button>
          <button class="achip" data-pane="queue">${icon('playlist_play')}<span>Up next</span></button>
          <button class="achip" data-pane="related">${icon('explore')}<span>Related</span></button>
          <button class="achip tools" data-tools id="np-tools">${icon('tune')}<span>Tools</span></button>
        </div>
      </div>
      <div class="np-panel hidden" id="np-panel">
        <div class="mini-h" data-pane-close>
          <img id="np-mini-img" alt=""><div class="meta"><b class="ell" id="np-mini-t"></b><span class="ell" id="np-mini-a"></span></div>
          <button class="iconbtn" data-prev aria-label="Previous">${icon('skip_previous', true)}</button>
          <button class="mpp" data-toggle aria-label="Play/pause" id="np-mini-pp">${icon('play_arrow', true)}</button>
          <button class="iconbtn" data-next aria-label="Next">${icon('skip_next', true)}</button>
          <div class="mini-prog"><i id="np-mini-prog"></i></div>
        </div>
        <div class="pane-card"><div class="pane-body" id="pane-body"></div></div>
        <div class="pswitch"><button class="iconbtn pback" data-pane-close aria-label="Back to artwork">${icon('keyboard_arrow_down')}</button>
          <div class="ptabs">${PANES.map(([id, ic, l]) => `<button data-pane="${id}">${icon(ic)}<span>${l}</span></button>`).join('')}</div></div>
      </div>
    </div>
  </div>`;

  np.addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-pane-close]'); if (!b) return;
    if (b.matches('[data-np-close]')) return close();
    if (b.matches('[data-np-more]')) { const t = player.current; return t && trackMenu(b, t, { list: player.queue, index: player.index }); }
    if (b.matches('[data-like]')) { const t = player.current; if (t) toast(S.toggleLike(t) ? 'Added to Liked songs' : 'Removed from Liked songs'); return paintLike(); }
    if (b.matches('[data-toggle]')) { e.stopPropagation(); return player.toggle(); }
    if (b.matches('[data-prev]')) { e.stopPropagation(); return player.prev(); }
    if (b.matches('[data-next]')) { e.stopPropagation(); return player.next(); }
    if (b.matches('[data-shuffle]')) return player.toggleShuffle();
    if (b.matches('[data-repeat]')) return player.cycleRepeat();
    if (b.dataset.sv) { player.setVideoMode(b.dataset.sv === 'VIDEO'); return paintVideo(); }
    if (b.matches('#np-vpill')) return qualityMenu(b);
    if (b.matches('[data-tools]')) return toolsMenu(b);
    if (b.matches('[data-lyr-share]')) return shareCurrentLine();
    if (b.matches('[data-pane-close]')) return setPane(null);
    if (b.dataset.pane) return setPane(pane === b.dataset.pane && b.closest('.ptabs') ? null : b.dataset.pane);
    if (b.matches('[data-clear-queue]')) return player.clearUpcoming();
    if (b.matches('[data-save-queue]')) return saveQueueAsPlaylist();
    if (b.matches('[data-queues]')) return import('./home.js?v=20').then((h) => h.queuesDialog());
    if (b.matches('[data-artist]')) { close(); go('#/page/' + encodeURIComponent(b.dataset.artist)); }
  });
  $('#np-by').addEventListener('click', (e) => { const a = e.target.closest('[data-artist]'); if (a) { close(); go('#/page/' + encodeURIComponent(a.dataset.artist)); } });

  // Cover: double-click / double-tap likes (heart burst), swipe left / right skips.
  const art = $('#np-art');
  const heart = () => { const h = art.querySelector('.np-heart'); h.classList.remove('pop'); void h.offsetWidth; h.classList.add('pop'); };
  art.addEventListener('dblclick', () => { const t = player.current; if (t) { if (!S.isLiked(t.id)) { S.toggleLike(t); toast('Added to Liked songs'); paintLike(); } heart(); } });
  let sx = null; let lastTap = 0;
  art.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  art.addEventListener('touchmove', (e) => { if (sx == null) return; const dx = e.touches[0].clientX - sx; $('#np-cover').style.transform = `translateX(${dx * 0.6}px) rotateY(${-dx / 20}deg)`; }, { passive: true });
  art.addEventListener('touchend', (e) => {
    const cov = $('#np-cover'); cov.style.transform = '';
    if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 70) { dx < 0 ? player.next() : player.prev(); return; }
    const now = Date.now(); if (now - lastTap < 300) art.dispatchEvent(new Event('dblclick')); lastTap = now;
  });

  // Pane rows.
  $('#pane-body').addEventListener('click', (e) => {
    if (pane === 'lyrics') { const p = e.target.closest('p[data-t]'); if (p) player.seek(+p.dataset.t); return; }
    const more = e.target.closest('[data-more]'); const row = e.target.closest('.trk');
    if (more) {
      e.stopPropagation();
      const [l, i] = more.dataset.more.split(':'); const list = listOf(l); const t = list[+i];
      const extra = pane === 'queue' ? [{ icon: 'delete', label: 'Remove from queue', run: () => { player.remove(+i); toast('Removed from queue', { label: 'Undo', run: () => player.playNext(t) }); } }] : [];
      return trackMenu(more, t, { list: pane === 'queue' ? null : list, index: +i, extra });
    }
    if (!row || !row.dataset.i) return;
    const i = +row.dataset.i;
    if (pane === 'queue') player.jump(i); else if (pane === 'related') player.playList(relList, i);
  });
  $('#pane-body').addEventListener('wheel', () => { lastUserScroll = Date.now(); }, { passive: true });
  $('#pane-body').addEventListener('touchmove', () => { lastUserScroll = Date.now(); }, { passive: true });
  // Swipe down on the top bar closes the player (phones).
  let ty = null;
  np.querySelector('.np-top').addEventListener('touchstart', (e) => { ty = e.touches[0].clientY; }, { passive: true });
  np.querySelector('.np-top').addEventListener('touchend', (e) => { if (ty != null && e.changedTouches[0].clientY - ty > 80) close(); ty = null; });

  player.attachVideo($('#np-video-el'));
  player.addEventListener('video', paintVideo);
  bindSeek($('#np-seek'));
  player.addEventListener('track', () => { if (isOpen()) { paint(); loadLyricsData(); if (pane) renderPane(); } });
  player.addEventListener('state', () => { if (isOpen()) paintState(); });
  player.addEventListener('queue', () => { if (isOpen() && pane === 'queue') renderPane(); });
  player.addEventListener('time', (e) => { if (isOpen()) { paintTime(e.detail); syncLyrics(e.detail); } });
}

function setPane(p) {
  pane = p;
  const np = $('#np');
  np.classList.toggle('pane-open', !!p);
  $('#np-panel').classList.toggle('hidden', !p);
  $('#np-deck').classList.toggle('hidden', !!p);
  document.querySelectorAll('#np [data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === p));
  if (p) { paintMini(); renderPane(); } else { lastLine = -1; }
  paintViz();
}

let viz = null;
function paintViz() {
  const cv = $('#np-viz'); if (!cv) return;
  const on = S.settings.visualizer && !pane;
  const analyser = on ? player.getAnalyser() : null;
  cv.classList.toggle('hidden', !on || !analyser);
  $('#np-viz-note').classList.toggle('hidden', !on || !!analyser);
  if (on && analyser && isOpen()) {
    if (!viz) viz = new Visualizer(cv, { bars: 36 });
    viz.attach(analyser);
    viz.setColor?.(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    viz.start();
  } else viz?.stop();
}
async function shareCurrentLine() {
  const t = player.current; if (!t || !lyr?.lines?.length) return toast('Lyrics are still loading');
  const line = (lastLine >= 0 && lyr.lines[lastLine]?.text) || lyr.lines.find((l) => l.text)?.text || t.title;
  try { const r = await shareLyricsCard({ line, title: t.title, artist: t.artist, art: t.art }); toast(r === 'shared' ? 'Lyrics card shared' : 'Lyrics card saved'); } catch (e) { toast(e.message || 'Share failed'); }
}
export const isOpen = () => $('#np').classList.contains('open');
export function open(p) {
  if (!player.current) return;
  const np = $('#np');
  np.style.visibility = 'visible';
  requestAnimationFrame(() => np.classList.add('open'));
  paint(); loadLyricsData();
  setPane(p || null);
  if (!history.state?.np) history.pushState({ np: 1 }, '');
}
export function close() {
  if (!isOpen()) return;
  viz?.stop(); const np = $('#np'); np.classList.remove('open');
  setTimeout(() => { if (!np.classList.contains('open')) np.style.visibility = ''; }, 420);
  if (history.state?.np) history.back();
}
window.addEventListener('popstate', () => { if (isOpen()) { const np = $('#np'); np.classList.remove('open'); setTimeout(() => { if (!np.classList.contains('open')) np.style.visibility = ''; }, 420); } });

export function bindSeek(el) {
  const at = (x) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * (player.duration || 0); };
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const move = (ev) => el.style.setProperty('--p', (at(ev.clientX) / (player.duration || 1)) * 100 + '%');
    const up = (ev) => { el.classList.remove('drag'); player.seek(at(ev.clientX)); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); move(e);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') player.seek(player.position + 5); if (e.key === 'ArrowLeft') player.seek(player.position - 5); });
}

let paintedFor = null;
function paint() {
  const t = player.current; if (!t) return;
  if (paintedFor !== t.id) {
    paintedFor = t.id;
    $('#np-img').src = imgBig(t.art).replace(/&amp;/g, '&');
    $('#np-title').textContent = t.title;
    $('#np-by').innerHTML = (t.artists?.length ? t.artists : [{ name: t.artist }]).map((a) => (a.id ? `<a href="javascript:void 0" data-artist="${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name))).join(', ');
    $('#np-from').textContent = player.context?.title || (t.album || 'Your queue');
    artColors(t.art).then(applyTheme);
  }
  document.documentElement.dataset.cover = S.settings.coverShape || 'square';
  paintVideo(); paintLike(); paintState(); paintTime(player.position); paintViz(); paintMini();
}
function paintMini() {
  const t = player.current; if (!t || !pane) return;
  $('#np-mini-img').src = img(t.art).replace(/&amp;/g, '&'); $('#np-mini-t').textContent = t.title; $('#np-mini-a').textContent = t.artist;
}
function paintVideo() {
  const t = player.current;
  const isVideoSong = !!(t && (t.src === 'yt' || t.kind === 'video' || t.videoId));
  const on = player.videoMode && isVideoSong;
  const sw = $('#sv-switch'); if (!sw) return;
  sw.classList.toggle('hidden', !isVideoSong);
  $('#np-fromwrap').classList.toggle('hidden', isVideoSong);
  sw.classList.toggle('video', on);
  sw.querySelectorAll('[data-sv]').forEach((b) => b.classList.toggle('on', (b.dataset.sv === 'VIDEO') === on));
  $('#np-vstage').classList.toggle('hidden', !on);
  $('#np-art').classList.toggle('hidden', on);
  if (t && on) $('#np-vposter').src = t.art || '';
  const q = S.settings.videoQuality;
  $('#np-vpill span').textContent = q === 'auto' ? (player.videoHeight ? `Auto · ${player.videoHeight}p` : 'Auto') : `${q}p`;
}
function qualityMenu(anchor) {
  const heights = [...new Set(player.videoRenditions.map((r) => r.height))].sort((a, b) => b - a);
  menu(anchor, [{ icon: S.settings.videoQuality === 'auto' ? 'check' : 'auto_awesome', label: 'Auto', run: () => player.setVideoQuality('auto') },
    ...heights.map((h) => ({ icon: String(S.settings.videoQuality) === String(h) ? 'check' : 'videocam', label: h + 'p', run: () => player.setVideoQuality(String(h)) }))]);
}
function paintLike() {
  const t = player.current; const on = !!(t && S.isLiked(t.id));
  const b = $('#np-like'); b.classList.toggle('on', on); b.innerHTML = icon('favorite', on);
}
function paintState() {
  const ic = player.buffering ? spinner : icon(player.playing ? 'pause' : 'play_arrow', true);
  const pp = $('#np-pp'); pp.classList.toggle('playing', player.playing); pp.innerHTML = ic;
  const mp = $('#np-mini-pp'); if (mp) mp.innerHTML = icon(player.playing ? 'pause' : 'play_arrow', true);
  $('#np').classList.toggle('playing-now', player.playing);
  const sh = $('#np [data-shuffle]'); sh.classList.toggle('on', player.shuffle);
  const rp = $('#np [data-repeat]'); rp.classList.toggle('on', player.repeat !== 'off'); rp.innerHTML = icon(player.repeat === 'one' ? 'repeat_one' : 'repeat') + '<i></i>';
  const err = $('#np-err'); err.classList.toggle('hidden', !player.error); err.textContent = player.error ? "Couldn't play this song" : '';
  $('#np-src').textContent = player.error ? '' : player.via || '';
  paintTools();
  if (S.settings.visualizer && isOpen() && !pane) paintViz();
}
/** Tools chip: "Tools" when nothing is on, else one badge per active tool (sleep minutes, EQ, speed). */
function paintTools() {
  const b = $('#np-tools'); if (!b) return;
  const badges = [];
  if (player.sleep) badges.push(`<span class="tbadge">${icon('bedtime')}</span><b>${player.sleep.end ? 'Song' : Math.ceil((player.sleep.until - Date.now()) / 60000) + 'm'}</b>`);
  if (S.settings.eqOn) badges.push(`<span class="tbadge">${icon('equalizer')}</span>`);
  if (S.settings.speed !== 1) badges.push(`<span class="tbadge">${icon('speed')}</span><b>${S.settings.speed}×</b>`);
  const html = badges.length ? badges.join('') : `${icon('tune')}<span>Tools</span>`;
  if (b.dataset.h !== html) { b.dataset.h = html; b.innerHTML = html; }
  b.classList.toggle('on', !!badges.length);
}
let lastSec = -1;
function paintTime(pos) {
  const d = player.duration;
  const seek = $('#np-seek');
  if (!seek.classList.contains('drag')) seek.style.setProperty('--p', d ? (pos / d) * 100 + '%' : '0%');
  seek.style.setProperty('--b', d ? (player.buffered / d) * 100 + '%' : '0%');
  const mp = $('#np-mini-prog'); if (mp && pane) mp.style.transform = `scaleX(${d ? pos / d : 0})`;
  const sec = Math.floor(pos);
  if (sec !== lastSec) { lastSec = sec; $('#np-pos').textContent = fmt(pos); $('#np-rem').textContent = '-' + fmt(Math.max(0, d - pos)); }
}

// ---- panes ------------------------------------------------------------------------------------------------------------
function renderPane() {
  const body = $('#pane-body'); const t = player.current; if (!t) return;
  if (pane === 'queue') {
    const id = reg(player.queue);
    const upcoming = player.queue.length - player.index - 1;
    body.innerHTML = `<div class="qhead"><span>${player.queue.length} songs · ${upcoming} up next${S.settings.infinite ? ' · Infinite play' : ''}</span>
      <span class="qacts"><button class="iconbtn" data-save-queue aria-label="Save queue as playlist">${icon('playlist_add')}</button><button class="iconbtn" data-queues aria-label="Queues">${icon('layers')}</button>${upcoming > 0 ? `<button class="btn ghost sm" data-clear-queue>Clear</button>` : ''}</span></div>
      <div class="tracks" id="qlist">${player.queue.map((x, i) => trackRow(x, id, i).replace('class="trk', `draggable="true" class="trk${i < player.index ? ' past' : ''}`)).join('')}</div>`;
    dragReorder($('#qlist'), (f, to) => player.move(f, to));
    const cur = body.querySelector('.trk.now'); if (cur) body.scrollTop = Math.max(0, cur.offsetTop - body.clientHeight / 2 + cur.offsetHeight / 2);
  } else if (pane === 'related') {
    if (relFor !== t.id) {
      relFor = t.id; relList = [];
      body.innerHTML = '<div class="empty">Finding songs like this…</div>';
      api.related(t.id).then((r) => { if (relFor !== t.id) return; const bl = S.blockedData(); relList = (r.tracks || []).filter((x) => !bl.songs.includes(x.id)); if (pane === 'related') renderPane(); })
        .catch((e) => { if (pane === 'related') body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
      return;
    }
    const id = reg(relList);
    body.innerHTML = relList.length ? `<div class="qhead"><span>Songs like ${esc(t.title)}</span></div><div class="tracks">${relList.map((x, i) => trackRow(x, id, i)).join('')}</div>` : '<div class="empty">Nothing related found.</div>';
  } else if (pane === 'credits') {
    const src = t.src === 'js' ? 'JioSaavn' : t.src === 'local' ? 'This device' : 'YouTube Music';
    const link = t.src === 'yt' && t.videoId ? `https://music.youtube.com/watch?v=${encodeURIComponent(t.videoId)}` : t.src === 'js' ? `https://www.jiosaavn.com/search/song/${encodeURIComponent(t.title)}` : '';
    const row = (k, v) => (v ? `<div class="crow"><span>${k}</span><b>${v}</b></div>` : '');
    body.innerHTML = `<div class="credits"><img src="${img(t.art)}" alt=""><h3>${esc(t.title)}</h3>
      ${row('Artists', (t.artists?.length ? t.artists : [{ name: t.artist }]).map((a) => (a.id ? `<a href="javascript:void 0" data-artist="${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name))).join(', '))}
      ${row('Album', t.album ? (t.albumId ? `<a href="#/page/${encodeURIComponent(t.albumId)}">${esc(t.album)}</a>` : esc(t.album)) : '')}
      ${row('Length', t.duration ? fmt(t.duration) : fmt(player.duration))}
      ${row('Source', src)}${row('Stream', esc(player.via || ''))}${row('Explicit', t.explicit ? 'Yes' : '')}
      ${link ? `<a class="btn tonal" href="${link}" target="_blank" rel="noopener" style="margin-top:14px">${icon('open_in_new')}Open on ${src}</a>` : ''}</div>`;
    body.querySelectorAll('[data-artist]').forEach((a) => a.addEventListener('click', () => { close(); go('#/page/' + encodeURIComponent(a.dataset.artist)); }));
    body.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener('click', () => close()));
  } else drawLyrics();
}

async function loadLyricsData() {
  const t = player.current; if (!t) return;
  if (lyrFor === t.id) { paintCapsule(); return; }
  lyrFor = t.id; lyr = undefined; lastLine = -1; paintCapsule();
  if (pane === 'lyrics') $('#pane-body').innerHTML = '<div class="empty">Looking for lyrics…</div>';
  const got = await api.lyrics(t).catch(() => null);
  if (lyrFor !== t.id) return;
  lyr = got; paintCapsule();
  if (pane === 'lyrics') drawLyrics();
}
function paintCapsule(text) {
  const c = $('#np-cap'); if (!c) return;
  if (!lyr) { c.classList.add('hidden'); return; }
  c.classList.remove('hidden');
  c.querySelector('span').textContent = text ?? (lyr.synced ? (lyr.lines[Math.max(0, lastLine)]?.text || '♪') : 'Lyrics');
}
function drawLyrics() {
  const body = $('#pane-body');
  if (lyr === undefined) { body.innerHTML = '<div class="empty">Looking for lyrics…</div>'; return; }
  if (!lyr) { body.innerHTML = `<div class="empty">${icon('lyrics')}<h3>No lyrics for this song</h3><div>Lyrics come from LRCLIB, a free community library.</div></div>`; return; }
  body.innerHTML = `<div class="lyr-top"><button class="btn tonal sm" data-lyr-share>${icon('share')}Share line</button></div><div class="lyrics ${lyr.synced ? '' : 'plain'}">${lyr.lines.map((l) => `<p ${lyr.synced ? `data-t="${l.t}"` : ''}>${esc(l.text) || '♪'}</p>`).join('')}<div class="dim" style="font-size:12px;margin-top:30px">Lyrics: LRCLIB · tap a line to jump there</div></div>`;
  lastLine = -1;
  syncLyrics(player.position, true);
}
function syncLyrics(pos, force = false) {
  if (!lyr?.synced) return;
  const lines = lyr.lines; let i = -1;
  for (let k = 0; k < lines.length; k++) { if (lines[k].t <= pos + 0.25) i = k; else break; }
  if (i === lastLine && !force) return;
  lastLine = i;
  paintCapsule(lines[Math.max(0, i)]?.text || '♪');
  if (pane !== 'lyrics') return;
  const ps = document.querySelectorAll('#pane-body .lyrics p');
  ps.forEach((p, k) => { p.classList.toggle('on', k === i); p.classList.toggle('past', k < i); });
  if (i >= 0 && ps[i] && Date.now() - lastUserScroll > 3000) { const b = $('#pane-body'); b.scrollTo({ top: Math.max(0, ps[i].offsetTop - b.clientHeight / 2 + ps[i].offsetHeight / 2), behavior: S.settings.reduceMotion ? 'auto' : 'smooth' }); }
}

// ---- menus ------------------------------------------------------------------------------------------------------------
function sleepMenu(anchor) {
  const set = (m) => () => { player.setSleep(m); toast(m === 'end' ? 'Stops after this song' : `Stops in ${m} minutes`); };
  menu(anchor, [
    ...[5, 15, 30, 45, 60, 90].map((m) => ({ icon: 'timer', label: `${m} minutes`, run: set(m) })),
    { icon: 'music_note', label: 'End of this song', run: set('end') },
    { icon: 'edit', label: 'Custom…', run: async () => { const v = await prompt('Sleep timer (minutes)', '20', 'Start'); const n = Math.round(Number(v)); if (n > 0 && n <= 720) set(n)(); } },
    ...(player.sleep ? ['-', { icon: 'close', label: 'Turn off', run: () => { player.cancelSleep(); toast('Sleep timer off'); } }] : []),
  ]);
}
function speedMenu(anchor) {
  menu(anchor, [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map((r) => ({ icon: S.settings.speed === r ? 'check' : 'speed', label: r === 1 ? 'Normal (1x)' : r + '×', run: () => { player.setSpeed(r); paintTools(); } })));
}
/** Tools (PlayerTools.kt): Sleep ›, Speed ›, Sound & EQ, Visualizer, Song options. */
function toolsMenu(anchor) {
  const t = player.current;
  menu(anchor, [
    { icon: 'bedtime', label: 'Sleep timer', trailing: player.sleep ? (player.sleep.end ? 'End of song' : `${Math.ceil((player.sleep.until - Date.now()) / 60000)} min`) : 'Off', run: () => sleepMenu(anchor) },
    { icon: 'speed', label: 'Speed', trailing: S.settings.speed === 1 ? 'Normal' : S.settings.speed + '×', run: () => speedMenu(anchor) },
    { icon: 'equalizer', label: 'Sound & EQ', trailing: S.settings.eqOn ? S.settings.eqPreset : 'Off', run: () => { close(); go('#/settings/sound'); } },
    { icon: 'graphic_eq', label: 'Visualizer', trailing: S.settings.visualizer ? 'On' : 'Off', run: () => { S.setSetting('visualizer', !S.settings.visualizer); player.applyEq(); paintViz(); } },
    '-',
    { icon: 'more_horiz', label: 'Song options', run: () => t && trackMenu(anchor, t, { list: player.queue, index: player.index }) },
  ]);
}
function saveQueueAsPlaylist() {
  if (!player.queue.length) return;
  prompt('Save queue as playlist', player.context?.title ? `${player.context.title} queue` : 'My queue', 'Save').then((n) => {
    if (!n) return; S.createPlaylist(n, player.queue); toast(`Saved "${n}" (${player.queue.length} songs)`);
  });
}
