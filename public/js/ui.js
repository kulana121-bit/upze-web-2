// Small UI toolkit: escaping, rows and cards, menus, dialogs, toast, and the artwork-driven colour scheme.
import { icon } from './icons.js?v=20';
import { player } from './player.js?v=20';
import * as S from './store.js?v=20';
import * as DL from './downloads.js?v=20';
import { shareTrack, THEME_PRESETS } from './extras.js?v=20';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
export const go = (hash) => { if (location.hash !== hash) location.hash = hash; };
// Artwork fallback: a proper music-note tile, not a blank dark square. Old saved
// songs can carry empty/dead art URLs, so img() validates and app.js swaps any
// image that fails to load over to this tile.
export const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A3A46"/><stop offset="1" stop-color="#1D1D24"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><text x="50" y="66" font-size="44" text-anchor="middle" fill="#8E8EA3">&#9835;</text></svg>');
const validArt = (u) => (typeof u === 'string' && /^(https?:|data:image)/.test(u.trim()) ? u.trim() : '');
export const img = (u) => esc((validArt(u) || PLACEHOLDER).replace('500x500', '150x150').replace('hqdefault', 'mqdefault'));
export const imgBig = (u) => esc(validArt(u) || PLACEHOLDER);

// ---- registries: rows/cards refer to the arrays they came from, so clicks need no lookups ----------------------------------
let lists = {}; let n = 0;
export function resetRegistry() { lists = {}; n = 0; }
export function reg(arr) { const id = 'L' + (++n); lists[id] = arr; return id; }
export const listOf = (id) => lists[id] || [];

export const srcTag = (t) => (t.src === 'js' ? '<span class="tag">JS</span>' : t.kind === 'video' ? '<span class="tag">VIDEO</span>' : '');

export function trackRow(t, list, i, { num = false, showArt = true } = {}) {
  const now = player.current?.id === t.id;
  const cls = `trk${num ? ' numbered' : ''}${showArt ? '' : ' noart'}${now ? ' now' : ''}`;
  return `<div class="${cls}" data-list="${list}" data-i="${i}" tabindex="0" role="button" aria-label="Play ${esc(t.title)}">
    ${num ? `<span class="num">${now ? '<span class="eq-bars"><i></i><i></i><i></i></span>' : i + 1}</span>` : ''}
    ${showArt ? `<img loading="lazy" decoding="async" src="${img(t.art)}" alt="">` : ''}
    <div class="meta"><div class="tt">${esc(t.title)}</div><div class="ta">${t.explicit ? '<span class="tag e">E</span>' : ''}${srcTag(t)}<span class="ell">${esc(t.artist)}${t.album && !num ? ' • ' + esc(t.album) : ''}</span></div></div>
    <span class="dur">${t.duration ? fmt(t.duration) : ''}</span>
    <button class="iconbtn more" data-more="${list}:${i}" aria-label="More">${icon('more_vert')}</button>
  </div>`;
}

export function tracksBlock(tracks, opts = {}) {
  const id = reg(tracks);
  return `<div class="tracks">${tracks.map((t, i) => trackRow(t, id, i, opts)).join('')}</div>`;
}

export function card(item, list, i) {
  const round = item.kind === 'artist';
  const isSong = item.kind === 'song' || item.kind === 'video';
  const sub = isSong ? item.artist : item.subtitle || { album: 'Album', playlist: 'Playlist', artist: 'Artist' }[item.kind] || '';
  return `<div class="card ${round ? 'round' : ''}" data-item="${list}:${i}" tabindex="0" role="button">
    <div class="art-wrap"><img class="art" loading="lazy" decoding="async" src="${img(item.art)}" alt="">
      ${item.id?.startsWith('js:') ? '<span class="badge-src">JioSaavn</span>' : ''}
      ${round ? '' : `<span class="play-fab" data-play="${list}:${i}">${icon('play_arrow', true)}</span>`}</div>
    <div class="t">${esc(item.title)}</div><div class="s">${esc(sub)}</div></div>`;
}

/** Section header like SpotlightHeader: 20 px bold title, one-line subtitle under it, a quiet "See all ›". */
export function shelf(title, inner, { sub = '', actions = '', all = '', allTitle = '', allSub = '' } = {}) {
  const see = all ? `<button class="seeall" data-see-all="${all}" data-title="${esc(allTitle || title)}" data-sub="${esc(allSub || '')}">See all${icon('keyboard_arrow_right')}</button>` : '';
  return `<section class="shelf"><div class="shelf-h"><div style="min-width:0"><h2 class="ell">${esc(title)}</h2>${sub ? `<div class="sub ell">${esc(sub)}</div>` : ''}</div><div class="act">${actions}${see}</div></div>${inner}</section>`;
}

export function cardRow(items) {
  const id = reg(items);
  return `<div class="row">${items.map((it, i) => card(it, id, i)).join('')}</div>`;
}

/** Quick picks: song tiles in columns of four, scrolling sideways (HomeSpotlight QuickPicks). */
export function quickPicks(tracks) {
  const id = reg(tracks);
  return `<div class="qp">${tracks.map((t, i) => trackRow(t, id, i)).join('')}</div>`;
}

export function skeleton(rows = 3) {
  return Array.from({ length: rows }, () => `<section class="shelf"><div class="sk" style="width:220px;height:24px;margin-bottom:14px"></div>
    <div class="row">${Array.from({ length: 7 }, () => '<div><div class="sk" style="aspect-ratio:1"></div><div class="sk" style="height:14px;margin-top:10px;width:80%"></div></div>').join('')}</div></section>`).join('');
}

export const emptyState = (ic, title, body, action = '') =>
  `<div class="empty">${icon(ic)}<h3>${esc(title)}</h3><div>${esc(body)}</div>${action ? `<div style="margin-top:18px">${action}</div>` : ''}</div>`;

// ---- open an item (card / top result) --------------------------------------------------------------------------------
export function openItem(it, list) {
  if (!it) return;
  if (it.kind === 'song' || it.kind === 'video') {
    const all = (list || []).filter((x) => x.kind === 'song' || x.kind === 'video');
    return player.playList(all.length ? all : [it], Math.max(0, all.indexOf(it)));
  }
  if (it.kind === 'mood') return go('#/page/' + encodeURIComponent(it.id) + '?title=' + encodeURIComponent(it.title));
  go('#/page/' + encodeURIComponent(it.id));
}

// ---- toast ----------------------------------------------------------------------------------------------------------
let toastTimer;
export function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { action.run(); el.classList.remove('show'); };
  el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 2600);
}

// ---- popup menu (PopMenu.kt: floating window next to the tap, header strip, chip row, actions) -----------------------
export function closeMenus() { $$('.menu, .scrim.menu-scrim').forEach((e) => e.remove()); }
export function menu(anchor, entries, header = '', chips = []) {
  closeMenus();
  const scrim = document.createElement('div'); scrim.className = 'scrim menu-scrim'; scrim.style.background = 'transparent';
  scrim.onclick = closeMenus; document.body.appendChild(scrim);
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = header + (chips.length ? `<div class="mchips">${chips.map((c, i) => `<button class="mchip ${c.on ? 'on' : ''}" data-c="${i}">${icon(c.icon, !!c.on)}<span>${esc(c.label)}</span></button>`).join('')}</div>` : '')
    + entries.map((e, i) => (e === '-' ? '<hr>' : `<button data-i="${i}" role="menuitem">${icon(e.icon)}<span>${esc(e.label)}</span>${e.trailing ? `<small>${esc(e.trailing)}</small>` : ''}</button>`)).join('');
  document.body.appendChild(m);
  m.addEventListener('click', (ev) => {
    const c = ev.target.closest('[data-c]'); if (c) { closeMenus(); chips[+c.dataset.c].run(); return; }
    const b = ev.target.closest('button[data-i]'); if (!b) return; closeMenus(); entries[+b.dataset.i].run();
  });
  const r = anchor?.getBoundingClientRect?.() || { left: innerWidth / 2, bottom: innerHeight / 2, top: innerHeight / 2, right: innerWidth / 2 };
  const w = m.offsetWidth; const h = m.offsetHeight;
  let x = Math.min(r.right - w, innerWidth - w - 8); x = Math.max(8, x);
  let y = r.bottom + 6; if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  m.style.left = x + 'px'; m.style.top = y + 'px';
  m.querySelector('button')?.focus({ preventScroll: true });
}

const mainArtist = (t) => String(t.artist || '').split(/\s*(?:,|&|\sfeat\.?\s|\sft\.?\s|\sx\s)\s*/i)[0].trim();
const artistKey = (t) => mainArtist(t).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '').trim();

/**
 * The song menu (ContextMenus.kt listMenuItems): header strip, Like · Download · Share chips, then Play from here /
 * Play only this / Shuffle the list, Play next, Add to queue, Add to playlist, radio, Pin to Home, Go to artist /
 * album, and Not interested / Don't recommend this artist.
 */
export function trackMenu(anchor, t, opts = {}) {
  if (Array.isArray(opts)) opts = { extra: opts };
  const { list = null, index = -1, extra = [] } = opts;
  const liked = S.isLiked(t.id); const isCur = player.current?.id === t.id;
  const artist = t.artists?.find((a) => a.id);
  const songs = (list || []).filter((x) => x && (x.kind === 'song' || x.kind === 'video' || x.src === 'local'));
  const at = songs.indexOf(t);
  const entries = [];
  if (songs.length > 1 && at >= 0) entries.push({ icon: 'playlist_play', label: 'Play from here', trailing: `${songs.length - at} songs`, run: () => player.playList(songs, at) });
  if (songs.length > 1) entries.push({ icon: 'play_arrow', label: 'Play only this song', run: () => player.playList([t], 0) });
  if (songs.length > 2) entries.push({ icon: 'shuffle', label: 'Shuffle the list', run: () => player.playList(songs, 0, { shuffle: true }) });
  if (entries.length) entries.push('-');
  if (!isCur) entries.push({ icon: 'queue_play_next', label: 'Play next', run: () => { player.playNext(t); toast('Plays next'); } });
  entries.push({ icon: 'queue_music', label: 'Add to queue', run: () => { player.addToQueue(t); toast('Added to queue'); } });
  entries.push({ icon: 'playlist_add', label: 'Add to playlist', run: () => pickPlaylist([t]) });
  if (t.src !== 'local') entries.push({ icon: 'all_inclusive', label: 'Start radio from this song', run: () => startRadio(t) });
  if (t.src !== 'local') entries.push({ icon: S.isPinned(t.id) ? 'push_pin_f' : 'push_pin', label: S.isPinned(t.id) ? 'Unpin from Home' : 'Pin to Home', run: () => toast(S.togglePin(t) ? 'Pinned to your Home' : 'Unpinned from Home') });
  if (artist) entries.push({ icon: 'person', label: 'Go to artist', run: () => go('#/page/' + encodeURIComponent(artist.id)) });
  if (t.albumId) entries.push({ icon: 'album', label: 'Go to album', run: () => go('#/page/' + encodeURIComponent(t.albumId)) });
  if (extra.length) entries.push('-', ...extra.filter((e) => e !== '-'));
  if (t.src !== 'local') {
    entries.push('-');
    entries.push({ icon: 'block', label: 'Not interested', run: () => { S.blockSong(t); toast('Got it. It won\u2019t be recommended', { label: 'Undo', run: () => S.unblock('song', t.id) }); if (isCur && player.queue.length > player.index + 1) player.next(); } });
    const k = artistKey(t);
    if (k) entries.push({ icon: 'person_remove', label: "Don't recommend this artist", run: () => { S.blockArtist(k, mainArtist(t)); toast(`We won't recommend ${mainArtist(t)}`, { label: 'Undo', run: () => S.unblock('artist', k) }); } });
  }
  const caption = at >= 0 && songs.length > 1 ? `Song ${at + 1} of ${songs.length} · ${t.artist}` : t.artist;
  const chips = [
    { icon: 'favorite', on: liked, label: liked ? 'Liked' : 'Like', run: () => toast(S.toggleLike(t) ? 'Added to Liked songs' : 'Removed from Liked songs') },
    ...(t.src !== 'local' ? [{ icon: t.downloaded ? 'check' : 'download', on: !!t.downloaded, label: t.downloaded ? 'Saved' : 'Download', run: () => (t.downloaded ? toast('Already downloaded') : downloadFlow(t)) }] : []),
    { icon: 'share', label: 'Share', run: async () => { const r = await shareTrack(t).catch(() => 'copied'); toast(r === 'shared' ? 'Shared' : 'Link copied'); } },
  ];
  menu(anchor, entries, `<div class="mh"><img src="${img(t.art)}" alt=""><div style="min-width:0"><div class="ell" style="font-weight:600">${esc(t.title)}</div><div class="ell dim" style="font-size:13px">${esc(caption)}</div></div></div>`, chips);
}

export async function startRadio(t) {
  const { related } = await import('./api.js?v=20');
  toast('Starting radio…');
  try {
    const r = await related(t.id);
    const bl = S.blockedData();
    const ak = (x) => artistKey(x);
    const rest = (r.tracks || []).filter((x) => x.id !== t.id && !bl.songs.includes(x.id) && !bl.artists.includes(ak(x)));
    player.playList([t, ...rest], 0, { context: { title: `${t.title} radio` } });
  } catch (e) { toast(e.message); }
}

/** Download a track for offline: JioSaavn direct; YouTube via its JioSaavn match (YT streams have no CORS). */
export async function downloadFlow(t) {
  try {
    if (await DL.isDownloaded(t.id)) { toast('Already downloaded'); return true; }
    toast(`Downloading ${t.title}…`);
    let last = -1;
    const onProgress = (f) => { const pc = Math.round((typeof f === 'number' ? f : f?.ratio ?? f?.fraction ?? 0) * 100); if (pc >= last + 25 && pc < 100) { last = pc; toast(`Downloading ${t.title}… ${pc}%`); } };
    if (t.src === 'js') {
      let track = t;
      if (!t.urls?.some((u) => u?.url)) { const { stream } = await import('./api.js?v=20'); const st = await stream(t.id); track = { ...t, urls: [{ q: st.kbps || 320, url: st.url }] }; }
      await DL.downloadTrack(track, { onProgress });
    } else if (t.src === 'local') { toast('Local file is already on this device'); return false; }
    else {
      const { match } = await import('./api.js?v=20');
      const alt = await match(t, 'js').then((r) => r.track).catch(() => null);
      if (!alt) { toast("Couldn't download: no JioSaavn match for this YouTube song"); return false; }
      let track = alt;
      if (!alt.urls?.some((u) => u?.url)) { const { stream } = await import('./api.js?v=20'); const st = await stream(alt.id); track = { ...alt, urls: [{ q: st.kbps || 320, url: st.url }] }; }
      await DL.downloadTrack({ ...track, id: t.id, title: t.title, artist: t.artist, artists: t.artists, art: t.art, videoId: t.videoId, src: t.src, kind: t.kind }, { onProgress });
    }
    toast(`Downloaded ${t.title}`);
    return true;
  } catch (e) { toast(`Download failed: ${e.message || e}`); return false; }
}
export async function downloadAllFlow(tracks) {
  let ok = 0, fail = 0;
  for (const t of tracks) { (await downloadFlow(t)) ? ok++ : fail++; }
  toast(`Downloads: ${ok} saved${fail ? `, ${fail} failed` : ''}`);
}
export function copyLink(t) {
  const url = t.src === 'js' ? `https://www.jiosaavn.com/search/song/${encodeURIComponent(t.title)}` : `https://music.youtube.com/watch?v=${t.videoId}`;
  navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => toast(url));
}

// ---- dialogs -----------------------------------------------------------------------------------------------------------
export function dialog(html, onMount) {
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const d = document.createElement('div'); d.className = 'dialog'; d.setAttribute('role', 'dialog'); d.innerHTML = html;
  document.body.append(scrim, d);
  requestAnimationFrame(() => scrim.classList.add('show'));
  const close = () => { scrim.remove(); d.remove(); };
  scrim.onclick = close;
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  onMount?.(d, close);
  return close;
}

export function prompt(title, value = '', okLabel = 'Save') {
  return new Promise((resolve) => {
    dialog(`<h3>${esc(title)}</h3><input class="field" maxlength="80" value="${esc(value)}"><div class="row-btns"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`, (d, close) => {
      const input = d.querySelector('input'); input.focus(); input.select();
      const ok = () => { const v = input.value.trim(); close(); resolve(v || null); };
      d.querySelector('[data-ok]').onclick = ok; d.querySelector('[data-x]').onclick = () => { close(); resolve(null); };
      input.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    });
  });
}

export function confirmDialog(title, body, okLabel = 'Delete') {
  return new Promise((resolve) => {
    dialog(`<h3>${esc(title)}</h3><div class="muted">${esc(body)}</div><div class="row-btns"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`, (d, close) => {
      d.querySelector('[data-ok]').onclick = () => { close(); resolve(true); };
      d.querySelector('[data-x]').onclick = () => { close(); resolve(false); };
    });
  });
}

export function pickPlaylist(tracks) {
  const pls = S.playlistList();
  dialog(`<h3>Add to playlist</h3><div class="tracks">
      <div class="trk" data-new style="grid-template-columns:48px 1fr">${`<span class="iconbtn" style="background:var(--accent-c)">${icon('add')}</span>`}<div class="meta"><div class="tt">New playlist</div></div></div>
      ${pls.map((p, i) => `<div class="trk" data-p="${i}" style="grid-template-columns:48px 1fr"><img src="${img(p.tracks[0]?.art)}" alt=""><div class="meta"><div class="tt">${esc(p.name)}</div><div class="ta">${p.tracks.length} songs</div></div></div>`).join('')}
    </div>`, (d, close) => {
    d.addEventListener('click', async (e) => {
      const row = e.target.closest('.trk'); if (!row) return;
      close();
      if (row.hasAttribute('data-new')) {
        const name = await prompt('New playlist', '', 'Create'); if (!name) return;
        S.createPlaylist(name, tracks); toast(`Added to ${name}`);
      } else {
        const p = pls[+row.dataset.p]; const added = S.addToPlaylist(p.id, tracks);
        toast(added ? `Added to ${p.name}` : `Already in ${p.name}`);
      }
    });
  });
}

// ---- artwork colours: the app's dynamic scheme (ArtTheme / softScheme), computed from a 32 px sample ----------------------
const colorCache = new Map();
export function artColors(url) {
  if (!url) return Promise.resolve(null);
  if (colorCache.has(url)) return Promise.resolve(colorCache.get(url));
  return new Promise((resolve) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, 32, 32);
        const px = g.getImageData(0, 0, 32, 32).data;
        const buckets = new Map();
        for (let i = 0; i < px.length; i += 4) {
          const [r, gg, b] = [px[i], px[i + 1], px[i + 2]];
          const [h, s, l] = hsl(r, gg, b);
          if (l < 0.08 || l > 0.95) continue;
          const key = Math.round(h * 18);
          const e = buckets.get(key) || { n: 0, h: 0, s: 0, l: 0 };
          e.n++; e.h += h; e.s += s; e.l += l; buckets.set(key, e);
        }
        const tones = [...buckets.values()].map((e) => ({ h: e.h / e.n, s: e.s / e.n, l: e.l / e.n, w: e.n * (0.3 + e.s / e.n) })).sort((a, b) => b.w - a.w);
        if (!tones.length) { colorCache.set(url, null); return resolve(null); }
        const main = tones[0];
        const out = {
          h: main.h, s: Math.min(main.s, 0.6),
          orbs: [tones[0], tones[1] || tones[0], tones[2] || tones[0]].map((t) => `hsl(${Math.round(t.h * 360)} ${Math.round(Math.min(0.75, t.s + 0.15) * 100)}% ${Math.round(Math.min(0.6, Math.max(0.35, t.l)) * 100)}%)`),
        };
        colorCache.set(url, out); resolve(out);
      } catch { colorCache.set(url, null); resolve(null); }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min; const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

/** Applies the theme: base (dark/light/black), accent, surfaces tinted by the artwork when "Colours from artwork" is on. */
export function applyTheme(colors) {
  const root = document.documentElement;
  const dark = S.settings.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : S.settings.theme !== 'light';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.black = S.settings.pureBlack ? '1' : '0';
  root.dataset.motion = S.settings.reduceMotion ? 'reduce' : '';
  root.style.setProperty('--rs', S.settings.corners);
  const st = root.style;
  ['--canvas', '--s1', '--s2', '--s3', '--accent', '--on-accent', '--accent-c', '--text2', '--seed'].forEach((v) => st.removeProperty(v));
  // The player's stage tone follows the artwork always (AuraPlayer bgSeed), whatever the app's colour setting.
  if (colors) st.setProperty('--seed', `hsl(${Math.round(colors.h * 360)} ${Math.round(Math.max(0.3, Math.min(0.7, colors.s + 0.12)) * 100)}% 46%)`);
  const preset = THEME_PRESETS.find((x) => x.id === S.settings.themePreset);
  if (preset) {
    root.dataset.theme = preset.settings?.theme === 'light' ? 'light' : 'dark';
    root.dataset.black = preset.settings?.pureBlack ? '1' : '0';
    root.dataset.motion = preset.settings?.reduceMotion ? 'reduce' : '';
    for (const [k, v] of Object.entries(preset.vars || {})) st.setProperty(k, v);
    if (preset.accent) st.setProperty('--accent', preset.accent);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', preset.vars?.['--canvas'] || '#0F0F12');
    return;
  }
  const c = S.settings.artColors ? colors : null;
  if (c) {
    const H = Math.round(c.h * 360); const sat = Math.round(c.s * 100);
    if (dark) {
      if (!S.settings.pureBlack) {
        st.setProperty('--canvas', `hsl(${H} ${Math.min(sat, 22)}% 6.5%)`);
        st.setProperty('--s1', `hsl(${H} ${Math.min(sat, 20)}% 9.5%)`);
        st.setProperty('--s2', `hsl(${H} ${Math.min(sat, 18)}% 12.5%)`);
        st.setProperty('--s3', `hsl(${H} ${Math.min(sat, 16)}% 16%)`);
      }
      st.setProperty('--accent', `hsl(${H} ${Math.max(45, Math.min(sat + 25, 85))}% 80%)`);
      st.setProperty('--on-accent', `hsl(${H} 60% 14%)`);
      st.setProperty('--accent-c', `hsl(${H} ${Math.min(sat + 10, 45)}% 22%)`);
      st.setProperty('--text2', `hsl(${H} 8% 72%)`);
    } else {
      st.setProperty('--canvas', `hsl(${H} ${Math.min(sat, 30)}% 97.5%)`);
      st.setProperty('--s1', `hsl(${H} ${Math.min(sat, 26)}% 94.5%)`);
      st.setProperty('--s2', `hsl(${H} ${Math.min(sat, 24)}% 91.5%)`);
      st.setProperty('--s3', `hsl(${H} ${Math.min(sat, 22)}% 88%)`);
      st.setProperty('--accent', `hsl(${H} ${Math.max(45, Math.min(sat + 20, 75))}% 34%)`);
      st.setProperty('--on-accent', '#fff');
      st.setProperty('--accent-c', `hsl(${H} ${Math.min(sat + 20, 70)}% 86%)`);
    }
    c.orbs.forEach((o, i) => st.setProperty(`--a${i + 1}`, o));
  } else if (S.settings.accent && S.settings.accent.toUpperCase() !== '#B9C3FF') {
    st.setProperty('--accent', S.settings.accent);
    st.setProperty('--accent-c', `color-mix(in srgb, ${S.settings.accent} 22%, var(--canvas))`);
    st.setProperty('--on-accent', '#111');
  }
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--canvas').trim() || '#0F0F12');
}
