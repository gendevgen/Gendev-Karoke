/**
 * Master-Clock Dual-Deck Audio Engine for Gendev Smart Karaoke.
 *
 * Uses AudioContext.currentTime as the sole master clock (zero setInterval drift).
 * Supports:
 * - Play / Pause / Stop / Restart (Kembali ke Awal)
 * - Accurate Seek & Instant WL Section Jump with equal-power cosine crossfade
 * - Seamless Loop Engine (Repeat Reff / Repeat Custom section continuously)
 * - Smooth cosine Fade Out
 */

import { LoopConfig, SmartAudioSnapshot, clamp } from '../types/smartKaraoke';

interface ActiveDeck {
  src: AudioBufferSourceNode;
  gain: GainNode;
  startCtxTime: number;
  startOffsetSec: number;
}

function buildCurve(direction: 'in' | 'out', points = 64): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(points * 4));
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    curve[i] =
      direction === 'in'
        ? Math.sin(t * (Math.PI / 2))
        : Math.cos(t * (Math.PI / 2));
  }
  return curve;
}

function createReverbImpulse(ctx: AudioContext, durationSec = 2.2): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * durationSec);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
    }
  }
  return buf;
}

function extractWaveformPeaks(buffer: AudioBuffer, bars = 180): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const step = Math.max(1, Math.floor(ch0.length / bars));
  const raw: number[] = [];
  let maxVal = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * step;
    const end = Math.min(ch0.length, start + step);
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 100));
    for (let j = start; j < end; j += stride) {
      const v = (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5;
      if (v > peak) peak = v;
    }
    raw.push(peak);
    if (peak > maxVal) maxVal = peak;
  }

  return raw.map((v) => clamp(v / maxVal, 0.06, 1));
}

export class SmartAudioEngine {
  private ctx: AudioContext | null = null;
  private mixBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private reverbSend: GainNode | null = null;

  private audioBuffer: AudioBuffer | null = null;
  private peaks: number[] = [];
  private activeDeck: ActiveDeck | null = null;
  private fadingDeck: ActiveDeck | null = null;

  private playing = false;
  private decoding = false;
  private decodeError: string | null = null;
  private pausedAtSec = 0;
  private volume = 0.92;
  private crossfadeSec = 0.9;
  private fadeOutSec = 3.5;
  private loop: LoopConfig | null = null;
  private lastLoopTriggerAt = 0;

  private isCrossfading = false;
  private crossfadeLabel: string | null = null;
  private crossfadeTimerId: number | null = null;
  private isFadingOut = false;
  private fadeOutTimerId: number | null = null;

  private rafId: number | null = null;
  private level = 0;
  private listeners: Set<(snap: SmartAudioSnapshot) => void> = new Set();

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const mixBus = ctx.createGain();
      mixBus.gain.value = 1;
      this.mixBus = mixBus;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 10;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = this.volume;
      this.masterGain = master;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      this.analyser = analyser;
      this.analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      // Subtle transition reverb bloom to smooth WL jumps
      const revSend = ctx.createGain();
      revSend.gain.value = 0;
      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 280;
      const conv = ctx.createConvolver();
      conv.buffer = createReverbImpulse(ctx, 2.2);
      const revOut = ctx.createGain();
      revOut.gain.value = 0.36;

      mixBus.connect(limiter);
      limiter.connect(master);
      master.connect(analyser);
      analyser.connect(ctx.destination);

      mixBus.connect(revSend);
      revSend.connect(hpf);
      hpf.connect(conv);
      conv.connect(revOut);
      revOut.connect(limiter);

      this.reverbSend = revSend;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public subscribe(listener: (snap: SmartAudioSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

  public getCurrentTime(): number {
    if (!this.audioBuffer) return 0;
    if (this.playing && this.activeDeck && this.ctx) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.activeDeck.startCtxTime);
      return clamp(this.activeDeck.startOffsetSec + elapsed, 0, this.audioBuffer.duration);
    }
    return clamp(this.pausedAtSec, 0, this.audioBuffer.duration);
  }

  public getAudioBuffer(): AudioBuffer | null {
    return this.audioBuffer;
  }

  public getSnapshot(): SmartAudioSnapshot {
    return {
      loaded: Boolean(this.audioBuffer),
      decoding: this.decoding,
      decodeError: this.decodeError,
      playing: this.playing,
      currentTime: this.getCurrentTime(),
      duration: this.audioBuffer?.duration ?? 0,
      isCrossfading: this.isCrossfading,
      crossfadeLabel: this.crossfadeLabel,
      isFadingOut: this.isFadingOut,
      level: this.level,
      volume: this.volume,
      peaks: this.peaks,
      loopActive: Boolean(this.loop?.enabled && this.loop.endSec > this.loop.startSec + 0.5),
    };
  }

  public setSettings(crossfadeSec: number, fadeOutSec: number): void {
    this.crossfadeSec = clamp(crossfadeSec, 0.15, 3.5);
    this.fadeOutSec = clamp(fadeOutSec, 0.8, 8.0);
  }

  public setLoop(loop: LoopConfig | null): void {
    this.loop = loop;
    this.emit();
  }

  public setVolume(vol: number): void {
    this.volume = clamp(vol, 0, 1);
    if (this.masterGain && this.ctx && !this.isFadingOut) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
    this.emit();
  }

  public async loadBlob(blob: Blob): Promise<{ duration: number; sampleRate: number; channels: number }> {
    this.stop();
    this.audioBuffer = null;
    this.peaks = [];
    this.decoding = true;
    this.decodeError = null;
    this.emit();

    try {
      const ctx = this.ensureContext();
      const raw = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      this.audioBuffer = decoded;
      this.peaks = extractWaveformPeaks(decoded, 180);
      this.pausedAtSec = 0;
      this.decoding = false;
      this.decodeError = null;
      this.emit();
      return {
        duration: decoded.duration,
        sampleRate: decoded.sampleRate,
        channels: decoded.numberOfChannels,
      };
    } catch {
      this.decoding = false;
      this.decodeError =
        'Audio pada file ini tidak dapat dibaca. Pastikan video MP4 memuat track audio (AAC/MP3/WAV).';
      this.emit();
      throw new Error(this.decodeError);
    }
  }

  private clearTimers(): void {
    if (this.crossfadeTimerId !== null) {
      window.clearTimeout(this.crossfadeTimerId);
      this.crossfadeTimerId = null;
    }
    if (this.fadeOutTimerId !== null) {
      window.clearTimeout(this.fadeOutTimerId);
      this.fadeOutTimerId = null;
    }
  }

  private killDeck(deck: ActiveDeck | null): void {
    if (!deck) return;
    try {
      deck.src.stop();
      deck.src.disconnect();
      deck.gain.disconnect();
    } catch {
      // already stopped
    }
  }

  private spawnDeck(offsetSec: number, initialGain: number): ActiveDeck {
    const ctx = this.ensureContext();
    const buf = this.audioBuffer!;
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(initialGain, ctx.currentTime);
    src.connect(gain);
    gain.connect(this.mixBus!);

    const safeOffset = clamp(offsetSec, 0, Math.max(0, buf.duration - 0.05));
    const startCtxTime = ctx.currentTime + 0.012;
    src.start(startCtxTime, safeOffset);
    return { src, gain, startCtxTime, startOffsetSec: safeOffset };
  }

  private resetMasterVolume(): void {
    if (!this.masterGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.volume, now);
    this.isFadingOut = false;
  }

  public play(fromSec?: number): void {
    if (!this.audioBuffer) return;
    const ctx = this.ensureContext();
    this.clearTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.resetMasterVolume();

    const target =
      fromSec !== undefined
        ? clamp(fromSec, 0, Math.max(0, this.audioBuffer.duration - 0.1))
        : this.pausedAtSec >= Math.max(0, this.audioBuffer.duration - 0.3)
          ? 0
          : this.pausedAtSec;

    const deck = this.spawnDeck(target, 0.001);
    const now = ctx.currentTime;
    deck.gain.gain.setValueAtTime(0.001, now);
    deck.gain.gain.linearRampToValueAtTime(1, now + 0.03);

    this.activeDeck = deck;
    this.playing = true;
    this.isCrossfading = false;
    this.crossfadeLabel = null;
    this.startLoop();
    this.emit();
  }

  public pause(): void {
    if (!this.playing) return;
    this.pausedAtSec = this.getCurrentTime();
    this.clearTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.playing = false;
    this.isCrossfading = false;
    this.crossfadeLabel = null;
    this.isFadingOut = false;
    this.level = 0;
    this.stopLoop();
    this.emit();
  }

  public stop(): void {
    this.clearTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.playing = false;
    this.pausedAtSec = 0;
    this.isCrossfading = false;
    this.crossfadeLabel = null;
    this.isFadingOut = false;
    this.level = 0;
    this.resetMasterVolume();
    this.stopLoop();
    this.emit();
  }

  public restart(): void {
    this.jumpTo(0, 'AWAL', 0.35);
  }

  public seek(sec: number): void {
    if (!this.audioBuffer) return;
    const target = clamp(sec, 0, Math.max(0, this.audioBuffer.duration - 0.05));
    if (this.playing) {
      this.crossfadeTo(target, null, 0.14, false);
    } else {
      this.pausedAtSec = target;
      this.emit();
    }
  }

  public jumpTo(sec: number, label: string, durationSec?: number): void {
    if (!this.audioBuffer) return;
    const target = clamp(sec, 0, Math.max(0, this.audioBuffer.duration - 0.08));
    if (!this.playing) {
      this.play(target);
      return;
    }
    this.crossfadeTo(target, label, durationSec ?? this.crossfadeSec, true);
  }

  private crossfadeTo(
    targetSec: number,
    label: string | null,
    durationSec: number,
    withReverb: boolean
  ): void {
    if (!this.audioBuffer) return;
    const ctx = this.ensureContext();
    this.clearTimers();
    this.resetMasterVolume();

    this.killDeck(this.fadingDeck);
    this.fadingDeck = this.activeDeck;

    const fadeDur = clamp(durationSec, 0.06, 3.5);
    const now = ctx.currentTime + 0.012;

    const incoming = this.spawnDeck(targetSec, 0.001);
    incoming.gain.gain.cancelScheduledValues(now);
    incoming.gain.gain.setValueCurveAtTime(buildCurve('in', 48), now, fadeDur);

    if (this.fadingDeck) {
      const outgoing = this.fadingDeck;
      outgoing.gain.gain.cancelScheduledValues(now);
      outgoing.gain.gain.setValueCurveAtTime(buildCurve('out', 48), now, fadeDur);
      try {
        outgoing.src.stop(now + fadeDur + 0.06);
      } catch {
        // safe ignore
      }
    }

    if (withReverb && this.reverbSend && fadeDur >= 0.4) {
      const rev = this.reverbSend.gain;
      rev.cancelScheduledValues(now);
      rev.setValueAtTime(0, now);
      rev.linearRampToValueAtTime(0.28, now + fadeDur * 0.45);
      rev.linearRampToValueAtTime(0, now + fadeDur * 1.4);
    }

    this.activeDeck = incoming;
    this.isCrossfading = true;
    this.crossfadeLabel = label;
    this.playing = true;
    this.startLoop();
    this.emit();

    const oldDeck = this.fadingDeck;
    this.crossfadeTimerId = window.setTimeout(() => {
      this.killDeck(oldDeck);
      if (this.fadingDeck === oldDeck) this.fadingDeck = null;
      this.isCrossfading = false;
      this.crossfadeLabel = null;
      this.emit();
    }, Math.round(fadeDur * 1000) + 90);
  }

  public fadeOutAndStop(customSec?: number): void {
    if (!this.playing || !this.masterGain || !this.ctx || this.isFadingOut) return;
    const dur = clamp(customSec ?? this.fadeOutSec, 0.6, 10);
    const now = this.ctx.currentTime;
    const startVal = Math.max(0.01, this.masterGain.gain.value || this.volume);

    const curve = new Float32Array(new ArrayBuffer(64 * 4));
    for (let i = 0; i < 64; i++) {
      curve[i] = Math.max(0.0001, startVal * Math.cos((i / 63) * (Math.PI / 2)));
    }

    this.isFadingOut = true;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueCurveAtTime(curve, now, dur);
    this.emit();

    this.fadeOutTimerId = window.setTimeout(() => {
      this.stop();
    }, Math.round(dur * 1000) + 100);
  }

  private startLoop(): void {
    this.stopLoop();
    const tick = () => {
      if (!this.playing) return;
      const cur = this.getCurrentTime();
      const dur = this.audioBuffer?.duration ?? 0;

      // Live meter peak
      if (this.analyser && this.analyserData) {
        this.analyser.getByteTimeDomainData(this.analyserData);
        let peak = 0;
        for (let i = 0; i < this.analyserData.length; i += 2) {
          const v = Math.abs((this.analyserData[i] - 128) / 128);
          if (v > peak) peak = v;
        }
        this.level = clamp(peak * 1.85, 0, 1);
      }

      // Seamless loop check (Repeat Reff / Repeat Custom section continuously)
      if (
        this.loop?.enabled &&
        this.loop.endSec > this.loop.startSec + 0.5 &&
        cur >= this.loop.endSec - 0.14 &&
        performance.now() - this.lastLoopTriggerAt > 450
      ) {
        this.lastLoopTriggerAt = performance.now();
        this.crossfadeTo(this.loop.startSec, `Ulang ${this.loop.label}`, Math.min(0.45, this.crossfadeSec), false);
      } else if (dur > 0 && cur >= dur - 0.08 && !this.isFadingOut) {
        this.stop();
        return;
      }

      this.emit();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

export const smartAudioEngine = new SmartAudioEngine();
