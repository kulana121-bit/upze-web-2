#!/usr/bin/env node
// UpZe Web: a tiny local server (Node 18+, no dependencies).
//  - serves the web app from ./public
//  - answers /api/* with YouTube Music and JioSaavn *catalogue* data (search, home, albums, artists, playlists)
//
// Why a server at all: music.youtube.com and jiosaavn.com don't send CORS headers, so no web page can read them
// directly. This server runs on YOUR machine and talks only to those two sites. Audio never passes through it:
// YouTube plays in YouTube's official embedded player, JioSaavn plays straight from its own saavncdn.com CDN.
// No NetEase / third-party proxy, no accounts, no tracking, nothing stored on disk.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const yt = require('./lib/yt');
const js = require('./lib/saavn');

const PORT = Number(process.env.PORT || 8787);
// Only this computer can reach it unless you set HOST=0.0.0.0 (e.g. to open UpZe from your phone on the same Wi-Fi).
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');

// ---- small in-memory cache: same query within a few minutes costs nothing -------------------------------------------
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await fn();
  cache.set(key, { value, until: Date.now() + ttlMs });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}
const MIN = 60_000;

// ---- matching across sources (the app's Routing.kt idea: title + artist + duration, with remix/live guards) ----------
const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/feat\.?.*$|ft\.?.*$/g, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const GUARD = /\b(remix|live|cover|karaoke|instrumental|slowed|reverb|lofi|lo-fi|sped up|8d)\b/i;
function score(want, got) {
  const wt = norm(want.title); const gt = norm(got.title);
  if (!wt || !gt) return 0;
  let s = 0;
  if (wt === gt) s += 50; else if (gt.includes(wt) || wt.includes(gt)) s += 30; else return 0;
  const wa = norm(want.artist).split(' ').filter(Boolean); const ga = norm(got.artist);
  if (wa.length && wa.some((w) => w.length > 2 && ga.includes(w))) s += 30;
  if (GUARD.test(want.title) !== GUARD.test(got.title)) s -= 40;
  if (want.duration && got.duration) { const d = Math.abs(want.duration - got.duration); s += d <= 3 ? 20 : d <= 10 ? 10 : d > 30 ? -30 : 0; }
  return s;
}
async function match(want, target, opts) {
  const q = `${want.title} ${String(want.artist || '').split(',')[0]}`.trim();
  const list = target === 'js' ? (await js.search(q, 10, opts.lang)).songs : (await yt.search(q, opts)).songs;
  const best = list.map((t) => ({ t, s: score(want, t) })).sort((a, b) => b.s - a.s)[0];
  return best && best.s >= 60 ? best.t : null;
}

// ---- API ---------------------------------------------------------------------------------------------------------------
function opts(u) {
  const gl = (u.searchParams.get('gl') || 'IN').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'IN';
  const lang = (u.searchParams.get('lang') || 'hindi,english').toLowerCase().replace(/[^a-z,]/g, '').slice(0, 120);
  return { gl, hl: 'en', lang };
}
const str = (u, k, max = 200) => (u.searchParams.get(k) || '').slice(0, max);

async function api(u) {
  const o = opts(u);
  const route = u.pathname.slice(5);
  switch (route) {
    case 'search': {
      const q = str(u, 'q').trim();
      if (!q) return { songs: [] };
      const src = str(u, 'src') || 'all';
      const key = `s:${src}:${o.gl}:${o.lang}:${q.toLowerCase()}`;
      return cached(key, 10 * MIN, async () => {
        const [a, b] = await Promise.allSettled([
          src === 'js' ? null : yt.search(q, o),
          src === 'yt' ? null : js.search(q, 25, o.lang),
        ]);
        const y = a.status === 'fulfilled' && a.value ? a.value : null;
        const j = b.status === 'fulfilled' && b.value ? b.value : null;
        if (!y && !j) throw new Error('Both sources failed. Check your internet connection.');
        return { yt: y, js: j, errors: [a, b].filter((r) => r.status === 'rejected').map((r) => r.reason.message) };
      });
    }
    case 'suggest': {
      const q = str(u, 'q', 100).trim();
      if (!q) return [];
      return cached(`sg:${q.toLowerCase()}`, 30 * MIN, () => yt.suggest(q, o).catch(() => []));
    }
    case 'home': {
      const src = str(u, 'src') || 'yt';
      if (src === 'js') return cached(`h:js:${o.lang}`, 20 * MIN, () => js.home(o.lang));
      return cached(`h:yt:${o.gl}`, 20 * MIN, () => yt.feed('FEmusic_home', null, o, 3));
    }
    case 'explore': {
      return cached(`ex:${o.gl}:${o.lang}`, 30 * MIN, async () => {
        const [ex, ch, jh] = await Promise.allSettled([yt.feed('FEmusic_explore', null, o, 0), yt.feed('FEmusic_charts', null, o, 0), js.home(o.lang)]);
        const val = (r) => (r.status === 'fulfilled' ? r.value : { shelves: [], moods: [] });
        return { explore: val(ex), charts: val(ch), saavn: val(jh) };
      });
    }
    case 'page': {
      const id = str(u, 'id', 300);
      return cached(`p:${o.gl}:${o.lang}:${id}`, 15 * MIN, () => openPage(id, o));
    }
    case 'next': {
      const id = str(u, 'id', 40);
      return cached(`n:${id}`, 15 * MIN, async () => {
        if (id.startsWith('yt:')) return yt.next(id.slice(3), o);
        if (id.startsWith('js:')) return { tracks: await js.radio(id.slice(3)) };
        throw new Error('bad id');
      });
    }
    case 'stream': {
      const id = str(u, 'id', 40);
      if (!id.startsWith('js:') || !js.ID.test(id.slice(3))) throw new Error('bad id');
      return cached(`st:${id}:${str(u, 'q', 8)}`, 60 * MIN, () => js.stream(id.slice(3), str(u, 'q', 8) || 'high'));
    }
    case 'match': {
      const want = { title: str(u, 'title'), artist: str(u, 'artist'), duration: Number(str(u, 'duration', 6)) || 0 };
      const target = str(u, 'to') === 'yt' ? 'yt' : 'js';
      if (!want.title) throw new Error('title needed');
      return cached(`m:${target}:${JSON.stringify(want)}`, 60 * MIN, async () => ({ track: await match(want, target, o) }));
    }
    case 'health':
      return { ok: true, sources: ['YouTube Music', 'JioSaavn'] };
    default: {
      const e = new Error('Not found'); e.status = 404; throw e;
    }
  }
}

async function openPage(id, o) {
  if (id.startsWith('js:al:')) return js.album(id.slice(6));
  if (id.startsWith('js:pl:')) return js.playlist(id.slice(6));
  if (id.startsWith('js:ar:')) return js.artist(id.slice(6));
  if (id.startsWith('yt:')) {
    const [browseId, params] = id.slice(3).split('|');
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(browseId)) throw new Error('bad id');
    if (browseId.startsWith('FEmusic_') || params) {
      const f = await yt.feed(browseId, params || null, o, 1);
      const isMood = browseId === 'FEmusic_moods_and_genres_category';
      return { id, kind: 'page', title: '', shelves: f.shelves, moods: isMood ? [] : f.moods, tracks: [] };
    }
    return yt.page(browseId, null, o);
  }
  throw new Error('bad id');
}

// ---- static files -------------------------------------------------------------------------------------------------------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2',
};
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "img-src 'self' data: blob: https://*.ytimg.com https://*.googleusercontent.com https://*.ggpht.com https://*.saavncdn.com https://www.jiosaavn.com",
    "media-src 'self' blob: https://*.saavncdn.com https://www.jiosaavn.com",
    "connect-src 'self' https://lrclib.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  ].join('; '),
};

function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // Unknown paths fall back to the app shell (client-side routes like /album/...).
      if (path.extname(file)) { res.writeHead(404, SECURITY); return res.end('Not found'); }
      return sendFile(res, path.join(PUBLIC, 'index.html'));
    }
    const ext = path.extname(file);
    res.writeHead(200, {
      ...SECURITY,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (u.pathname.startsWith('/api/')) {
    if (req.method !== 'GET') { res.writeHead(405, SECURITY); return res.end(); }
    try {
      const body = JSON.stringify(await api(u));
      res.writeHead(200, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (e) {
      res.writeHead(e.status || 502, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e.message || 'Something went wrong' }));
    }
    return;
  }
  const safe = path.normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUBLIC, safe === '/' ? 'index.html' : safe);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403, SECURITY); return res.end(); }
  sendFile(res, file);
});

server.listen(PORT, HOST, () => {
  const where = HOST === '0.0.0.0' ? `http://<this-computer's-IP>:${PORT}` : `http://localhost:${PORT}`;
  console.log(`\n  UpZe Web is running → ${where}\n  (Ctrl+C to stop)\n`);
});
