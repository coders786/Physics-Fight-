class SoundEngine {
  private ctx: AudioContext | null = null;

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureCtx();
  }

  public playTone(
    freq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType = 'square',
    gain = 0.08
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + durationSec);
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  public playNoise(durationSec: number, gain = 0.08, highpassHz = 120): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = highpassHz;

    const amp = ctx.createGain();
    const now = ctx.currentTime;
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    src.start(now);
  }

  public dash(): void {
    this.playTone(460, 140, 0.12, 'triangle', 0.08);
  }

  public jump(): void {
    this.playTone(220, 420, 0.09, 'square', 0.045);
  }

  public shotLight(): void {
    this.playTone(540, 190, 0.07, 'square', 0.06);
  }

  public shotHeavy(): void {
    this.playTone(240, 55, 0.16, 'sawtooth', 0.09);
    this.playNoise(0.11, 0.07, 180);
  }

  public laser(): void {
    this.playTone(880, 160, 0.18, 'sawtooth', 0.08);
  }

  public explosion(): void {
    this.playTone(130, 32, 0.28, 'sawtooth', 0.11);
    this.playNoise(0.24, 0.11, 80);
  }

  public piano(): void {
    this.playTone(261.63, 250, 0.22, 'triangle', 0.09);
    this.playTone(329.63, 320, 0.22, 'triangle', 0.07);
    this.playTone(392.0, 385, 0.22, 'triangle', 0.07);
  }

  public bounce(): void {
    this.playTone(360, 620, 0.07, 'sine', 0.05);
  }

  public pickup(): void {
    this.playTone(520, 880, 0.14, 'triangle', 0.07);
  }

  public win(): void {
    this.playTone(440, 660, 0.15, 'square', 0.07);
    setTimeout(() => this.playTone(660, 880, 0.22, 'square', 0.07), 120);
  }

  public emptyClick(): void {
    this.playTone(170, 95, 0.045, 'triangle', 0.035);
  }
}

export const sound = new SoundEngine();
