/**
 * AUDIO MANAGER — procedural Web Audio synthesizer.
 *
 * No audio assets are loaded: every cue is synthesised from oscillators, noise
 * buffers and filters at runtime. This keeps the build standalone and makes
 * every action instantly audible. Covers:
 *   jump, land, dash, shot, rocket fire, rocket blast, hit, hit_heavy, ko,
 *   click, hover, round_intro, fight, win, draw, reload, empty, ui_back
 *
 * Design:
 *   - one lazily-created AudioContext (must start after a user gesture; Phaser
 *     resumes it on first pointer/key input)
 *   - master gain + compressor so stacked shots never clip
 *   - polyphony gate: at most N voices per cue family within a window, so SMG
 *     spam does not turn into white noise
 *   - `mute()` persisted via localStorage
 */
const STORAGE_KEY = 'physicsFight.audio.muted';

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this.muted = this._readMuted();
    this.volume = 0.6;
    this._voices = new Map();
    this._maxVoices = 8;
    this._ready = false;
    this._lastPlay = new Map();
  }

  _readMuted() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  _writeMuted(value) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    } catch {
      /* no-op */
    }
  }

  init() {
    // Lazy: browsers require a gesture before audio can start.
    this._installGestureUnlock();
    return this;
  }

  _installGestureUnlock() {
    if (this._unlockBound) return;
    this._unlockBound = () => {
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', this._unlockBound, { passive: true });
    window.addEventListener('keydown', this._unlockBound, { passive: true });
  }

  /** Suspend the audio clock (tab hidden). Safe to call repeatedly. */
  suspend() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    try {
      ctx.suspend().catch(() => {});
    } catch {
      /* context already closing */
    }
  }

  /** Resume after a suspend. No-op when the context was never unlocked. */
  resume() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'suspended') return;
    try {
      ctx.resume().catch(() => {});
    } catch {
      /* context already closing */
    }
  }

  ensureContext() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      this._ready = false;
      return null;
    }
    try {
      this.ctx = new AC();
    } catch {
      this._ready = false;
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 24;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.22;

    this.master.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);

    // Pre-bake 1s of white noise for impacts/explosions.
    const len = Math.floor(this.ctx.sampleRate * 1.0);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    this._ready = true;
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = !!muted;
    this._writeMuted(this.muted);
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, now, 0.02);
    }
    return this.muted;
  }

  toggleMuted() {
    return this.setMuted(!this.muted);
  }

  /** Throttle repeated cues so stacked sounds stay readable. */
  _gate(key, minGapMs) {
    const now = performance.now();
    const last = this._lastPlay.get(key) ?? -Infinity;
    if (now - last < minGapMs) return false;
    this._lastPlay.set(key, now);
    return true;
  }

  _limitVoices(family) {
    const now = performance.now();
    const list = (this._voices.get(family) ?? []).filter((t) => now - t < 220);
    if (list.length >= this._maxVoices) return false;
    list.push(now);
    this._voices.set(family, list);
    return true;
  }

  _osc(type, freq, duration, { gain = 0.2, attack = 0.005, decay = 0.08, slideTo = null, filter = null } = {}) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + duration);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);

    let node = osc;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = filter.type ?? 'lowpass';
      f.frequency.setValueAtTime(filter.freq ?? 1200, t0);
      if (filter.sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, filter.sweepTo), t0 + duration);
      f.Q.value = filter.q ?? 0.8;
      node.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + Math.max(0.06, duration + 0.02));
  }

  _noise(duration, { gain = 0.25, filterType = 'lowpass', freq = 1800, sweepTo = null, q = 0.7, attack = 0.002 } = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1;

    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t0);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, sweepTo), t0 + duration);
    f.Q.value = q;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  /**
   * Public cue API. Unknown cues are ignored rather than throwing so gameplay
   * never breaks on an audio typo.
   */
  play(cue, options = {}) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state === 'suspended') return;
    if (!this._limitVoices(cue)) return;

    switch (cue) {
      case 'jump': {
        if (!this._gate('jump', 40)) return;
        this._osc('triangle', 260, 0.16, { gain: 0.13, slideTo: 520, decay: 0.1 });
        this._noise(0.07, { gain: 0.04, freq: 900, sweepTo: 400 });
        break;
      }
      case 'land': {
        if (!this._gate('land', 60)) return;
        this._noise(0.1, { gain: 0.1, freq: 420, sweepTo: 120 });
        this._osc('sine', 110, 0.12, { gain: 0.11, slideTo: 55, decay: 0.1 });
        break;
      }
      case 'dash': {
        if (!this._gate('dash', 90)) return;
        this._noise(0.22, { gain: 0.14, freq: 3200, sweepTo: 700, filterType: 'bandpass', q: 1.4 });
        this._osc('sawtooth', 180, 0.18, { gain: 0.05, slideTo: 90, filter: { type: 'lowpass', freq: 1400 } });
        break;
      }
      case 'shot': {
        const heavy = options.weaponId === 'smg';
        this._noise(heavy ? 0.07 : 0.1, { gain: heavy ? 0.12 : 0.2, freq: 4200, sweepTo: 600 });
        this._osc('square', heavy ? 190 : 130, 0.09, {
          gain: heavy ? 0.06 : 0.12,
          slideTo: 52,
          filter: { type: 'lowpass', freq: 2600, sweepTo: 300 },
        });
        break;
      }
      case 'rocket_fire': {
        this._noise(0.5, { gain: 0.2, freq: 1500, sweepTo: 240, filterType: 'lowpass' });
        this._osc('sawtooth', 90, 0.42, { gain: 0.14, slideTo: 45, filter: { type: 'lowpass', freq: 900 } });
        break;
      }
      case 'rocket_blast': {
        this._noise(0.7, { gain: 0.36, freq: 900, sweepTo: 60 });
        this._osc('sine', 70, 0.5, { gain: 0.3, slideTo: 30, decay: 0.36 });
        break;
      }
      case 'hit': {
        if (!this._gate('hit', 26)) return;
        this._noise(0.06, { gain: 0.16, freq: 2600, sweepTo: 700, filterType: 'bandpass', q: 1.1 });
        this._osc('square', 320, 0.05, { gain: 0.05, slideTo: 180, filter: { type: 'lowpass', freq: 2000 } });
        break;
      }
      case 'hit_heavy': {
        if (!this._gate('hit_heavy', 60)) return;
        this._noise(0.22, { gain: 0.3, freq: 1200, sweepTo: 120 });
        this._osc('sine', 90, 0.24, { gain: 0.26, slideTo: 40, decay: 0.18 });
        break;
      }
      case 'ko': {
        this._noise(0.5, { gain: 0.3, freq: 2400, sweepTo: 80 });
        this._osc('sine', 160, 0.6, { gain: 0.22, slideTo: 42, decay: 0.5 });
        this._osc('triangle', 380, 0.35, { gain: 0.1, slideTo: 120, decay: 0.3 });
        break;
      }
      case 'round_intro': {
        this._osc('triangle', 220, 0.22, { gain: 0.1, filter: { type: 'lowpass', freq: 1600 } });
        setTimeout(() => this.play('brass_2'), 120);
        break;
      }
      case 'brass_2': {
        this._osc('triangle', 330, 0.26, { gain: 0.1, filter: { type: 'lowpass', freq: 2000 } });
        break;
      }
      case 'fight': {
        this._osc('sawtooth', 180, 0.34, { gain: 0.13, filter: { type: 'lowpass', freq: 2400, sweepTo: 900 } });
        this._osc('triangle', 270, 0.3, { gain: 0.12, slideTo: 540 });
        this._noise(0.18, { gain: 0.08, freq: 3000, sweepTo: 900, filterType: 'bandpass' });
        break;
      }
      case 'click': {
        if (!this._gate('click', 20)) return;
        this._osc('square', 720, 0.045, { gain: 0.06, slideTo: 520, filter: { type: 'lowpass', freq: 4000 } });
        this._noise(0.02, { gain: 0.05, freq: 6000, filterType: 'highpass' });
        break;
      }
      case 'hover': {
        if (!this._gate('hover', 40)) return;
        this._osc('sine', 520, 0.05, { gain: 0.03, slideTo: 620 });
        break;
      }
      case 'reload': {
        this._osc('square', 220, 0.06, { gain: 0.05, slideTo: 180 });
        setTimeout(() => {
          if (this.muted || !this.ctx) return;
          this._osc('square', 260, 0.05, { gain: 0.05, slideTo: 210 });
        }, 90);
        break;
      }
      case 'empty': {
        if (!this._gate('empty', 120)) return;
        this._osc('square', 150, 0.04, { gain: 0.06 });
        break;
      }
      case 'win': {
        this._osc('triangle', 392, 0.24, { gain: 0.12 });
        setTimeout(() => this._osc('triangle', 523, 0.26, { gain: 0.12 }), 140);
        setTimeout(() => this._osc('triangle', 659, 0.4, { gain: 0.12 }), 280);
        break;
      }
      case 'draw': {
        this._osc('sine', 300, 0.3, { gain: 0.1, slideTo: 280 });
        setTimeout(() => this._osc('sine', 260, 0.34, { gain: 0.1, slideTo: 240 }), 160);
        break;
      }
      case 'ui_back': {
        this._osc('sine', 620, 0.08, { gain: 0.06, slideTo: 380 });
        break;
      }
      default:
        break;
    }
  }

  destroy() {
    if (this._unlockBound) {
      window.removeEventListener('pointerdown', this._unlockBound);
      window.removeEventListener('keydown', this._unlockBound);
      this._unlockBound = null;
    }
    try {
      this.ctx?.close();
    } catch {
      /* no-op */
    }
    this.ctx = null;
    this._voices.clear();
  }
}
