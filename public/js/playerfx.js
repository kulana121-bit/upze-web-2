// playerfx.js — player extras: SponsorBlock skipping, a light canvas
// visualizer, and a cancelable volume crossfade. No dependencies, no imports.
//
// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
// SponsorBlock
//   SB_CATEGORIES                      default category list (frozen array)
//   fetchSegments(videoId, opts?)     -> Promise<[{ start, end, category }]>
//       opts: { categories?, signal?, timeoutMs? = 8000, force? = false }
//       Sorted by start; [] on 404 / any error (never rejects). Results
//       (including a 404's []) are cached per videoId; a transient network
//       error is NOT cached, so a later call retries. Concurrent calls for
//       the same video share one request. Pass force:true to refetch.
//   segmentAt(segments, t)            -> the segment containing t
//       (start <= t < end), or null. Typical skip loop:
//         const seg = segmentAt(segs, audio.currentTime);
//         if (seg) audio.currentTime = seg.end;
//   clearSegmentCache()               drop all cached segments.
//
// Visualizer
//   const viz = new Visualizer(canvas, { bars? = 32 (max 48), color? });
//   viz.attach(analyserNode)          AnalyserNode from the player's graph;
//                                     attach(null) detaches (draws idle bars)
//   viz.setColor(cssColor)            accent colour for the bars
//   viz.start() / viz.stop()          rAF loop; idempotent. Pauses itself
//                                     while document.hidden, resumes on
//                                     return if it was running.
//   viz.destroy()                     stop + remove listeners/observers
//   Canvas is sized to its CSS box (ResizeObserver, DPR capped at 2), so
//   give the canvas a CSS width/height; no width/height attrs needed.
//
// Crossfade
//   const fade = fadeVolumes(elOut, elIn, seconds, { targetOut?, targetIn? });
//   fade.promise  -> resolves { completed, cancelled } (never rejects)
//   fade.cancel() -> stop now, leaving both volumes where they are;
//                    promise resolves { completed: false, cancelled: true }
//   The returned object is also thenable, so `await fadeVolumes(...)` works
//   when you don't need cancel. Either element may be null (fade one side
//   only). Defaults: targetOut = 0, targetIn = 1 — pass targetIn as the
//   user's volume when it isn't 1. Start volumes are read at call time, so
//   set elIn.volume = 0 before calling for a true crossfade. Equal-power
//   curve (cos out / sin in). Driven by a 40 ms interval + timestamps, not
//   rAF, so it still finishes while the tab is hidden (rAF would stall).
//   `crossfade` is exported as an alias.
// ---------------------------------------------------------------------------

/* ------------------------------- SponsorBlock ------------------------------ */

export const SB_CATEGORIES = Object.freeze([
  'sponsor', 'intro', 'outro', 'selfpromo', 'interaction', 'music_offtopic',
]);

const SB_API = 'https://sponsor.ajay.app/api/skipSegments';
const SB_CACHE_MAX = 100;
const _sbCache = new Map();    // videoId -> segments[] (404 caches as [])
const _sbInflight = new Map(); // videoId -> Promise<segments[]>

export function clearSegmentCache() { _sbCache.clear(); }

export function fetchSegments(videoId, opts = {}) {
  const id = String(videoId ?? '').trim();
  if (!id) return Promise.resolve([]);
  if (!opts.force && _sbCache.has(id)) return Promise.resolve(_sbCache.get(id));
  if (!opts.force && _sbInflight.has(id)) return _sbInflight.get(id);

  const categories = Array.isArray(opts.categories) && opts.categories.length
    ? opts.categories : SB_CATEGORIES;
  const url = SB_API + '?videoID=' + encodeURIComponent(id)
    + '&categories=' + encodeURIComponent(JSON.stringify(categories));

  const p = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 8000);
    const onAbort = () => ctl.abort();
    if (opts.signal) {
      if (opts.signal.aborted) ctl.abort();
      else opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
      if (r.status === 404) { cacheSegments(id, []); return []; } // no segments — cache it
      if (!r.ok) return [];                                       // transient — don't cache
      const data = await r.json();
      const segs = normalizeSegments(data);
      cacheSegments(id, segs);
      return segs;
    } catch {
      return []; // network error / timeout / caller abort — don't cache
    } finally {
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
      _sbInflight.delete(id);
    }
  })();

  _sbInflight.set(id, p);
  return p;
}

function cacheSegments(id, segs) {
  _sbCache.delete(id);
  _sbCache.set(id, segs);
  while (_sbCache.size > SB_CACHE_MAX) _sbCache.delete(_sbCache.keys().next().value);
}

// API shape: [{ segment: [start, end], category, ... }, ...]
function normalizeSegments(data) {
  if (!Array.isArray(data)) return [];
  const out = [];
  for (const item of data) {
    const seg = item?.segment;
    if (!Array.isArray(seg)) continue;
    const start = Number(seg[0]);
    const end = Number(seg[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    out.push({ start, end, category: String(item.category ?? '') });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

export function segmentAt(segments, t) {
  if (!Array.isArray(segments) || !Number.isFinite(t)) return null;
  for (const seg of segments) {
    if (t >= seg.start && t < seg.end) return seg;
    if (seg.start > t) break; // sorted by start (fetchSegments guarantees it)
  }
  return null;
}

/* ------------------------------- Visualizer -------------------------------- */

const VIZ_MAX_BARS = 48;

export class Visualizer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas ?? null;
    this.ctx = this.canvas?.getContext?.('2d') ?? null;
    this.bars = Math.max(4, Math.min(VIZ_MAX_BARS, Math.round(opts.bars ?? 32) || 32));
    this.color = opts.color || opts.accent || '#8b9cf9';
    this.analyser = null;
    this._data = null;                       // Uint8Array, sized on attach
    this._levels = new Float32Array(this.bars); // smoothed bar heights 0..1
    this._raf = 0;
    this._running = false;                   // start()ed and not stop()ed
    this._w = 0;
    this._h = 0;
    this._destroyed = false;

    this._onVisibility = () => {
      if (document.hidden) this._pauseLoop();
      else if (this._running) this._resumeLoop();
    };
    this._onResize = () => this._resize();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibility);
    }
    if (typeof ResizeObserver !== 'undefined' && this.canvas) {
      this._ro = new ResizeObserver(this._onResize);
      this._ro.observe(this.canvas);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize);
    }
    this._resize();
  }

  attach(analyser) {
    this.analyser = analyser ?? null;
    this._data = this.analyser ? new Uint8Array(this.analyser.frequencyBinCount) : null;
    return this;
  }

  setColor(color) {
    if (color) this.color = String(color);
    return this;
  }

  start() {
    if (this._destroyed || !this.ctx) return this;
    this._running = true;
    this._resize();
    if (typeof document === 'undefined' || !document.hidden) this._resumeLoop();
    return this;
  }

  stop() {
    this._running = false;
    this._pauseLoop();
    this._levels.fill(0);
    this._draw(); // leave a clean idle frame, not a frozen mid-song one
    return this;
  }

  destroy() {
    this._running = false;
    this._pauseLoop();
    this._destroyed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibility);
    }
    this._ro?.disconnect();
    if (typeof window !== 'undefined') window.removeEventListener('resize', this._onResize);
    this.analyser = null;
    this._data = null;
  }

  _resumeLoop() {
    if (this._raf || this._destroyed) return;
    const tick = () => {
      this._raf = 0;
      if (!this._running || (typeof document !== 'undefined' && document.hidden)) return;
      this._draw();
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _pauseLoop() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  _resize() {
    if (!this.canvas) return;
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const w = Math.round((this.canvas.clientWidth || 0) * dpr);
    const h = Math.round((this.canvas.clientHeight || 0) * dpr);
    if (w > 0 && h > 0 && (w !== this.canvas.width || h !== this.canvas.height)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this._w = this.canvas.width;
    this._h = this.canvas.height;
  }

  _draw() {
    const { ctx, _w: w, _h: h } = this;
    if (!ctx || !w || !h) return;
    ctx.clearRect(0, 0, w, h);

    if (this.analyser && this._data) {
      this.analyser.getByteFrequencyData(this._data);
      // Map bars onto the lower ~70% of bins with exponential spacing —
      // linear mapping would waste most bars on near-silent treble.
      const usable = Math.max(this.bars, Math.floor(this._data.length * 0.7));
      for (let i = 0; i < this.bars; i++) {
        const lo = Math.floor(Math.pow(i / this.bars, 1.6) * usable);
        const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / this.bars, 1.6) * usable));
        let peak = 0;
        for (let j = lo; j < hi && j < this._data.length; j++) {
          if (this._data[j] > peak) peak = this._data[j];
        }
        const level = peak / 255;
        // Fast attack, slow decay — bars jump up, fall gently.
        this._levels[i] = level > this._levels[i]
          ? level
          : Math.max(level, this._levels[i] * 0.88);
      }
    } else {
      this._levels.fill(0);
    }

    const gap = Math.max(1, Math.round(w / this.bars * 0.3));
    const barW = Math.max(1, (w - gap * (this.bars - 1)) / this.bars);
    const minH = Math.max(2, h * 0.03);
    ctx.fillStyle = this.color;
    for (let i = 0; i < this.bars; i++) {
      const barH = Math.max(minH, this._levels[i] * h);
      ctx.fillRect(i * (barW + gap), h - barH, barW, barH);
    }
  }
}

/* -------------------------------- Crossfade -------------------------------- */

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

function setVolume(el, v) {
  if (!el) return;
  try { el.volume = clamp01(v); } catch { /* read-only volume (some mobile Safari) */ }
}

export function fadeVolumes(elOut, elIn, seconds, opts = {}) {
  const targetOut = clamp01(opts.targetOut ?? 0);
  const targetIn = clamp01(opts.targetIn ?? 1);
  const fromOut = elOut ? clamp01(elOut.volume) : targetOut;
  const fromIn = elIn ? clamp01(elIn.volume) : targetIn;
  const durationMs = Math.max(0, (Number(seconds) || 0) * 1000);

  let timer = 0;
  let settled = false;
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });

  const finish = (completed) => {
    if (settled) return;
    settled = true;
    if (timer) clearInterval(timer);
    timer = 0;
    if (completed) { setVolume(elOut, targetOut); setVolume(elIn, targetIn); }
    resolvePromise({ completed, cancelled: !completed });
  };

  const cancel = () => finish(false);

  if (durationMs === 0 || (!elOut && !elIn)) {
    finish(true);
  } else {
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / durationMs);
      const angle = p * Math.PI / 2;
      // Equal-power: out follows cos, in follows sin, each between its own
      // start and target — constant perceived loudness through the middle.
      setVolume(elOut, targetOut + (fromOut - targetOut) * Math.cos(angle));
      setVolume(elIn, fromIn + (targetIn - fromIn) * Math.sin(angle));
      if (p >= 1) finish(true);
    };
    step(); // apply the starting frame now, not 40 ms from now
    if (!settled) timer = setInterval(step, 40);
  }

  // Thenable, so both `await fadeVolumes(...)` and
  // `const f = fadeVolumes(...); f.cancel(); await f.promise;` work.
  return {
    promise,
    cancel,
    then: (onFulfilled, onRejected) => promise.then(onFulfilled, onRejected),
    catch: (onRejected) => promise.catch(onRejected),
  };
}

export const crossfade = fadeVolumes;
