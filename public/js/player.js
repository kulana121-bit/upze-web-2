// The playback engine: one queue, two backends.
//  - JioSaavn songs: an <audio> element on the signed saavncdn.com URL, through a Web Audio graph for EQ / bass /
//    volume levelling (saavncdn allows CORS, so the graph hears the audio).
//  - YouTube Music songs: direct audio stream in a plain <audio> element (background play).
//    The official embedded iframe player is NOT used anywhere — it stops in background.
// Like the app's router (Routing.kt), a song that can't play on its source fails over to a match on the other one.
import * as api from './api.js?v=19';
import { settings, setSetting, addHistory, recordStart, saveSession, loadSession, lean, statsList, likedList, historyList, blockedData } from './store.js?v=19';
import * as L from './logic.js?v=19';
import { downloadUrl } from './downloads.js?v=19';
import { fetchSegments, segmentAt, fadeVolumes } from './playerfx.js?v=19';

const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Bass reducer': [-6, -5, -4, -2, 0, 0, 0, 0, 0, 0],
  'Treble boost': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2],
  Rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4],
  'Hip-hop': [5, 4, 1, 2, -1, -1, 1, 0, 2, 3],
  Electronic: [4, 3, 1, 0, -2, 1, 0, 1, 3, 4],
  Classical: [3, 2, 1, 0, 0, 0, -1, -1, 2, 3],
  Acoustic: [3, 2, 1, 1, 2, 2, 3, 3, 2, 1],
  Late_night: [2, 2, 1, 0, -1, -1, 0, 0, -2, -3],
};

class Player extends EventTarget {
  constructor() {
    super();
    this.queue = []; this.index = -1; this.repeat = 'off'; this.shuffle = false;
    this.playing = false; this.buffering = false; this.error = null; this.via = null;
    this.sleep = null; this.context = null; this._seq = 0; this._counted = null;
    this._guard = new L.ErrorSkipGuard(5); this._seedsUsed = new Set(); this._startedFor = null;
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    // Plain element for YouTube audio streams: no CORS on googlevideo, so it must NOT go
    // through the EQ graph (that would silence it). A plain <audio> + MediaSession is
    // what gives background / screen-off playback.
    this.ytAudio = new Audio();
    this.ytAudio.preload = 'auto';
    this.spare = new Audio(); this.spare.preload = 'auto'; // crossfade-in / gapless deck
    document.body?.append(this.audio, this.ytAudio, this.spare);
    this.audio.style.display = this.ytAudio.style.display = this.spare.style.display = 'none';
    this._sb = []; this._sbFor = null; this._sbSkipped = new Set(); this._xfade = null; this._xfadeFor = null; this._spareFor = null;
    this.videoMode = settings.videoSongMode === 'VIDEO';
    this.videoEl = null; this.videoRenditions = []; this.videoHeight = 0; this._videoFor = null;
    this.backend = null; // 'audio' | 'ytaudio'
    this._wireAudio();
    this._restore();
    setInterval(() => this._persist(), 5000);
    window.addEventListener('pagehide', () => this._persist());
    document.addEventListener('visibilitychange', () => {
      // Screen off / tab hidden: make sure the audio element + media session stay alive.
      if (document.hidden && this.playing) {
        this._media(); this._mediaState();
        const el = this.backend ? this._el : null;
        if (el && el.paused && !el.ended) el.play().catch(() => {});
        this._ctx?.resume?.();
      }
    });
  }

  get current() { return this.queue[this.index] || null; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ---- time ------------------------------------------------------------------------------------------------------------
  get _el() { return this.backend === 'ytaudio' ? this.ytAudio : this.backend === 'spare' ? this.spare : this.audio; }
  get position() {
    if (!this.backend) return this._resumeAt || 0;
    return this._el.currentTime || 0;
  }
  get duration() {
    const d = this._el.duration;
    return Number.isFinite(d) && d > 0 ? d : this.current?.duration || 0;
  }
  get buffered() {
    const el = this._el;
    const b = el.buffered; return b.length ? b.end(b.length - 1) : 0;
  }

  // ---- queue -------------------------------------------------------------------------------------------------------------
  playList(tracks, start = 0, { shuffle = false, context = null } = {}) {
    const list = tracks.filter((t) => t && (t.kind === 'song' || t.kind === 'video' || !t.kind)).map(lean);
    if (!list.length) return;
    this.context = context;
    if (shuffle) {
      const first = list.splice(Math.floor(Math.random() * list.length), 1)[0];
      list.sort(() => Math.random() - 0.5); list.unshift(first); start = 0;
    }
    this.shuffle = shuffle; this._seedsUsed = new Set();
    this.queue = list; this.index = Math.min(start, list.length - 1);
    this.emit('queue'); this.load(true);
  }
  playTrack(t, context) {
    // One song: play it, then keep going with what fits after it (Infinite play / its source's radio).
    this.playList([t], 0, { context });
  }
  playNext(tracks) {
    const list = [].concat(tracks).map(lean);
    if (this.index < 0) return this.playList(list);
    this.queue.splice(this.index + 1, 0, ...list.filter((t) => t.id !== this.current?.id));
    this.emit('queue');
  }
  addToQueue(tracks) {
    const list = [].concat(tracks).map(lean);
    if (this.index < 0) return this.playList(list);
    this.queue.push(...list); this.emit('queue');
  }
  jump(i) { if (i >= 0 && i < this.queue.length) { this.index = i; this.emit('queue'); this.load(true); } }
  remove(i) {
    if (i === this.index) { this.queue.splice(i, 1); if (this.index >= this.queue.length) this.index = this.queue.length - 1; this.emit('queue'); if (this.current) this.load(this.playing); else this.stop(); return; }
    this.queue.splice(i, 1); if (i < this.index) this.index--; this.emit('queue');
  }
  move(from, to) {
    if (from === to) return;
    const [t] = this.queue.splice(from, 1); this.queue.splice(to, 0, t);
    if (this.index === from) this.index = to;
    else if (from < this.index && to >= this.index) this.index--;
    else if (from > this.index && to <= this.index) this.index++;
    this.emit('queue');
  }
  clearUpcoming() { this.queue = this.queue.slice(0, this.index + 1); this.emit('queue'); }
  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.shuffle && this.index >= 0) {
      const rest = this.queue.slice(this.index + 1).sort(() => Math.random() - 0.5);
      this.queue = [...this.queue.slice(0, this.index + 1), ...rest];
    }
    this.emit('queue'); this.emit('state');
  }
  cycleRepeat() { this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off'; this.emit('state'); }

  // ---- transport ------------------------------------------------------------------------------------------------------
  async load(autoplay = true, startAt = 0) {
    const t = this.current; if (!t) return;
    const seq = ++this._seq;
    this._xfade?.cancel(); this._xfade = null; this._xfadeFor = null;
    if (this.backend !== 'spare') this.spare.pause();
    this._sb = []; this._sbFor = null; this._sbSkipped = new Set();
    this.error = null; this.buffering = true; this.via = null; this._counted = null;
    if (this._startedFor !== t.id + ':' + this.index) { this._startedFor = t.id + ':' + this.index; if (autoplay) recordStart(t); }
    this.emit('track'); this.emit('state');
    // Video resolves IN PARALLEL with audio, not after it — waiting for the song
    // to start before even asking for the picture was most of the video delay.
    if (this.videoMode) this._loadVideo();
    try {
      const offline = t.src === 'local' && t.localUrl ? t.localUrl : await downloadUrl(t.id).catch(() => null);
      if (seq !== this._seq) return;
      if (offline) { await this._playDirect(offline, autoplay, startAt, seq); this.via = t.src === 'local' ? 'Local file' : 'Downloaded · offline'; }
      else if (t.src === 'local') throw new Error('Local file needs picking again after reload');
      else if (t.src === 'js') {
        try { await this._playSaavn(t, autoplay, startAt, seq); } catch (e) {
          if (seq !== this._seq) return;
          const alt = await api.match(t, 'yt').then((r) => r.track).catch(() => null);
          if (!alt || seq !== this._seq) throw e;
          await this._playYt(alt.videoId, autoplay, startAt, seq); this.via = 'YouTube Music (fallback)';
        }
      } else {
        let done = false;
        if (settings.ytViaSaavn) {
          const alt = await Promise.race([api.match(t, 'js').then((r) => r.track).catch(() => null), new Promise((r) => setTimeout(() => r(null), 3000))]);
          if (alt && seq === this._seq) { try { await this._playSaavn(alt, autoplay, startAt, seq); this.via = 'JioSaavn match'; done = true; } catch { /* fall back to YouTube */ } }
        }
        if (!done && seq === this._seq) await this._playYt(t.videoId, autoplay, startAt, seq);
      }
    } catch (e) {
      if (seq !== this._seq) return;
      this.buffering = false; this.playing = false; this.error = e.message || "Couldn't play this song";
      this.emit('state'); this.emit('error', this.error);
      // Skip on after a moment, like the app does for an unplayable queue item — but never race through a dead
      // network: ErrorSkipGuard allows 5 hops in a row until a later song really plays for 3 s.
      if (this._guard.allow()) setTimeout(() => { if (seq === this._seq && this.index < this.queue.length - 1) { this._guard.record(); this.next(); } }, 2500);
      else this.emit('toast', "Several songs couldn't play. Check your connection, then press play.");
    }
    this._loadSponsorBlock();
    this._media();
    this._persist();
    this._prepareNext();
  }

  /** Infinite play + fast next: top the queue up BEFORE it runs out, and warm the next stream. */
  _prepareNext() {
    if (settings.infinite && this.queue.length - 1 - this.index <= 2 && !this._extending) {
      this._extending = true;
      this._extend().catch(() => {}).finally(() => { this._extending = false; this._preloadNext(); });
    } else this._preloadNext();
  }
  async _nextUrl(n) {
    if (!n) return null;
    if (n.src === 'local' && n.localUrl) return n.localUrl;
    const dl = await downloadUrl(n.id).catch(() => null);
    if (dl) return dl;
    if (n.src === 'yt' && n.videoId) return (await api.ytStream(n.videoId).catch(() => null))?.url || null;
    if (n.urls?.some((u) => u?.url)) return [...n.urls].filter((u) => u?.url).sort((a, b) => b.q - a.q)[0].url;
    if (n.src === 'js') return (await api.stream(n.id).catch(() => null))?.url || null;
    return null;
  }
  _preloadNext() {
    const n = this.queue[this.index + 1];
    if (!n) return;
    // Warm next song's video streams too, so Song|Video is instant on track change.
    if (this.videoMode && n.videoId) api.prefetchYt(n.videoId);
    if (this.backend === 'spare' || this._xfade) return;
    if (this._spareFor === n.id) return;
    this._nextUrl(n).then((url) => {
      if (!url || this.queue[this.index + 1]?.id !== n.id || this._xfade) return;
      this._spareFor = n.id;
      // crossOrigin must be set BEFORE src, and only for CORS-safe streams —
      // on googlevideo it would make the preload fail outright.
      if (this._corsSafe(url, n)) this.spare.crossOrigin = 'anonymous';
      else this.spare.removeAttribute('crossorigin');
      this.spare.src = url; this.spare.load();
    }).catch(() => {});
  }
  /** Adopt the preloaded spare deck as the player for queue[index] (gapless / crossfade-in). */
  _adoptSpare() {
    this.audio.pause(); this.ytAudio.pause();
    this.backend = 'spare'; this._spareFor = null; this._counted = null;
    const cur = this.current; if (cur) { this._startedFor = cur.id + ':' + this.index; recordStart(cur); }
    this.spare.playbackRate = settings.speed;
    this.via = this.current?.src === 'local' ? 'Local file' : this.current?.src === 'yt' ? 'YouTube Music' : 'JioSaavn';
    this.emit('track'); this.emit('state'); this._loadSponsorBlock(); this._media(); this._persist(); this._prepareNext();
    if (this.videoMode) this._loadVideo();
    // EQ/visualizer on + CORS-safe song: move to the graph deck (see _handoverSpare).
    // Callers must check backend before play()ing the spare — it may have moved.
    if (this._graphWanted()) this._handoverSpare();
  }
  _maybeCrossfade() {
    const xf = Number(settings.crossfade) || 0;
    if (!xf || !this.playing || this._xfade || this.repeat === 'one' || this.backend === 'spare') return;
    const d = this.duration; const remain = d - this.position;
    const n = this.queue[this.index + 1];
    if (!n || !d || d < xf * 3 || remain > xf || remain <= 0.2 || this._xfadeFor === this.current.id) return;
    if (this._spareFor !== n.id || !this.spare.src) { this._preloadNext(); return; }
    this._xfadeFor = this.current.id;
    const outEl = this._el; const outIndex = this.index;
    this.spare.volume = 0; this.spare.currentTime = 0;
    this.spare.play().then(() => {
      this._xfade = fadeVolumes(outEl, this.spare, Math.max(0.5, remain), { targetOut: 0, targetIn: settings.volume });
      this._xfade.promise.then(({ completed }) => {
        this._xfade = null;
        if (!completed || this.index !== outIndex) return;
        this.index++; this.emit('queue'); this._adoptSpare();
        outEl.volume = settings.volume;
      });
    }).catch(() => { this._xfadeFor = null; });
  }

  async _playSaavn(t, autoplay, startAt, seq) {
    const id = t.id.startsWith('js:') ? t.id : null;
    if (!id) throw new Error('No JioSaavn id');
    // Fast path: search/home tracks already carry their stream URLs — no extra API call.
    let s = null;
    if (t.urls?.some((u) => u?.url)) {
      const want = settings.quality === 'low' ? 96 : settings.quality === 'medium' ? 160 : 320;
      const sorted = t.urls.filter((u) => u?.url).sort((a, b) => a.q - b.q);
      const pick = [...sorted].reverse().find((u) => u.q <= want) || sorted[0];
      s = { url: pick.url, kbps: pick.q };
    } else s = await api.stream(id);
    if (seq !== this._seq) return;
    this.ytAudio.pause();
    this.backend = 'audio';
    this._graph();
    this._ctx?.resume?.();
    this.audio.src = s.url;
    this.audio.playbackRate = settings.speed;
    this.via = this.via || `JioSaavn · AAC ${s.kbps} kbps`;
    if (startAt) this.audio.currentTime = startAt;
    if (autoplay) await this.audio.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
    else { this.buffering = false; this.emit('state'); }
  }

  async _playYt(videoId, autoplay, startAt, seq) {
    if (!videoId) throw new Error('No YouTube id');
    // Background playback first: direct audio stream in a plain <audio> element.
    try {
      const s = await api.ytStream(videoId);
      if (seq !== this._seq) return;
      this.audio.pause();
      this.backend = 'ytaudio';
      this.via = this.via || 'YouTube Music';
      this.ytAudio.src = s.url;
      this.ytAudio.volume = settings.volume;
      this.ytAudio.playbackRate = settings.speed;
      if (startAt) this.ytAudio.currentTime = startAt;
      if (autoplay) await this.ytAudio.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
      else { this.buffering = false; this.emit('state'); }
      return;
    } catch (e) {
      if (seq !== this._seq) return;
      // Stream unavailable: JioSaavn match next (still background-safe audio).
      const t = this.current;
      if (t && autoplay) {
        const alt = await api.match(t, 'js').then((r) => r.track).catch(() => null);
        if (alt && seq === this._seq) {
          try { this.via = 'JioSaavn match'; await this._playSaavn(alt, autoplay, startAt, seq); return; } catch { /* give up below */ }
        }
      }
    }
    throw new Error("Couldn't play this song");
  }

  async _playDirect(url, autoplay, startAt, seq) {
    this.ytAudio.pause(); this.spare.pause();
    this.backend = 'audio'; this._graph(); this._ctx?.resume?.();
    this.audio.volume = settings.volume;
    this.audio.src = url; this.audio.playbackRate = settings.speed;
    if (startAt) this.audio.currentTime = startAt;
    if (autoplay) await this.audio.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
    else { this.buffering = false; this.emit('state'); }
  }
  _loadSponsorBlock() {
    const t = this.current;
    if (!settings.sponsorBlock || !t?.videoId || this._sbFor === t.id) return;
    this._sbFor = t.id;
    fetchSegments(t.videoId).then((segs) => { if (this.current?.id === t.id) this._sb = segs; }).catch(() => {});
  }
  /** CORS-safe stream = can go through the Web Audio graph (EQ/visualizer).
      JioSaavn CDN sends CORS *, blob: (downloaded/local) is same-origin.
      googlevideo (YouTube) sends none — routing it silences it. */
  _corsSafe(url, t = this.current) {
    if (!url) return false;
    if (/^(blob:|data:)/.test(url)) return true;
    if (/saavncdn\.com/.test(url)) return true;
    return t?.src === 'js' || t?.src === 'local';
  }
  _graphWanted() { return !!(settings.eqOn || settings.normalize || settings.bass || settings.visualizer); }

  /** Gapless/crossfade adopt the plain spare deck, which is outside the graph —
      visualizer/EQ would die from the second song on. When the graph is wanted
      and the song is CORS-safe, hand playback back to the main (graph) element
      at the same position. The URL is already browser-cached, blob: is instant. */
  _handoverSpare() {
    if (this.backend !== 'spare') return false;
    const url = this.spare.src;
    if (!this._corsSafe(url)) return false;
    const pos = this.spare.currentTime || 0;
    const wasPlaying = !this.spare.paused;
    this.backend = 'audio';
    this._graph(); this._ctx?.resume?.().catch?.(() => {});
    this.audio.volume = settings.volume;
    this.audio.src = url;
    this.audio.playbackRate = settings.speed;
    const seek = () => { try { if (pos > 0.25) this.audio.currentTime = pos; } catch { /* not ready */ } };
    if (this.audio.readyState >= 1) seek();
    else this.audio.addEventListener('loadedmetadata', seek, { once: true });
    this.spare.pause();
    if (wasPlaying) this.audio.play().catch(() => {});
    this.emit('state');
    return true;
  }

  getAnalyser() {
    if (this.backend === 'spare') this._handoverSpare();
    if (this.backend !== 'audio') return null;
    this._graph();
    this._ctx?.resume?.().catch?.(() => {});
    return this.analyser || null;
  }

  play() {
    if (!this.current) return;
    if (!this.backend) return this.load(true, this._resumeAt || 0);
    if (this.backend === 'audio') this._ctx?.resume();
    this._el.play().catch(() => {});
    if (this.videoMode && this.videoEl?.src && !document.hidden) { this.videoEl.currentTime = this.position; this.videoEl.play().catch(() => {}); }
  }
  pause() {
    this._el.pause();
    if (this._xfade) { /* outgoing deck also pauses */ this.audio.pause(); this.ytAudio.pause(); }
    if (this.videoEl && !this.videoEl.paused) this.videoEl.pause(); // picture stops with the song
  }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(sec) {
    sec = Math.max(0, Math.min(sec, this.duration || sec));
    if (this.backend) this._el.currentTime = sec;
    else this._resumeAt = sec;
    this._tick();
  }
  async next(auto = false) {
    if (auto && this.repeat === 'one') { this._counted = null; this.seek(0); this.play(); return; }
    if (this.index < this.queue.length - 1) { this.index++; this.emit('queue'); return this.load(true); }
    if (this.repeat === 'all' && this.queue.length) { this.index = 0; this.emit('queue'); return this.load(true); }
    if (settings.infinite && (await this._extend())) { this.index++; this.emit('queue'); return this.load(true); }
    if (auto) { this.playing = false; this.emit('state'); }
  }
  prev() {
    if (this.position > 3 || this.index <= 0) { this.seek(0); return; }
    this.index--; this.emit('queue'); this.load(true);
  }
  stop() { this.pause(); this.backend = null; this.playing = false; this.emit('state'); this.emit('track'); }

  /**
   * Infinite play (QueueCoordinator.maybeAutoplay): the next seed is the recent pick closest to your taste; its
   * related songs are deduped against the queue and recent history, ranked by Taste (artist weight, likes, how much
   * you play a song, time of day, skips) and spread by Diversity. Songs and artists marked Not interested never come.
   */
  async _extend() {
    const last = this.queue[this.queue.length - 1]; if (!last) return false;
    try {
      const now = Date.now(); const stats = statsList(); const liked = likedList();
      const weights = L.artistWeights(stats, liked, now); const sig = L.signals(stats, liked, now);
      const seed = L.nextSeed(this.queue.slice(-5).filter((t) => t.src !== 'local'), this._seedsUsed, weights, sig) || last;
      this._seedsUsed.add(seed.id);
      const r = await api.related(seed.id);
      const cand = (r.tracks || []).filter((t) => (t.duration || 0) < 900);
      const opts = { queue: this.queue.slice(-80), recent: historyList().slice(0, 30), weights, likedIds: new Set(liked.map((t) => t.id)), sig, dayAff: L.artistAffinity(stats, L.partNow()), blocked: blockedData() };
      let ranked = L.rankCandidates(cand, opts);
      if (ranked.length < 4) ranked = L.rankCandidates(cand, { ...opts, recent: [] });
      let fresh = L.diversify(ranked, 12, { playedIds: new Set(stats.map((s) => s.t.id)) });
      if (!fresh.length) fresh = L.unblocked(cand.filter((t) => t.id !== last.id && !this.queue.some((q) => q.id === t.id)), blockedData()).slice(0, 10);
      if (!fresh.length) return false;
      this.queue.push(...fresh.map(lean)); this.emit('queue'); return true;
    } catch { return false; }
  }

  _ended() {
    if (this.sleep?.end) { this.cancelSleep(); this.pause(); this.emit('toast', 'Sleep timer: paused'); return; }
    if (this._xfade) return; // crossfade completion advances the queue
    const n = this.queue[this.index + 1];
    if (settings.gapless && !(Number(settings.crossfade) > 0) && n && this.repeat !== 'one' && this.backend !== 'spare' && this._spareFor === n.id && this.spare.readyState >= 2) {
      this.index++; this.emit('queue');
      this.spare.volume = settings.volume; this.spare.currentTime = 0;
      this._adoptSpare();
      // _adoptSpare may have handed over to the graph deck (EQ/visualizer on).
      this._el.play().catch(() => this.load(true));
      return;
    }
    this.next(true);
  }

  // ---- settings applied live ---------------------------------------------------------------------------------------------
  setVolume(v) {
    v = Math.max(0, Math.min(1, v)); setSetting('volume', v);
    this.audio.volume = v; this.ytAudio.volume = v; if (!this._xfade) this.spare.volume = v;
    this.emit('state');
  }
  setSpeed(r) { setSetting('speed', r); this.audio.playbackRate = r; this.ytAudio.playbackRate = r; this.spare.playbackRate = r; this.emit('state'); }

  // ---- sleep timer -----------------------------------------------------------------------------------------------------
  setSleep(minutes) {
    this.cancelSleep();
    if (minutes === 'end') { this.sleep = { end: true }; this.emit('state'); return; }
    const until = Date.now() + minutes * 60000;
    this.sleep = { until, timer: setInterval(() => {
      const left = until - Date.now();
      if (left <= 10000 && left > 0) { // fade out over the last 10 s
        const f = left / 10000; this.audio.volume = settings.volume * f; this.ytAudio.volume = settings.volume * f;
      }
      if (left <= 0) { this.pause(); this.cancelSleep(); this.setVolume(settings.volume); this.emit('toast', 'Sleep timer: paused'); }
      this.emit('state');
    }, 1000) };
    this.emit('state');
  }
  cancelSleep() { if (this.sleep?.timer) clearInterval(this.sleep.timer); this.sleep = null; this.emit('state'); }

  // ---- audio element + Web Audio EQ ---------------------------------------------------------------------------------------
  _wireAudio() {
    const ya = this.ytAudio;
    ya.addEventListener('playing', () => { if (this.backend === 'ytaudio') { this.playing = true; this.buffering = false; this._mediaState(); this.emit('state'); } });
    ya.addEventListener('pause', () => { if (this.backend === 'ytaudio') { this.playing = false; this.videoEl?.pause(); this._mediaState(); this.emit('state'); } });
    ya.addEventListener('waiting', () => { if (this.backend === 'ytaudio') { this.buffering = true; this.emit('state'); } });
    ya.addEventListener('canplay', () => { if (this.backend === 'ytaudio') { this.buffering = false; this.emit('state'); } });
    ya.addEventListener('timeupdate', () => { if (this.backend === 'ytaudio') this._tick(); });
    ya.addEventListener('ended', () => { if (this.backend === 'ytaudio') this._ended(); });
    const sp = this.spare;
    sp.addEventListener('playing', () => { if (this.backend === 'spare') { this.playing = true; this.buffering = false; this._mediaState(); this.emit('state'); } });
    sp.addEventListener('pause', () => { if (this.backend === 'spare' && !this._xfade) { this.playing = false; this.videoEl?.pause(); this._mediaState(); this.emit('state'); } });
    sp.addEventListener('waiting', () => { if (this.backend === 'spare') { this.buffering = true; this.emit('state'); } });
    sp.addEventListener('canplay', () => { if (this.backend === 'spare') { this.buffering = false; this.emit('state'); } });
    sp.addEventListener('timeupdate', () => { if (this.backend === 'spare') this._tick(); });
    sp.addEventListener('ended', () => { if (this.backend === 'spare') this._ended(); });
    const a = this.audio;
    a.volume = settings.volume;
    a.addEventListener('playing', () => { if (this.backend === 'audio') { this.playing = true; this.buffering = false; this._mediaState(); this.emit('state'); } });
    a.addEventListener('pause', () => { if (this.backend === 'audio') { this.playing = false; this.videoEl?.pause(); this._mediaState(); this.emit('state'); } });
    a.addEventListener('waiting', () => { this.buffering = true; this.emit('state'); });
    a.addEventListener('canplay', () => { this.buffering = false; this.emit('state'); });
    a.addEventListener('timeupdate', () => this._tick());
    a.addEventListener('ended', () => { if (this.backend === 'audio') this._ended(); });
    a.addEventListener('error', () => {
      if (this.backend !== 'audio' || !a.src) return;
      const t = this.current; const seq = this._seq;
      // Signed URL expired or CDN refused: one fresh try, then YouTube.
      api.match(t, 'yt').then((r) => r.track).catch(() => null).then((alt) => {
        if (seq !== this._seq) return;
        if (alt) { this.via = 'YouTube Music (fallback)'; this._playYt(alt.videoId, true, 0, seq); } else { this.error = "Couldn't play this song"; this.emit('state'); this.emit('error', this.error); }
      });
    });
  }

  _graph() {
    if (this._ctx || !(settings.eqOn || settings.normalize || settings.bass || settings.visualizer)) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaElementSource(this.audio);
      this.pre = ctx.createGain();
      this.bands = EQ_FREQS.map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
        b.frequency.value = f; b.Q.value = 1.1; return b;
      });
      this.bassNode = ctx.createBiquadFilter(); this.bassNode.type = 'lowshelf'; this.bassNode.frequency.value = 90;
      this.comp = ctx.createDynamicsCompressor();
      this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 256; this.analyser.smoothingTimeConstant = 0.75;
      this.analyser.minDecibels = -85; this.analyser.maxDecibels = -25;
      let node = src.connect(this.pre);
      for (const b of this.bands) node = node.connect(b);
      node = node.connect(this.bassNode);
      // Analyser sits IN the main chain, before the compIn junction. applyEq()
      // disconnects compIn to rewire normalize on/off — when the analyser was a
      // side-tap off compIn, that disconnect cut it too and the visualizer got
      // silence forever (flat line). In-chain, it always hears the song.
      this.compIn = ctx.createGain();
      node.connect(this.analyser); this.analyser.connect(this.compIn);
      this._ctx = ctx;
      ctx.resume?.().catch?.(() => {});
      this.applyEq();
    } catch { this._ctx = null; }
  }

  /** EQ / bass / volume levelling (JioSaavn audio). */
  applyEq() {
    if (this.backend === 'spare' && this._graphWanted()) this._handoverSpare();
    if (!this._ctx) { if (this._graphWanted()) { this._graph(); } return; }
    this._ctx.resume?.().catch?.(() => {}); // toggle click is a user gesture — un-suspend
    const on = settings.eqOn;
    // Auto headroom: lower the preamp by the biggest boost so boosted bands don't clip (as the app's preamp does).
    const maxBoost = on ? Math.max(0, ...settings.eq, settings.bass) : Math.max(0, settings.bass);
    this.pre.gain.value = Math.pow(10, ((on ? settings.preamp : 0) - maxBoost * 0.6) / 20);
    this.bands.forEach((b, i) => { b.gain.value = on ? settings.eq[i] : 0; });
    this.bassNode.gain.value = settings.bass;
    try { this.compIn.disconnect(); } catch { /* first time */ }
    if (settings.normalize) {
      const c = this.comp; c.threshold.value = -24; c.knee.value = 18; c.ratio.value = 4; c.attack.value = 0.01; c.release.value = 0.25;
      this.compIn.connect(c); c.connect(this._ctx.destination);
    } else this.compIn.connect(this._ctx.destination);
  }

  // ---- ticks, media session, persistence ----------------------------------------------------------------------------------
  _tick() {
    const now = performance.now();
    if (now - (this._lastTick || 0) < 200) return;
    this._lastTick = now;
    let pos = this.position;
    if (this.playing && this._sb.length) {
      const seg = segmentAt(this._sb, pos);
      if (seg && !this._sbSkipped.has(seg.start)) {
        this._sbSkipped.add(seg.start);
        this.seek(Math.min(seg.end + 0.05, this.duration || seg.end));
        this.emit('toast', `SponsorBlock: skipped ${seg.category.replace('_', ' ')}`);
        pos = this.position;
      }
    }
    this._maybeCrossfade();
    this._syncVideo();
    if (this.current) this._guard.observe(this.current.id, pos, this.playing);
    if (this.current && this.playing && this._counted !== this.current.id && pos >= L.countThreshold(this.duration)) { this._counted = this.current.id; addHistory(this.current); }
    this.emit('time', pos);
    if ('mediaSession' in navigator && this.duration && navigator.mediaSession.setPositionState) {
      try { navigator.mediaSession.setPositionState({ duration: this.duration, position: Math.min(pos, this.duration), playbackRate: settings.speed }); } catch { /* not supported */ }
    }
  }

  // ---- Song | Video (VideoPlayer.kt): picture rides on the same audio, switch is instant ----
  attachVideo(el) { this.videoEl = el; if (this.videoMode) this._loadVideo(); }
  async setVideoMode(on) {
    this.videoMode = on;
    setSetting('videoSongMode', on ? 'VIDEO' : 'AUDIO');
    this.emit('video');
    if (on) await this._loadVideo();
    else if (this.videoEl) { this.videoEl.pause(); this.videoEl.removeAttribute('src'); this.videoEl.load(); this._videoFor = null; }
  }
  async _videoIdFor(t) {
    if (!t) return null;
    if (t.videoId) return t.videoId;
    const alt = await api.match(t, 'yt').then((r) => r.track).catch(() => null);
    return alt?.videoId || null;
  }
  _targetHeight() {
    if (settings.videoQuality !== 'auto') return +settings.videoQuality;
    const c = navigator.connection;
    if (c?.saveData || /(^|-)2g$/.test(c?.effectiveType || '')) return 360;
    if (c?.effectiveType === '3g') return 480;
    return 720;
  }
  _pickRendition(maxH) {
    const list = this.videoRenditions;
    if (!list.length) return null;
    const want = maxH || this._targetHeight();
    return [...list].reverse().find((r) => r.height <= want) || list[0];
  }
  async _loadVideo() {
    const t = this.current; const el = this.videoEl;
    if (!t || !el || !this.videoMode) return;
    if (!(t.src === 'yt' || t.kind === 'video' || t.videoId)) return; // audio song: normal player only
    if (this._videoFor === t.id && el.src) return; // already showing this song
    const seq = this._seq;
    // Poster instantly, before any network: the stage never sits black.
    if (t.art) { try { el.poster = t.art; } catch {} }
    el.preload = 'auto'; el.muted = true; el.playsInline = true;
    try {
      const vid = await this._videoIdFor(t);
      if (!vid || seq !== this._seq || !this.videoMode || this.current?.id !== t.id) return;
      this.videoRenditions = await api.ytVideo(vid);
      if (seq !== this._seq || !this.videoMode || this.current?.id !== t.id) return;
      const target = this._targetHeight();
      // Fast start: picture at 360/480 first (a fraction of 720p bytes), then a
      // seamless upgrade once it is actually playing. Explicit quality is the
      // upgrade target, save-data stays at 360.
      const startH = target <= 360 ? 360 : (navigator.connection?.downlink >= 8 ? 480 : 360);
      const r = this._pickRendition(startH);
      if (!r) return;
      this._videoFor = t.id;
      this._setVideoSrc(r, seq, t);
      if (r.height < target) this._upgradeVideoLater(target, seq, t);
      this.emit('video');
    } catch (e) {
      if (seq !== this._seq) return;
      this.emit('toast', "This video can't play right now — song continues");
      this.videoMode = false; setSetting('videoSongMode', 'AUDIO'); this.emit('video');
    }
  }
  _setVideoSrc(r, seq, t) {
    const el = this.videoEl; if (!el || !r) return;
    this.videoHeight = r.height;
    el.src = r.url;
    // Seek only once metadata exists: setting currentTime before that restarts
    // the fetch as a fresh range request and stalls first frame.
    const kick = () => {
      if (seq !== this._seq || this.current?.id !== t.id) return;
      if (this.position > 1 && Math.abs(el.currentTime - this.position) > 0.4) { try { el.currentTime = this.position; } catch {} }
      el.playbackRate = settings.speed;
      if (this.playing && !document.hidden) el.play().catch(() => {});
    };
    el.addEventListener('loadedmetadata', kick, { once: true });
    el.addEventListener('canplay', kick, { once: true });
    el.load();
  }
  _upgradeVideoLater(target, seq, t) {
    const el = this.videoEl; if (!el) return;
    let done = false;
    const tryUpgrade = () => {
      if (done || seq !== this._seq || !this.videoMode || this.current?.id !== t.id) return;
      // Only swap once the small picture is genuinely playing and buffered ahead,
      // so the upgrade never reintroduces a black/buffering stage.
      const ahead = el.buffered.length ? el.buffered.end(el.buffered.length - 1) - el.currentTime : 0;
      if (el.paused || el.readyState < 3 || ahead < 2) return;
      const r = this._pickRendition(target);
      if (!r || r.height <= this.videoHeight) { done = true; return; }
      done = true;
      this._setVideoSrc(r, seq, t);
      this.emit('video');
    };
    el.addEventListener('playing', () => setTimeout(tryUpgrade, 1200), { once: true });
    const iv = setInterval(() => {
      if (done || seq !== this._seq || !this.videoMode || this.current?.id !== t.id) { clearInterval(iv); return; }
      tryUpgrade(); if (done) clearInterval(iv);
    }, 1500);
    setTimeout(() => clearInterval(iv), 30000);
  }
  async setVideoQuality(q) {
    setSetting('videoQuality', q);
    if (!this.videoMode || !this.videoEl || !this.videoRenditions.length) return;
    const r = this._pickRendition();
    if (r && r.height !== this.videoHeight && this.current) this._setVideoSrc(r, this._seq, this.current);
    this.emit('video');
  }
  _syncVideo() {
    const el = this.videoEl;
    if (!this.videoMode || !el || !el.src) return;
    if (document.hidden) { if (!el.paused) el.pause(); return; } // audio continues in background
    if (this.playing && el.paused && el.readyState >= 2) el.play().catch(() => {});
    if (!this.playing && !el.paused) el.pause();
    // Hard-seek at most once a second and never while buffering/seeking: the old
    // every-tick (200 ms) seek restarted the buffer forever, so the picture
    // could take ages to appear even after the stream had arrived.
    const now = Date.now();
    const drift = Math.abs(el.currentTime - this.position);
    if (drift > 0.6 && el.readyState >= 2 && !el.seeking && now - (this._lastVideoSeek || 0) > 1000) {
      this._lastVideoSeek = now;
      try { el.currentTime = this.position; } catch {}
    }
    el.playbackRate = settings.speed;
  }

  _mediaState() {
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused'; } catch { /* unsupported */ }
    }
  }

  _media() {
    const t = this.current; if (!t || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album || '', artwork: t.art ? [{ src: t.art, sizes: '512x512' }] : [] });
    const ms = navigator.mediaSession;
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* unsupported action */ } };
    set('play', () => this.play()); set('pause', () => this.pause());
    set('nexttrack', () => this.next()); set('previoustrack', () => this.prev());
    set('seekto', (d) => this.seek(d.seekTime));
    set('seekforward', () => this.seek(this.position + 10)); set('seekbackward', () => this.seek(this.position - 10));
  }

  _persist() {
    if (!this.queue.length) return;
    const start = Math.max(0, this.index - 50);
    saveSession({ queue: this.queue.slice(start, start + 200), index: this.index - start, position: Math.floor(this.position), repeat: this.repeat, shuffle: this.shuffle });
  }
  _restore() {
    const s = loadSession(); if (!s?.queue?.length) return;
    this.queue = s.queue; this.index = Math.min(s.index || 0, s.queue.length - 1); this.repeat = s.repeat || 'off'; this.shuffle = !!s.shuffle;
    this._resumeAt = s.position || 0;
  }
}

export const player = new Player();
export { EQ_FREQS };
