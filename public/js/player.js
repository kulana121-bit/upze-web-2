// The playback engine: one queue, two backends.
//  - JioSaavn songs: an <audio> element on the signed saavncdn.com URL, through a Web Audio graph for EQ / bass /
//    volume levelling (saavncdn allows CORS, so the graph hears the audio).
//  - YouTube Music songs: direct audio stream in a plain <audio> element (background play).
//    The official embedded iframe player is NOT used anywhere — it stops in background.
// Like the app's router (Routing.kt), a song that can't play on its source fails over to a match on the other one.
import * as api from './api.js';
import { settings, setSetting, addHistory, saveSession, loadSession, lean } from './store.js';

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
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    // Plain element for YouTube audio streams: no CORS on googlevideo, so it must NOT go
    // through the EQ graph (that would silence it). A plain <audio> + MediaSession is
    // what gives background / screen-off playback.
    this.ytAudio = new Audio();
    this.ytAudio.preload = 'auto';
    document.body?.append(this.audio, this.ytAudio);
    this.audio.style.display = this.ytAudio.style.display = 'none';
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
        const el = this.backend === 'ytaudio' ? this.ytAudio : this.backend === 'audio' ? this.audio : null;
        if (el && el.paused && !el.ended) el.play().catch(() => {});
        this._ctx?.resume?.();
      }
    });
  }

  get current() { return this.queue[this.index] || null; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ---- time ------------------------------------------------------------------------------------------------------------
  get position() {
    if (!this.backend) return this._resumeAt || 0;
    if (this.backend === 'ytaudio') return this.ytAudio.currentTime || 0;
    return this.audio.currentTime || 0;
  }
  get duration() {
    const d = this.backend === 'ytaudio' ? this.ytAudio.duration : this.audio.duration;
    return Number.isFinite(d) && d > 0 ? d : this.current?.duration || 0;
  }
  get buffered() {
    const el = this.backend === 'ytaudio' ? this.ytAudio : this.audio;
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
    this.shuffle = shuffle;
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
    this.error = null; this.buffering = true; this.via = null; this._counted = null;
    this.emit('track'); this.emit('state');
    try {
      if (t.src === 'js') {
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
      // Skip on after a moment, like the app does for an unplayable queue item.
      setTimeout(() => { if (seq === this._seq && this.index < this.queue.length - 1) this.next(); }, 2500);
    }
    this._media();
    this._persist();
    this._prepareNext();
    if (this.videoMode) this._loadVideo();
  }

  /** Infinite play + fast next: top the queue up BEFORE it runs out, and warm the next stream. */
  _prepareNext() {
    if (settings.infinite && this.queue.length - 1 - this.index <= 2 && !this._extending) {
      this._extending = true;
      this._extend().catch(() => {}).finally(() => { this._extending = false; this._preloadNext(); });
    } else this._preloadNext();
  }
  _preloadNext() {
    const n = this.queue[this.index + 1];
    if (!n) return;
    if (n.src === 'yt' && n.videoId) { api.ytStream(n.videoId).catch(() => {}); return; }
    const url = n.urls?.length ? [...n.urls].sort((a, b) => b.q - a.q)[0].url : null;
    if (url && this._preloaded !== url) {
      this._preloaded = url;
      if (!this._pre) { this._pre = new Audio(); this._pre.preload = 'auto'; this._pre.muted = true; }
      this._pre.src = url; // browser buffers the start; next tap plays instantly
    }
  }

  async _playSaavn(t, autoplay, startAt, seq) {
    const id = t.id.startsWith('js:') ? t.id : null;
    if (!id) throw new Error('No JioSaavn id');
    // Fast path: search/home tracks already carry their stream URLs — no extra API call.
    let s = null;
    if (t.urls?.length) {
      const want = settings.quality === 'low' ? 96 : settings.quality === 'medium' ? 160 : 320;
      const sorted = [...t.urls].sort((a, b) => a.q - b.q);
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

  play() {
    if (!this.current) return;
    if (!this.backend) return this.load(true, this._resumeAt || 0);
    if (this.backend === 'ytaudio') this.ytAudio.play().catch(() => {}); else { this._ctx?.resume(); this.audio.play().catch(() => {}); }
    if (this.videoMode && this.videoEl?.src && !document.hidden) { this.videoEl.currentTime = this.position; this.videoEl.play().catch(() => {}); }
  }
  pause() {
    if (this.backend === 'ytaudio') this.ytAudio.pause(); else this.audio.pause();
    if (this.videoEl && !this.videoEl.paused) this.videoEl.pause(); // picture stops with the song
  }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(sec) {
    sec = Math.max(0, Math.min(sec, this.duration || sec));
    if (this.backend === 'ytaudio') this.ytAudio.currentTime = sec; else if (this.backend === 'audio') this.audio.currentTime = sec;
    else this._resumeAt = sec;
    this._tick();
  }
  async next(auto = false) {
    if (auto && this.repeat === 'one') { this.seek(0); this.play(); return; }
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

  /** Infinite play: append what YouTube Music / JioSaavn would play after the last song, skipping repeats. */
  async _extend() {
    const last = this.queue[this.queue.length - 1]; if (!last) return false;
    try {
      const r = await api.related(last.id);
      const seen = new Set(this.queue.slice(-60).map((t) => t.id));
      let fresh = (r.tracks || []).filter((t) => !seen.has(t.id) && (t.duration || 0) < 900).slice(0, 15);
      if (!fresh.length) fresh = (r.tracks || []).filter((t) => t.id !== last.id && (t.duration || 0) < 900).slice(0, 15);
      if (!fresh.length) return false;
      this.queue.push(...fresh.map(lean)); this.emit('queue'); return true;
    } catch { return false; }
  }

  _ended() {
    if (this.sleep?.end) { this.cancelSleep(); this.pause(); this.emit('toast', 'Sleep timer: paused'); return; }
    this.next(true);
  }

  // ---- settings applied live ---------------------------------------------------------------------------------------------
  setVolume(v) {
    v = Math.max(0, Math.min(1, v)); setSetting('volume', v);
    this.audio.volume = v; this.ytAudio.volume = v;
    this.emit('state');
  }
  setSpeed(r) { setSetting('speed', r); this.audio.playbackRate = r; this.ytAudio.playbackRate = r; this.emit('state'); }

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
    if (this._ctx || !(settings.eqOn || settings.normalize || settings.bass)) return;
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
      let node = src.connect(this.pre);
      for (const b of this.bands) node = node.connect(b);
      node = node.connect(this.bassNode);
      this.compIn = node;
      this._ctx = ctx;
      this.applyEq();
    } catch { this._ctx = null; }
  }

  /** EQ / bass / volume levelling (JioSaavn audio). */
  applyEq() {
    if (!this._ctx) { if (settings.eqOn || settings.normalize || settings.bass) { this._graph(); } return; }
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
    const pos = this.position;
    this._syncVideo();
    if (this.current && this.playing && pos > 3 && this._counted !== this.current.id) { this._counted = this.current.id; addHistory(this.current); }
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
  _pickRendition() {
    const list = this.videoRenditions;
    if (!list.length) return null;
    const want = settings.videoQuality === 'auto' ? (navigator.connection?.saveData ? 360 : 720) : +settings.videoQuality;
    return [...list].reverse().find((r) => r.height <= want) || list[0];
  }
  async _loadVideo() {
    const t = this.current; const el = this.videoEl;
    if (!t || !el || !this.videoMode) return;
    if (!(t.src === 'yt' || t.kind === 'video' || t.videoId)) return; // audio song: normal player only
    const seq = this._seq;
    try {
      const vid = await this._videoIdFor(t);
      if (!vid || seq !== this._seq || !this.videoMode) return;
      this.videoRenditions = await api.ytVideo(vid);
      if (seq !== this._seq || !this.videoMode) return;
      const r = this._pickRendition();
      this.videoHeight = r.height; this._videoFor = t.id;
      el.src = r.url; el.muted = true; el.playsInline = true;
      const kick = () => { try { el.currentTime = this.position; } catch {} if (this.playing && !document.hidden) el.play().catch(() => {}); };
      el.addEventListener('loadedmetadata', kick, { once: true });
      el.addEventListener('canplay', kick, { once: true });
      kick();
      this.emit('video');
    } catch (e) {
      this.emit('toast', "This video can't play right now — song continues");
      this.videoMode = false; setSetting('videoSongMode', 'AUDIO'); this.emit('video');
    }
  }
  async setVideoQuality(q) {
    setSetting('videoQuality', q);
    if (!this.videoMode || !this.videoEl || !this.videoRenditions.length) return;
    const r = this._pickRendition();
    if (r && r.height !== this.videoHeight) {
      this.videoHeight = r.height;
      this.videoEl.src = r.url; this.videoEl.currentTime = this.position;
      if (this.playing && !document.hidden) this.videoEl.play().catch(() => {});
    }
    this.emit('video');
  }
  _syncVideo() {
    const el = this.videoEl;
    if (!this.videoMode || !el || !el.src) return;
    if (document.hidden) { if (!el.paused) el.pause(); return; } // audio continues in background
    if (this.playing && el.paused) el.play().catch(() => {});
    if (!this.playing && !el.paused) el.pause();
    const drift = Math.abs(el.currentTime - this.position);
    if (drift > 0.4) el.currentTime = this.position;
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
