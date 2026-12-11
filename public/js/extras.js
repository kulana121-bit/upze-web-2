// UpZe Web extras: theme presets, voice search, local files, sharing, lyric cards, listening stats.
// Standalone by design — imports nothing (ui.js / player.js / views.js would be circular).
// Track shape follows api.js/store.js: { id, kind, src, title, artist, artists: [{id, name}], duration (seconds), art }.

// ---- theme presets --------------------------------------------------------------------------------------------------
// Source: Android app/src/main/java/com/ravi/musicspot/data/ThemePresets.kt (ThemePresets.ALL, 8 presets).
// Android stores only accentHex + themeMode + glass/dock style + reduceMotion + cornerScale (+ monochrome flag);
// it has no per-preset background/surface colours. The `vars` below therefore map each preset onto the CSS
// variables public/app.css actually uses (--canvas/--s1/--s2/--s3/--accent/--on-accent/--accent-c/--text*/--hair/
// --glass/--glass-b/--error/--success/--rs), starting from app.css's dark/light/pure-black bases and tinting the
// surfaces slightly toward the preset accent (the same idea ui.js applyTheme uses for artwork colours).
// Glass alpha encodes the Android GlassStyle (WATER .55 / FROSTED .72 / LIQUID .48 / SOLID .92).
// Note: Android's Obsidian applies accentHex = null (dynamic/artwork accent); `accent` keeps the listed #E7A9B0
// and its settings keep artColors on, matching that behaviour.
const preset = (id, name, accent, mode, glass, dock, corners, reduceMotion, vars) => ({
  id, name, accent, vars: { '--accent': accent, '--rs': String(corners), ...vars },
  settings: {
    theme: mode === 'light' ? 'light' : 'dark',
    pureBlack: mode === 'black',
    accent, corners, reduceMotion,
    artColors: id === 'obsidian',
    glass, dock, monochrome: id === 'monochrome',
  },
});
const DARK_TEXT = { '--text': '#F1F1F4', '--text2': '#ADADB6', '--text3': '#8C8C95', '--hair': 'rgba(255,255,255,.08)', '--glass-b': 'rgba(255,255,255,.09)', '--error': '#F2B8B5', '--success': '#9CD5AE' };

export const THEME_PRESETS = [
  preset('obsidian', 'Obsidian', '#E7A9B0', 'dark', 'water', 'classic', 1.0, false, {
    '--canvas': '#0F0F12', '--s1': '#16161A', '--s2': '#1D1D22', '--s3': '#26262C',
    '--on-accent': '#2A1E20', '--accent-c': '#433438', ...DARK_TEXT, '--glass': 'rgba(29,29,34,.55)',
  }),
  preset('paper', 'Paper', '#2C5E75', 'light', 'frosted', 'classic', 1.0, false, {
    '--canvas': '#F0F2F5', '--s1': '#E5E8EC', '--s2': '#D8DCE3', '--s3': '#CAD0D8',
    '--on-accent': '#FFFFFF', '--accent-c': '#D9E2E6',
    '--text': '#16161A', '--text2': '#424F5C', '--text3': '#6A6A74',
    '--hair': 'rgba(0,0,0,.08)', '--glass': 'rgba(229,232,236,.72)', '--glass-b': 'rgba(0,0,0,.08)',
    '--error': '#B3261E', '--success': '#1E6B3A',
  }),
  preset('nord', 'Nord', '#88C0D0', 'dark', 'frosted', 'capsule', 1.0, false, {
    '--canvas': '#15181C', '--s1': '#1E2227', '--s2': '#272C32', '--s3': '#31373E',
    '--on-accent': '#182325', '--accent-c': '#2C3940', ...DARK_TEXT, '--text2': '#A6B0BB', '--glass': 'rgba(39,44,50,.72)',
  }),
  preset('vaporwave', 'Vaporwave', '#E0A3D8', 'dark', 'liquid', 'capsule', 1.25, false, {
    '--canvas': '#19161C', '--s1': '#242027', '--s2': '#2F2932', '--s3': '#3A343F',
    '--on-accent': '#281D27', '--accent-c': '#413342', ...DARK_TEXT, '--text2': '#B6ABBC', '--glass': 'rgba(47,41,50,.48)',
  }),
  preset('amoled', 'AMOLED', '#8AB8F0', 'black', 'solid', 'classic', 0.85, false, {
    '--canvas': '#000000', '--s1': '#0F1014', '--s2': '#1A1C22', '--s3': '#24272F',
    '--on-accent': '#19212B', '--accent-c': '#212C3A', ...DARK_TEXT, '--text2': '#A7AFC0', '--glass': 'rgba(26,28,34,.92)',
  }),
  preset('solar', 'Solar', '#E8C88A', 'dark', 'water', 'capsule', 1.1, false, {
    '--canvas': '#1A1818', '--s1': '#252222', '--s2': '#2F2C2B', '--s3': '#3B3836',
    '--on-accent': '#2A2419', '--accent-c': '#433B2F', ...DARK_TEXT, '--text2': '#B8B2AE', '--glass': 'rgba(47,44,43,.55)',
  }),
  preset('monochrome', 'Monochrome', '#C8C6CE', 'dark', 'solid', 'classic', 0.8, true, {
    '--canvas': '#101012', '--s1': '#17171A', '--s2': '#1F1F23', '--s3': '#2A2A2F',
    '--on-accent': '#242425', '--accent-c': '#3B3B3F', ...DARK_TEXT, '--text2': '#B2B2BA', '--glass': 'rgba(31,31,35,.92)',
  }),
  preset('terminal', 'Terminal', '#7FD8C2', 'black', 'solid', 'classic', 0.5, true, {
    '--canvas': '#000000', '--s1': '#0E1112', '--s2': '#191E20', '--s3': '#23292B',
    '--on-accent': '#172723', '--accent-c': '#1E342F', ...DARK_TEXT,
    '--text': '#E4F5EF', '--text2': '#A5B5B8', '--glass': 'rgba(25,30,32,.92)',
  }),
];

export const themePresetById = (id) => THEME_PRESETS.find((p) => p.id === id) || null;

/** Applies a preset (object or id) as inline CSS vars + data-theme/data-black/data-motion on `root`. Returns it, or null. */
export function applyThemePreset(presetOrId, root = globalThis.document?.documentElement) {
  const p = typeof presetOrId === 'string' ? themePresetById(presetOrId) : presetOrId;
  if (!p || !root) return null;
  for (const [k, v] of Object.entries(p.vars || {})) root.style.setProperty(k, v);
  root.dataset.theme = p.settings?.theme === 'light' ? 'light' : 'dark';
  root.dataset.black = p.settings?.pureBlack ? '1' : '0';
  root.dataset.motion = p.settings?.reduceMotion ? 'reduce' : '';
  return p;
}

// ---- voice search ---------------------------------------------------------------------------------------------------
/**
 * Starts speech recognition. Returns a controller { start, stop, abort, recognition, listening }
 * or null when the browser has no SpeechRecognition (Firefox, most non-Chromium browsers).
 * onResult(text, { isFinal, alternatives }) fires for interim and final results;
 * onError({ error, message }) fires on recognition errors (e.g. 'not-allowed', 'no-speech').
 */
export function voiceSearch({ lang, onResult, onError, onEnd } = {}) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!SR) return null;
  const rec = new SR();
  rec.lang = lang || globalThis.navigator?.language || 'en-IN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 3;
  const ctl = {
    recognition: rec,
    listening: false,
    start() {
      if (ctl.listening) return ctl;
      try { rec.start(); ctl.listening = true; } catch (e) { onError?.({ error: 'start-failed', message: String(e?.message || e) }); }
      return ctl;
    },
    stop() { try { rec.stop(); } catch { /* not running */ } return ctl; },
    abort() { try { rec.abort(); } catch { /* not running */ } return ctl; },
  };
  rec.onresult = (ev) => {
    const r = ev.results?.[ev.resultIndex] || ev.results?.[ev.results.length - 1];
    if (!r?.[0]) return;
    onResult?.(r[0].transcript.trim(), {
      isFinal: !!r.isFinal,
      alternatives: Array.from(r, (a) => a.transcript.trim()),
      confidence: r[0].confidence ?? null,
    });
  };
  rec.onerror = (ev) => { ctl.listening = false; onError?.({ error: ev.error || 'unknown', message: ev.message || ev.error || 'Speech recognition failed' }); };
  rec.onend = () => { ctl.listening = false; onEnd?.(); };
  return ctl.start();
}

// ---- local files ----------------------------------------------------------------------------------------------------
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm|mp4|3gp|amr|aif|aiff|wma)$/i;
const cleanTitle = (name) => String(name || '')
  .replace(/\.[a-z0-9]{2,5}$/i, '')            // extension
  .replace(/[_]+/g, ' ')
  .replace(/^\s*\d{1,3}\s*[-.)]\s*/, '')       // leading track number "01 - "
  .replace(/\s+/g, ' ')
  .trim() || 'Local file';
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

/**
 * Turns a FileList/array of Files into playable tracks. Non-audio files are skipped.
 * duration starts 0 and is filled in asynchronously once Audio metadata loads
 * (onDuration(track) is called then, if given — use it to re-render the row).
 * Tracks hold an object URL: call revokeLocalTrack(track) when discarding one for good.
 */
export function localFilesToTracks(fileList, { onDuration } = {}) {
  const files = Array.from(fileList || []).filter((f) => f && (String(f.type || '').startsWith('audio/') || AUDIO_EXT.test(f.name || '') || !f.type));
  return files.map((f) => {
    const localUrl = URL.createObjectURL(f);
    const track = {
      id: 'local:' + hash(`${f.name}|${f.size}|${f.lastModified || 0}`),
      kind: 'song', src: 'local',
      title: cleanTitle(f.name),
      artist: 'Local file',
      artists: [{ id: null, name: 'Local file' }],
      album: '', albumId: null, duration: 0, art: '', explicit: false,
      localUrl, fileName: f.name, size: f.size, type: f.type || '', lastModified: f.lastModified || 0,
    };
    try {
      const probe = new Audio();
      probe.preload = 'metadata';
      const done = () => { probe.removeAttribute('src'); try { probe.load(); } catch { /* ignore */ } };
      const timer = setTimeout(done, 10000);
      probe.onloadedmetadata = () => {
        clearTimeout(timer);
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          track.duration = Math.round(probe.duration);
          onDuration?.(track);
        }
        done();
      };
      probe.onerror = () => { clearTimeout(timer); done(); };
      probe.src = localUrl;
    } catch { /* no Audio in this environment: duration stays 0 */ }
    return track;
  });
}

export function revokeLocalTrack(track) {
  if (track?.localUrl) { try { URL.revokeObjectURL(track.localUrl); } catch { /* already gone */ } track.localUrl = ''; }
}

// ---- sharing --------------------------------------------------------------------------------------------------------
const artistOf = (t) => t?.artist || (t?.artists || []).map((a) => a?.name).filter(Boolean).join(', ') || '';
function trackUrl(t) {
  if (!t || t.src === 'local') return '';
  if (t.url || t.permalink) return t.url || t.permalink;
  const vid = t.videoId || (String(t.id || '').startsWith('yt:') ? String(t.id).slice(3) : '');
  if (vid) return 'https://music.youtube.com/watch?v=' + encodeURIComponent(vid);
  if (t.src === 'js' || String(t.id || '').startsWith('js:')) {
    return 'https://www.jiosaavn.com/search/' + encodeURIComponent([t.title, artistOf(t)].filter(Boolean).join(' '));
  }
  return '';
}
export const trackShareText = (t) => {
  const head = [t?.title || 'Song', artistOf(t)].filter(Boolean).join(' — ');
  const url = trackUrl(t);
  return url ? `${head}\n${url}` : head;
};

async function copyText(text) {
  if (globalThis.navigator?.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.select();
  try { if (!document.execCommand('copy')) throw new Error('copy failed'); } finally { ta.remove(); }
}

/**
 * Shares a track via the OS share sheet, falling back to copying "Title — Artist + link".
 * Resolves 'shared' | 'copied'. Rejects with AbortError if the user dismisses the share sheet
 * (nothing is copied then), and rejects if both share and clipboard are unavailable.
 */
export async function shareTrack(track) {
  const text = trackShareText(track);
  const url = trackUrl(track);
  if (globalThis.navigator?.share) {
    try {
      await navigator.share({ title: track?.title || 'UpZe', text: url ? text.replace('\n' + url, '') : text, ...(url ? { url } : {}) });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      /* share sheet unavailable/failed: fall through to clipboard */
    }
  }
  await copyText(text);
  return 'copied';
}

// ---- lyric card -----------------------------------------------------------------------------------------------------
const CARD_HUES = [258, 210, 330, 160, 24, 190, 282, 350];
function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= maxWidth || !line) line = next;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
  }
  return lines;
}
function loadArt(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 6000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); }; // e.g. CORS refused: card still renders without art
    if (!/^(data:|blob:)/.test(src)) img.crossOrigin = 'anonymous';
    img.src = src;
  });
}

/** Renders a 1080×1080 PNG lyric card. Artwork is drawn only if it loads CORS-clean; otherwise gradient + text. */
export async function lyricsCard({ line, title, artist, art, accent } = {}) {
  const S = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = S; canvas.height = S;
  const ctx = canvas.getContext('2d');
  const hue = CARD_HUES[parseInt(hash(String(title || line || 'upze')), 36) % CARD_HUES.length];
  const grad = ctx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, accent || `hsl(${hue} 55% 32%)`);
  grad.addColorStop(0.55, `hsl(${(hue + 40) % 360} 50% 18%)`);
  grad.addColorStop(1, '#0F0F12');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, S, S);
  for (const [x, y, r, a] of [[880, 140, 340, 0.16], [120, 940, 300, 0.12], [960, 860, 180, 0.10]]) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${hue} 80% 75% / ${a})`; ctx.fill();
  }

  const img = await loadArt(art);
  let textTop = 300;
  if (img) {
    try {
      const w = 300, x = (S - w) / 2, y = 110, r = 36;
      ctx.save();
      ctx.beginPath(); ctx.roundRect(x, y, w, w, r); ctx.clip();
      const scale = Math.max(w / img.naturalWidth, w / img.naturalHeight);
      const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (w - dh) / 2, dw, dh);
      ctx.restore();
      textTop = y + w + 70;
    } catch { /* tainted/undecodable art: gradient card instead */ }
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  ctx.font = '700 120px Inter, system-ui, sans-serif';
  ctx.fillText('“', S / 2, textTop + 40);

  const lyric = String(line || title || '').trim() || '♪';
  let size = 76, lines = [];
  for (; size >= 36; size -= 6) {
    ctx.font = `700 ${size}px Inter, system-ui, sans-serif`;
    lines = wrapLines(ctx, lyric, S - 200);
    if (lines.length <= 5 && lines.length * size * 1.28 <= 880 - textTop) break;
  }
  ctx.fillStyle = '#FFFFFF';
  const lh = size * 1.28;
  let y = textTop + 110 + lh / 2;
  for (const l of lines.slice(0, 6)) { ctx.fillText(l, S / 2, y); y += lh; }

  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.font = '600 40px Inter, system-ui, sans-serif';
  const titleLine = wrapLines(ctx, title || '', S - 240)[0] || '';
  if (titleLine) ctx.fillText(titleLine, S / 2, 950);
  ctx.fillStyle = 'rgba(255,255,255,.65)';
  ctx.font = '500 34px Inter, system-ui, sans-serif';
  const artistLine = wrapLines(ctx, artist || '', S - 240)[0] || '';
  if (artistLine) ctx.fillText(artistLine, S / 2, 1000);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.font = '700 30px Inter, system-ui, sans-serif';
  ctx.fillText('UpZe', 56, 84);

  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not render lyric card'))), 'image/png');
    } catch (e) { reject(e); }
  });
}

/**
 * Shares the lyric card as a PNG file when the browser supports file sharing, else downloads it.
 * Accepts the same options as lyricsCard(), or { blob, title }. Resolves 'shared' | 'downloaded'.
 */
export async function shareLyricsCard(opts = {}) {
  const blob = opts.blob || (await lyricsCard(opts));
  const name = (String(opts.title || 'upze-lyrics').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'upze-lyrics') + '.png';
  const file = new File([blob], name, { type: 'image/png' });
  if (globalThis.navigator?.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title: opts.title || 'UpZe lyrics', text: opts.line || '' });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      /* fall through to download */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

// ---- listening stats ------------------------------------------------------------------------------------------------
const num = (v) => (Number.isFinite(+v) ? +v : 0);
const entriesOf = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const trackOf = (e) => e?.t || e?.track || e || {};
const stampOf = (e) => num(e?.at ?? e?.last ?? e?.timestamp ?? e?.playedAt ?? e?.time);

/**
 * Summarises listening from plain data (no store import). Accepts the store/exportAll shape
 * { history: [{...track, at}], stats: { tracks: {id: {t, plays, likes, last}}, artists: {key: {name, id, art, score}} },
 *   liked: [...], settings } and degrades gracefully when parts are missing
 * (e.g. { history } alone, or a bare history array).
 * totalSeconds is an estimate: plays × track duration (full plays assumed).
 * timeOfDay buckets history timestamps: morning 05–12, afternoon 12–17, evening 17–22, night 22–05.
 * streakDays counts consecutive local days with a play, ending today (or yesterday if today has none yet).
 */
export function computeStats(state = {}) {
  const root = Array.isArray(state) ? { history: state } : (state || {});
  const history = entriesOf(root.history);
  const stats = root.stats && typeof root.stats === 'object' ? root.stats : root;
  const liked = entriesOf(root.liked);

  // Per-song plays: prefer stats.tracks (true play counts); fall back to counting history rows.
  const byId = new Map();
  const addSong = (track, plays, likes, last) => {
    if (!track?.id && !track?.title) return;
    const key = track.id || track.title;
    const { at, ...leanTrack } = track;
    const cur = byId.get(key) || { ...leanTrack, plays: 0, likes: 0, last: 0 };
    cur.plays += plays; cur.likes += likes; cur.last = Math.max(cur.last, last || 0);
    if (!cur.duration && track.duration) cur.duration = track.duration;
    byId.set(key, cur);
  };
  const statTracks = entriesOf(stats.tracks);
  if (statTracks.length) {
    for (const s of statTracks) addSong(trackOf(s), num(s?.plays), num(s?.likes), stampOf(s));
  } else {
    for (const h of history) addSong(trackOf(h), 1, 0, stampOf(h));
  }
  const songs = [...byId.values()];
  const totalPlays = songs.reduce((a, s) => a + s.plays, 0);
  const totalSeconds = Math.round(songs.reduce((a, s) => a + s.plays * num(s.duration), 0));
  const topSongs = [...songs].sort((a, b) => b.plays - a.plays || b.last - a.last).slice(0, 10);

  // Artists: prefer stats.artists scores (plays + 4× likes, as store.bump weights them).
  let topArtists = entriesOf(stats.artists)
    .filter((a) => a?.name)
    .map((a) => ({ name: a.name, id: a.id ?? null, art: a.art || '', score: num(a.score) }));
  if (!topArtists.length) {
    const byName = new Map();
    for (const s of songs) {
      const names = (s.artists?.length ? s.artists : [{ name: (s.artist || '').split(',')[0] }]).filter((a) => a?.name);
      for (const a of names) {
        const key = a.name.toLowerCase();
        const cur = byName.get(key) || { name: a.name, id: a.id ?? null, art: s.art || '', score: 0 };
        cur.score += s.plays + 4 * s.likes;
        if (!cur.art && s.art) cur.art = s.art;
        byName.set(key, cur);
      }
    }
    topArtists = [...byName.values()];
  }
  topArtists = topArtists.sort((a, b) => b.score - a.score).slice(0, 10);

  // When listening happens + streak: history timestamps, topped up with each song's last-played stamp.
  const stamps = [...new Set([...history.map(stampOf), ...songs.map((s) => s.last)])].filter((t) => t > 0);
  const timeOfDay = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  const days = new Set();
  for (const t of stamps) {
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) continue;
    const h = d.getHours();
    timeOfDay[h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night']++;
    days.add(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
  }
  let streakDays = 0;
  if (days.size) {
    const now = new Date();
    let day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5;
    if (!days.has(day)) day -= 1; // today still in progress: streak can end yesterday
    while (days.has(day)) { streakDays++; day -= 1; }
  }

  const since = Date.now() - 30 * 864e5;
  const onRepeat = songs
    .filter((s) => s.plays >= 2 && s.last >= since)
    .sort((a, b) => b.plays - a.plays || b.last - a.last)
    .slice(0, 5);

  return {
    totalPlays,
    totalSeconds,
    topSongs,
    topArtists,
    streakDays,
    timeOfDay,
    onRepeat,
    likedCount: liked.length,
    uniqueSongs: songs.length,
  };
}
