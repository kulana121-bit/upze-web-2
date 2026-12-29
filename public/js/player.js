// UpZe Web Lite playback engine: one queue, plain <audio> elements only.
//  - JioSaavn songs: signed saavncdn.com URL in a plain element.
//  - YouTube Music songs: direct audio stream in a plain element (background play).
// No Web Audio graph (no EQ/visualizer), no video, no crossfade deck: a spare
// element only warms the next stream in the browser cache.
// A song that can't play on its source fails over to a match on the other one.
import * as api from './api.js?v=25';
import { settings, setSetting, addHistory, recordStart, saveSession, loadSession, lean, statsList, likedList, historyList, blockedData } from './store.js?v=25';
import * as L from './logic.js?v=25';

class Player extends EventTarget {
  constructor() {
    super();
    this.queue = []; this.index = -1; this.repeat = 'off'; this.shuffle = false;
    this.playing = false; this.buffering = false; this.error = null; this.via = null;
    this.sleep = null; this.context = null; this._seq = 0; this._counted = null;
    this._guard = new L.ErrorSkipGuard(5); this._seedsUsed = new Set(); this._startedFor = null;
    this.audio = new Audio(); this.audio.preload = 'auto';       // JioSaavn
    this.ytAudio = new Audio(); this.ytAudio.preload = 'auto';   // YouTube audio stream
    this.warm = new Audio(); this.warm.preload = 'auto';         // next-stream cache warmer
    document.body?.append(this.audio, this.ytAudio, this.warm);
    this.audio.style.display = this.ytAudio.style.display = this.warm.style.display = 'none';
    this.backend = null; // 'audio' | 'ytaudio'
    this._wireAudio();
    this._restore();
    setInterval(() => this._persist(), 5000);
    window.addEventListener('pagehide', () => this._persist());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.playing) {
        this._media(); this._mediaState();
        const el = this.backend ? this._el : null;
        if (el && el.paused && !el.ended) el.play().catch(() => {});
      }
    });
  }

  get current() { return this.queue[this.index] || null; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  get _el() { return this.backend === 'ytaudio' ? this.ytAudio : this.audio; }
  get position() { return this.backend ? this._el.currentTime || 0 : this._resumeAt || 0; }
  get duration() {
    const d = this._el.duration;
    return Number.isFinite(d) && d > 0 ? d : this.current?.duration || 0;
  }
  get buffered() {
    const b = this._el.buffered; return b.length ? b.end(b.length - 1) : 0;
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
  playTrack(t, context) { this.playList([t], 0, { context }); }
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
    if (this._startedFor !== t.id + ':' + this.index) { this._startedFor = t.id + ':' + this.index; if (autoplay) recordStart(t); }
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
      if (this._guard.allow()) setTimeout(() => { if (seq === this._seq && this.index < this.queue.length - 1) { this._guard.record(); this.next(); } }, 2500);
      else this.emit('toast', "Several songs couldn't play. Check your connection, then press play.");
    }
    this._media();
    this._persist();
    this._prepareNext();
  }

  /** Infinite play + fast next: top the queue up before it runs out, warm the next stream. */
  _prepareNext() {
    if (settings.infinite && this.queue.length - 1 - this.index <= 2 && !this._extending) {
      this._extending = true;
      this._extend().catch(() => {}).finally(() => { this._extending = false; this._warmNext(); });
    } else this._warmNext();
  }
  async _nextUrl(n) {
    if (!n) return null;
    if (n.src === 'yt' && n.videoId) return (await api.ytStream(n.videoId).catch(() => null))?.url || null;
    if (n.urls?.some((u) => u?.url)) return [...n.urls].filter((u) => u?.url).sort((a, b) => b.q - a.q)[0].url;
    if (n.src === 'js') return (await api.stream(n.id).catch(() => null))?.url || null;
    return null;
  }
  _warmNext() {
    const n = this.queue[this.index + 1];
    if (!n || this._warmFor === n.id) return;
    this._nextUrl(n).then((url) => {
      if (!url || this.queue[this.index + 1]?.id !== n.id) return;
      this._warmFor = n.id;
      this.warm.src = url; this.warm.load();
    }).catch(() => {});
  }

  async _playSaavn(t, autoplay, startAt, seq) {
    const id = t.id.startsWith('js:') ? t.id : null;
    if (!id) throw new Error('No JioSaavn id');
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
    this.audio.volume = settings.volume;
    this.audio.src = s.url;
    this.audio.playbackRate = settings.speed;
    this.via = this.via || `JioSaavn · AAC ${s.kbps} kbps`;
    if (startAt) this.audio.currentTime = startAt;
    if (autoplay) await this.audio.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
    else { this.buffering = false; this.emit('state'); }
  }

  async _playYt(videoId, autoplay, startAt, seq) {
    if (!videoId) throw new Error('No YouTube id');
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
    this._el.play().catch(() => {});
  }
  pause() { this._el.pause(); }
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

  /** Infinite play: related songs of the recent pick closest to your taste, deduped and ranked. */
  async _extend() {
    const last = this.queue[this.queue.length - 1]; if (!last) return false;
    try {
      const now = Date.now(); const stats = statsList(); const liked = likedList();
      const weights = L.artistWeights(stats, liked, now); const sig = L.signals(stats, liked, now);
      const seed = L.nextSeed(this.queue.slice(-5), this._seedsUsed, weights, sig) || last;
      this._seedsUsed.add(seed.id);
      const r = await api.related(seed.id);
      const cand = (r.tracks || []).filter((t) => (t.duration || 0) < 900);
      const opts = { queue: this.queue.slice(-80), recent: historyList().slice(0, 30), weights, likedIds: new Set(liked.map((t) => t.id)), sig, blocked: blockedData() };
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
    this.next(true);
  }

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
      if (left <= 10000 && left > 0) {
        const f = left / 10000; this.audio.volume = settings.volume * f; this.ytAudio.volume = settings.volume * f;
      }
      if (left <= 0) { this.pause(); this.cancelSleep(); this.setVolume(settings.volume); this.emit('toast', 'Sleep timer: paused'); }
      this.emit('state');
    }, 1000) };
    this.emit('state');
  }
  cancelSleep() { if (this.sleep?.timer) clearInterval(this.sleep.timer); this.sleep = null; this.emit('state'); }

  _wireAudio() {
    const wire = (el, backend) => {
      el.addEventListener('playing', () => { if (this.backend === backend) { this.playing = true; this.buffering = false; this._mediaState(); this.emit('state'); } });
      el.addEventListener('pause', () => { if (this.backend === backend) { this.playing = false; this._mediaState(); this.emit('state'); } });
      el.addEventListener('waiting', () => { if (this.backend === backend) { this.buffering = true; this.emit('state'); } });
      el.addEventListener('canplay', () => { if (this.backend === backend) { this.buffering = false; this.emit('state'); } });
      el.addEventListener('timeupdate', () => { if (this.backend === backend) this._tick(); });
      el.addEventListener('ended', () => { if (this.backend === backend) this._ended(); });
    };
    wire(this.ytAudio, 'ytaudio');
    wire(this.audio, 'audio');
    this.audio.volume = settings.volume;
    this.audio.addEventListener('error', () => {
      if (this.backend !== 'audio' || !this.audio.src) return;
      const t = this.current; const seq = this._seq;
      api.match(t, 'yt').then((r) => r.track).catch(() => null).then((alt) => {
        if (seq !== this._seq) return;
        if (alt) { this.via = 'YouTube Music (fallback)'; this._playYt(alt.videoId, true, 0, seq); }
        else { this.error = "Couldn't play this song"; this.emit('state'); this.emit('error', this.error); }
      });
    });
  }

  _tick() {
    const now = performance.now();
    if (now - (this._lastTick || 0) < 200) return;
    this._lastTick = now;
    const pos = this.position;
    if (this.current) this._guard.observe(this.current.id, pos, this.playing);
    if (this.current && this.playing && this._counted !== this.current.id && pos >= L.countThreshold(this.duration)) { this._counted = this.current.id; addHistory(this.current); }
    this.emit('time', pos);
    if ('mediaSession' in navigator && this.duration && navigator.mediaSession.setPositionState) {
      try { navigator.mediaSession.setPositionState({ duration: this.duration, position: Math.min(pos, this.duration), playbackRate: settings.speed }); } catch { /* not supported */ }
    }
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
