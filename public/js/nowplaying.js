// "Aura" Now Playing (AuraPlayer.kt): drifting aura of the artwork's colours over a blurred wash, floating artwork
// with a reflection, one glass control deck (title, thick seek bar, morphing play button, glass chips), and the panes
// Lyrics / Up next / Related.
import * as api from './api.js?v=16';
import * as S from './store.js?v=16';
import { icon } from './icons.js?v=16';
import { player } from './player.js?v=16';
import { $, esc, img, fmt, reg, trackRow, toast, menu, trackMenu, go, artColors, applyTheme, listOf } from './ui.js?v=16';
import { dragReorder } from './views.js?v=16';
import { Visualizer } from './playerfx.js?v=16';
import { shareLyricsCard } from './extras.js?v=16';

let pane = 'lyrics';
let lyr = null; let lyrFor = null; let lastUserScroll = 0;
let relFor = null; let relList = [];

export function mountNowPlaying() {
  const np = $('#np');
  np.innerHTML = `<div class="aura"><div class="wash"></div><div class="orb o1"></div><div class="orb o2"></div><div class="orb o3"></div></div>
  <div class="np-top"><button class="iconbtn" data-np-close aria-label="Close">${icon('expand_more')}</button>
    <div class="from"><span>Playing from</span><b class="ell" id="np-from">Your queue</b></div>
    <button class="iconbtn" data-np-more aria-label="More">${icon('more_vert')}</button></div>
  <div class="np-body">
    <div class="np-stage">
      <div class="sv-switch hidden" id="sv-switch" role="tablist" aria-label="Song or video">
        <span class="sv-thumb" id="sv-thumb"></span>
        <button data-sv="AUDIO" role="tab">${icon('music_note')}Song</button>
        <button data-sv="VIDEO" role="tab">${icon('videocam')}Video</button>
      </div>
      <div class="np-video-stage hidden" id="np-vstage">
        <div class="np-vambient" id="np-vambient"></div>
        <div class="np-vscreen" id="np-vscreen">
          <img id="np-vposter" alt="">
          <video id="np-video-el" muted playsinline preload="auto"></video>
          <button class="np-vpill" id="np-vpill" aria-label="Video quality">${icon('videocam')}<span>Auto</span></button>
        </div>
      </div>
      <div class="np-art" id="np-art"><img id="np-img" alt=""><div class="refl" id="np-refl"></div></div>
      <div class="deck">
        <div class="deck-t"><div class="meta"><h2 id="np-title"></h2><div class="by" id="np-by"></div></div>
          <button class="iconbtn" data-like aria-label="Like" id="np-like">${icon('favorite')}</button></div>
        <div class="seek" id="np-seek" role="slider" aria-label="Seek" tabindex="0"><div class="buf"></div><div class="fill"></div><div class="knob"></div></div>
        <div class="times"><span id="np-pos">0:00</span><span id="np-src" class="dim"></span><span id="np-dur">0:00</span></div>
        <div class="deck-c">
          <button class="iconbtn tog" data-shuffle aria-label="Shuffle">${icon('shuffle')}</button>
          <button class="iconbtn big" data-prev aria-label="Previous">${icon('skip_previous', true)}</button>
          <button class="pp" data-toggle aria-label="Play/pause" id="np-pp">${icon('play_arrow', true)}</button>
          <button class="iconbtn big" data-next aria-label="Next">${icon('skip_next', true)}</button>
          <button class="iconbtn tog" data-repeat aria-label="Repeat">${icon('repeat')}</button>
        </div>
        <canvas id="np-viz" class="hidden" aria-hidden="true"></canvas>
        <div class="viz-note hidden" id="np-viz-note">Visualizer JioSaavn / downloaded / local songs pe chalta hai — YouTube stream block karta hai</div>
        <div class="gchips">
          <button class="gchip" data-pane="lyrics">${icon('lyrics')}Lyrics</button>
          <button class="gchip" data-pane="queue">${icon('queue_music')}Up next</button>
          <button class="gchip np-only-m" data-pane="related">${icon('auto_awesome')}Related</button>
          <button class="gchip" data-sleep id="np-sleep">${icon('bedtime')}<span>Sleep</span></button>
          <button class="gchip" data-viz>${icon('graphic_eq')}<span>Visualizer</span></button>
        </div>
      </div>
    </div>
    <div class="np-pane closed-m" id="np-pane">
      <div class="pane-tabs">
        <button data-pane="lyrics">${icon('lyrics')}<span>Lyrics</span></button>
        <button data-pane="queue">${icon('queue_music')}<span>Up next</span></button>
        <button data-pane="related">${icon('auto_awesome')}<span>Related</span></button>
      </div>
      <div class="pane-body" id="pane-body"></div>
    </div>
  </div>`;

  np.addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-list]'); if (!b) return;
    if (b.matches('[data-np-close]')) return close();
    if (b.matches('[data-np-more]')) return moreMenu(b);
    if (b.matches('[data-like]')) { const t = player.current; if (t) toast(S.toggleLike(t) ? 'Added to Liked songs' : 'Removed from Liked songs'); return paintLike(); }
    if (b.matches('[data-toggle]')) return player.toggle();
    if (b.matches('[data-prev]')) return player.prev();
    if (b.matches('[data-next]')) return player.next();
    if (b.matches('[data-shuffle]')) return player.toggleShuffle();
    if (b.matches('[data-repeat]')) return player.cycleRepeat();
    if (b.dataset.sv) { player.setVideoMode(b.dataset.sv === 'VIDEO'); return paintVideo(); }
    if (b.matches('#np-vpill')) return qualityMenu(b);
    if (b.matches('[data-sleep]')) return sleepMenu(b);
    if (b.matches('[data-viz]')) { S.setSetting('visualizer', !S.settings.visualizer); player.applyEq(); return paintViz(); }
    if (b.matches('[data-lyr-share]')) return shareCurrentLine();
    if (b.dataset.pane) {
      const same = pane === b.dataset.pane && !$('#np-pane').classList.contains('closed-m');
      pane = b.dataset.pane;
      $('#np-pane').classList.toggle('closed-m', same && matchMedia('(max-width:860px)').matches);
      renderPane();
      if (!$('#np-pane').classList.contains('closed-m') && matchMedia('(max-width:860px)').matches) $('#np-pane').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (b.matches('[data-clear-queue]')) { player.clearUpcoming(); return; }
    if (b.matches('[data-artist]')) { close(); go('#/page/' + encodeURIComponent(b.dataset.artist)); }
  });
  np.querySelector('#np-by').addEventListener('click', (e) => { const a = e.target.closest('[data-artist]'); if (a) { close(); go('#/page/' + encodeURIComponent(a.dataset.artist)); } });

  // Artwork: double-click / double-tap likes, swipe left/right skips.
  const art = $('#np-art');
  art.addEventListener('dblclick', () => { const t = player.current; if (t && !S.isLiked(t.id)) { S.toggleLike(t); toast('Added to Liked songs'); paintLike(); } });
  let sx = null;
  art.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  art.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 70) dx < 0 ? player.next() : player.prev(); });

  // Pane rows: play from the queue / related list.
  $('#pane-body').addEventListener('click', (e) => {
    const more = e.target.closest('[data-more]');
    const row = e.target.closest('.trk');
    if (pane === 'lyrics') { const p = e.target.closest('p[data-t]'); if (p) player.seek(+p.dataset.t); return; }
    if (more) {
      const [l, i] = more.dataset.more.split(':'); const t = listOf(l)[+i];
      const extra = pane === 'queue' ? [{ icon: 'delete', label: 'Remove from queue', run: () => player.remove(+i) }] : [];
      return trackMenu(more, t, extra);
    }
    if (!row) return;
    const i = +row.dataset.i;
    if (pane === 'queue') player.jump(i); else player.playList(relList, i);
  });
  $('#pane-body').addEventListener('wheel', () => { lastUserScroll = Date.now(); }, { passive: true });
  $('#pane-body').addEventListener('touchmove', () => { lastUserScroll = Date.now(); }, { passive: true });

  player.attachVideo($('#np-video-el'));
  player.addEventListener('video', paintVideo);
  bindSeek($('#np-seek'));
  player.addEventListener('track', () => { paint(); if (isOpen()) renderPane(); });
  player.addEventListener('state', paintState);
  player.addEventListener('queue', () => { if (isOpen() && pane === 'queue') renderPane(); });
  player.addEventListener('time', (e) => { if (isOpen()) { paintTime(e.detail); syncLyrics(e.detail); } });
  paint();
}

let viz = null;
function paintViz() {
  const cv = $('#np-viz'); if (!cv) return;
  const on = S.settings.visualizer;
  const analyser = on ? player.getAnalyser() : null;
  cv.classList.toggle('hidden', !on || !analyser);
  $('#np-viz-note').classList.toggle('hidden', !on || !!analyser);
  document.querySelector('#np [data-viz]')?.classList.toggle('on', !!on);
  if (on && analyser && isOpen()) {
    if (!viz) viz = new Visualizer(cv, { bars: 40 });
    viz.attach(analyser);
    viz.setColor?.(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    viz.start();
  } else viz?.stop();
}
async function shareCurrentLine() {
  const t = player.current; if (!t || !lyr?.lines?.length) return toast('Lyrics load hone do pehle');
  const line = (lastLine >= 0 && lyr.lines[lastLine]?.text) || lyr.lines.find((l) => l.text)?.text || t.title;
  try {
    const r = await shareLyricsCard({ line, title: t.title, artist: t.artist, art: t.art });
    toast(r === 'shared' ? 'Lyrics card shared' : 'Lyrics card saved');
  } catch (e) { toast(e.message || 'Share failed'); }
}
export const isOpen = () => $('#np').classList.contains('open');
export function open() {
  if (!player.current) return;
  $('#np').classList.add('open'); paint(); renderPane(); paintViz(); history.pushState({ np: 1 }, '');
}
export function close() { if (!isOpen()) return; viz?.stop(); $('#np').classList.remove('open'); if (history.state?.np) history.back(); }
window.addEventListener('popstate', () => { if (isOpen()) $('#np').classList.remove('open'); });

export function bindSeek(el) {
  const at = (x) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * (player.duration || 0); };
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const move = (ev) => el.style.setProperty('--p', (at(ev.clientX) / (player.duration || 1)) * 100 + '%');
    const up = (ev) => { el.classList.remove('drag'); player.seek(at(ev.clientX)); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); move(e);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') player.seek(player.position + 5); if (e.key === 'ArrowLeft') player.seek(player.position - 5); });
}

function paint() {
  const t = player.current; if (!t) return;
  $('#np-img').src = t.art || '';
  $('#np-refl').style.backgroundImage = `url('${t.art}')`;
  $('.aura .wash').style.backgroundImage = `url('${t.art}')`;
  $('#np-title').textContent = t.title;
  $('#np-by').innerHTML = (t.artists?.length ? t.artists : [{ name: t.artist }]).map((a) => (a.id ? `<a href="javascript:void 0" data-artist="${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name))).join(', ') + (t.album ? ` · ${esc(t.album)}` : '');
  $('#np-from').textContent = player.context?.title || (t.album || 'Your queue');
  paintVideo();
  paintLike(); paintState(); paintTime(player.position); paintViz();
  artColors(t.art).then(applyTheme);
}
function paintVideo() {
  const t0 = player.current;
  const isVideoSong = !!(t0 && (t0.src === 'yt' || t0.kind === 'video' || t0.videoId));
  const on = player.videoMode && isVideoSong;
  const sw = $('#sv-switch'); if (!sw) return;
  sw.classList.toggle('hidden', !isVideoSong); // audio song: normal player, no switch
  sw.classList.toggle('video', on);
  sw.querySelectorAll('[data-sv]').forEach((b) => b.classList.toggle('on', (b.dataset.sv === 'VIDEO') === on));
  $('#np-vstage').classList.toggle('hidden', !on);
  $('#np-art').classList.toggle('hidden', on);
  const t = player.current;
  if (t) { $('#np-vposter').src = t.art || ''; $('#np-vambient').style.backgroundImage = `url('${t.art}')`; }
  const q = S.settings.videoQuality;
  const label = q === 'auto' ? (player.videoHeight ? `Auto · ${player.videoHeight}p` : 'Auto') : `${q}p`;
  $('#np-vpill span').textContent = label;
}
function qualityMenu(anchor) {
  const heights = [...new Set(player.videoRenditions.map((r) => r.height))].sort((a, b) => b - a);
  const items = [{ icon: 'auto_awesome', label: 'Auto' + (S.settings.videoQuality === 'auto' ? ' ✓' : ''), run: () => player.setVideoQuality('auto') },
    ...heights.map((h) => ({ icon: 'videocam', label: h + 'p' + (String(S.settings.videoQuality) === String(h) ? ' ✓' : ''), run: () => player.setVideoQuality(String(h)) }))];
  menu(anchor, items);
}
function paintLike() {
  const t = player.current; const on = t && S.isLiked(t.id);
  const b = $('#np-like'); b.classList.toggle('on', !!on); b.innerHTML = icon('favorite', !!on);
}
function paintState() {
  const pp = $('#np-pp');
  pp.classList.toggle('playing', player.playing);
  pp.innerHTML = player.buffering ? `<svg class="ic spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="40 60"/></svg>` : icon(player.playing ? 'pause' : 'play_arrow', true);
  $('#np').classList.toggle('playing-now', player.playing);
  const sh = $('[data-shuffle]', $('#np')); sh.classList.toggle('on', player.shuffle);
  const rp = $('[data-repeat]', $('#np')); rp.classList.toggle('on', player.repeat !== 'off'); rp.innerHTML = icon(player.repeat === 'one' ? 'repeat_one' : 'repeat');
  const sl = $('#np-sleep');
  sl.classList.toggle('on', !!player.sleep);
  sl.querySelector('span').textContent = player.sleep ? (player.sleep.end ? 'End of song' : `${Math.ceil((player.sleep.until - Date.now()) / 60000)} min`) : 'Sleep';
  $('#np-src').textContent = player.error ? player.error : player.via || '';
  // Backend may only become 'audio' after the async stream resolves (paint ran
  // before that) — repaint the visualizer on state changes so bars appear.
  if (S.settings.visualizer && isOpen()) paintViz();
}
function paintTime(pos) {
  const d = player.duration;
  const seek = $('#np-seek');
  if (!seek.classList.contains('drag')) seek.style.setProperty('--p', d ? (pos / d) * 100 + '%' : '0%');
  seek.style.setProperty('--b', d ? (player.buffered / d) * 100 + '%' : '0%');
  $('#np-pos').textContent = fmt(pos); $('#np-dur').textContent = fmt(d);
}

// ---- panes ------------------------------------------------------------------------------------------------------------
function renderPane() {
  document.querySelectorAll('#np [data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === pane));
  const body = $('#pane-body');
  if (pane === 'queue') {
    const id = reg(player.queue);
    const upcoming = player.queue.length - player.index - 1;
    body.innerHTML = `<div class="qhead"><span>${player.queue.length} songs · ${upcoming} up next${S.settings.infinite ? ' · Infinite play on' : ''}</span>${upcoming > 0 ? '<button class="btn ghost" data-clear-queue style="height:34px">Clear up next</button>' : ''}</div>
      <div class="tracks" id="qlist">${player.queue.map((t, i) => trackRow(t, id, i).replace('class="trk', 'draggable="true" class="trk')).join('')}</div>`;
    dragReorder($('#qlist'), (f, t) => player.move(f, t));
    body.querySelector('.trk.now')?.scrollIntoView({ block: 'center' });
  } else if (pane === 'related') {
    const t = player.current; if (!t) return;
    if (relFor !== t.id) {
      relFor = t.id; relList = [];
      body.innerHTML = '<div class="empty">Finding songs like this…</div>';
      api.related(t.id).then((r) => { if (relFor !== t.id) return; relList = r.tracks || []; if (pane === 'related') renderPane(); })
        .catch((e) => { if (pane === 'related') body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
      return;
    }
    const id = reg(relList);
    body.innerHTML = relList.length ? `<div class="tracks">${relList.map((x, i) => trackRow(x, id, i)).join('')}</div>` : '<div class="empty">Nothing related found.</div>';
  } else loadLyrics();
}

async function loadLyrics() {
  const t = player.current; const body = $('#pane-body'); if (!t) return;
  if (lyrFor === t.id && lyr !== undefined) return drawLyrics();
  lyrFor = t.id; lyr = undefined;
  body.innerHTML = '<div class="empty">Looking for lyrics…</div>';
  const got = await api.lyrics(t).catch(() => null);
  if (lyrFor !== t.id) return;
  lyr = got; if (pane === 'lyrics') drawLyrics();
}
function drawLyrics() {
  const body = $('#pane-body');
  if (!lyr) { body.innerHTML = `<div class="empty">${icon('lyrics')}<h3>No lyrics for this song</h3><div>Lyrics come from LRCLIB, a free community library.</div></div>`; return; }
  body.innerHTML = `<div style="display:flex;justify-content:flex-end;margin-bottom:6px"><button class="btn tonal" data-lyr-share style="height:36px">${icon('share')}Share line as card</button></div><div class="lyrics ${lyr.synced ? '' : 'plain'}">${lyr.lines.map((l) => `<p ${lyr.synced ? `data-t="${l.t}"` : ''}>${esc(l.text)}</p>`).join('')}<div class="dim" style="font-size:12px;margin-top:30px">Lyrics: LRCLIB · line tap = seek, Share = current line ka card</div></div>`;
  body.querySelector('[data-lyr-share]').addEventListener('click', shareCurrentLine);
  syncLyrics(player.position, true);
}
let lastLine = -1;
function syncLyrics(pos, force = false) {
  if (pane !== 'lyrics' || !lyr?.synced) return;
  const lines = lyr.lines; let i = -1;
  for (let k = 0; k < lines.length; k++) { if (lines[k].t <= pos + 0.25) i = k; else break; }
  if (i === lastLine && !force) return;
  lastLine = i;
  const ps = document.querySelectorAll('#pane-body .lyrics p');
  ps.forEach((p, k) => { p.classList.toggle('on', k === i); p.classList.toggle('past', k < i); });
  if (i >= 0 && Date.now() - lastUserScroll > 3000) ps[i]?.scrollIntoView({ block: 'center', behavior: S.settings.reduceMotion ? 'auto' : 'smooth' });
}

// ---- menus ------------------------------------------------------------------------------------------------------------
function sleepMenu(anchor) {
  const set = (m) => () => { player.setSleep(m); toast(m === 'end' ? 'Pauses at the end of this song' : `Pauses in ${m} minutes`); };
  menu(anchor, [
    ...[5, 15, 30, 45, 60, 90].map((m) => ({ icon: 'timer', label: `${m} minutes`, run: set(m) })),
    { icon: 'music_note', label: 'End of this song', run: set('end') },
    ...(player.sleep ? ['-', { icon: 'close', label: 'Turn off sleep timer', run: () => { player.cancelSleep(); toast('Sleep timer off'); } }] : []),
  ]);
}
function moreMenu(anchor) {
  const t = player.current; if (!t) return;
  trackMenu(anchor, t, [
    '-',
    { icon: 'speed', label: `Speed: ${S.settings.speed}×`, run: () => menu(anchor, [0.75, 1, 1.1, 1.25, 1.5, 2].map((r) => ({ icon: 'speed', label: r === 1 ? 'Normal' : r + '×', run: () => player.setSpeed(r) }))) },
    { icon: 'bedtime', label: 'Sleep timer', run: () => sleepMenu(anchor) },
    { icon: 'graphic_eq', label: 'Equalizer', run: () => { close(); go('#/settings'); } },
  ]);
}
