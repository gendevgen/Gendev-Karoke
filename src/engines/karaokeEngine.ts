/**
 * Studio Dual-Deck Equal-Power Cosine Crossfade Engine.
 *
 * Features:
 * - Decodes MP4/WebM/MOV video audio OR MP3/WAV/M4A into high-precision AudioBuffer.
 * - True equal-power cosine crossfade (cos(t * pi/2) / sin(t * pi/2)) between two decks
 *   when jumping between AWAL, REFF, and AKHIR — zero pop, zero hard cut, zero loudness dip.
 * - Subtle highpassed hall reverb bloom automatically swells during transitions for extra silkiness.
 * - Smooth cosine fade-out on manual FADE OUT button or automatically when reaching endSec.
 * - Zero auto-looping: plays straight through to the end unless the operator clicks a marker.
 */

import { KaraokeEngineSnapshot, KaraokeMarkers, MarkerKey, clamp } from '../types/karaoke';

interface ActiveDeck {
  src: AudioBufferSourceNode;
  gain: GainNode;
  startCtxTime: number;
  startOffsetSec: number;
}

function createReverbImpulse(ctx: AudioContext, durationSec = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * durationSec);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 2.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return buf;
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

function extractWaveformPeaks(buffer: AudioBuffer, bars = 160): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const step = Math.max(1, Math.floor(ch0.length / bars));
  const raw: number[] = [];
  let maxVal = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * step;
    const end = Math.min(ch0.length, start + step);
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 120));
    for (let j = start; j < end; j += stride) {
      const v = (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5;
      if (v > peak) peak = v;
    }
    raw.push(peak);
    if (peak > maxVal) maxVal = peak;
  }

  return raw.map((v) => clamp(v / maxVal, 0.06, 1));
}

export class KaraokeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private transitionReverbGain: GainNode | null = null;
  private mixBus: GainNode | null = null;

  private audioBuffer: AudioBuffer | null = null;
  private peaks: number[] = [];
  private activeDeck: ActiveDeck | null = null;
  private fadingDeck: ActiveDeck | null = null;

  private playing = false;
  private decoding = false;
  private decodeError: string | null = null;
  private pausedAtSec = 0;
  private volume = 0.92;
  private crossfadeSec = 1.2;
  private fadeOutSec = 3.5;
  private markers: KaraokeMarkers = { awal: 0, reff: 0, akhir: 0, endSec: 0 };

  private isCrossfading = false;
  private crossfadeTarget: MarkerKey | null = null;
  private crossfadeTimerId: number | null = null;
  private isFadingOut = false;
  private fadeOutTimerId: number | null = null;

  private rafId: number | null = null;
  private level = 0;
  private listeners: Set<(snap: KaraokeEngineSnapshot) => void> = new Set();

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
      limiter.attack.value = 0.005;
      limiter.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = this.volume;
      this.masterGain = master;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      this.analyser = analyser;
      this.analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      // Subtle hall reverb tail exclusively swells smoothly during marker crossfades!
      const revSend = ctx.createGain();
      revSend.gain.value = 0;
      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 280;
      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx, 2.4);
      const revOut = ctx.createGain();
      revOut.gain.value = 0.42;

      mixBus.connect(limiter);
      limiter.connect(master);
      master.connect(analyser);
      analyser.connect(ctx.destination);

      mixBus.connect(revSend);
      revSend.connect(hpf);
      hpf.connect(convolver);
      convolver.connect(revOut);
      revOut.connect(limiter);

      this.transitionReverbGain = revSend;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public subscribe(listener: (snap: KaraokeEngineSnapshot) => void): () => void {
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

  public getAudioBuffer(): AudioBuffer | null {
    return this.audioBuffer;
  }

  public getCurrentTime(): number {
    if (!this.audioBuffer) return 0;
    if (this.playing && this.activeDeck && this.ctx) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.activeDeck.startCtxTime);
      return clamp(this.activeDeck.startOffsetSec + elapsed, 0, this.audioBuffer.duration);
    }
    return clamp(this.pausedAtSec, 0, this.audioBuffer.duration);
  }

  private detectActiveMarker(timeSec: number): MarkerKey | null {
    if (!this.audioBuffer) return null;
    if (this.markers.akhir > 0 && timeSec >= this.markers.akhir - 0.15) return 'akhir';
    if (this.markers.reff > 0 && timeSec >= this.markers.reff - 0.15) return 'reff';
    return 'awal';
  }

  public getSnapshot(): KaraokeEngineSnapshot {
    const currentTime = this.getCurrentTime();
    return {
      loaded: Boolean(this.audioBuffer),
      decoding: this.decoding,
      decodeError: this.decodeError,
      playing: this.playing,
      currentTime,
      duration: this.audioBuffer?.duration ?? 0,
      activeMarker: this.detectActiveMarker(currentTime),
      isCrossfading: this.isCrossfading,
      crossfadeTarget: this.crossfadeTarget,
      isFadingOut: this.isFadingOut,
      level: this.level,
      volume: this.volume,
      peaks: this.peaks,
    };
  }

  public syncSettings(markers: KaraokeMarkers, crossfadeSec: number, fadeOutSec: number): void {
    this.markers = markers;
    this.crossfadeSec = clamp(crossfadeSec, 0.4, 3.5);
    this.fadeOutSec = clamp(fadeOutSec, 1.0, 8.0);
    this.emit();
  }

  public setVolume(vol: number): void {
    this.volume = clamp(vol, 0, 1);
    if (this.masterGain && this.ctx && !this.isFadingOut) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
    this.emit();
  }

  public async loadBlob(blob: Blob): Promise<number> {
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
      this.peaks = extractWaveformPeaks(decoded, 160);
      this.pausedAtSec = 0;
      this.decoding = false;
      this.decodeError = null;
      this.emit();
      return decoded.duration;
    } catch {
      this.decoding = false;
      this.decodeError =
        'Audio dari file ini tidak dapat dibaca browser. Gunakan format MP4 (H.264/AAC), MP3, WAV, atau M4A.';
      this.emit();
      throw new Error(this.decodeError);
    }
  }

  private clearTransitionTimers(): void {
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
    const buffer = this.audioBuffer!;
    const mixBus = this.mixBus!;

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(initialGain, ctx.currentTime);

    src.connect(gain);
    gain.connect(mixBus);

    const safeOffset = clamp(offsetSec, 0, Math.max(0, buffer.duration - 0.05));
    const startCtxTime = ctx.currentTime + 0.015;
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
    this.clearTransitionTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.resetMasterVolume();

    const startOffset =
      fromSec !== undefined
        ? clamp(fromSec, 0, Math.max(0, this.audioBuffer.duration - 0.1))
        : this.pausedAtSec >= Math.max(0, this.markers.endSec - 0.4)
          ? this.markers.awal
          : this.pausedAtSec;

    const deck = this.spawnDeck(startOffset, 0.001);
    const now = ctx.currentTime;
    deck.gain.gain.setValueAtTime(0.001, now);
    deck.gain.gain.linearRampToValueAtTime(1, now + 0.035); // anti-pop gentle attack

    this.activeDeck = deck;
    this.playing = true;
    this.isCrossfading = false;
    this.crossfadeTarget = null;
    this.startLoop();
    this.emit();
  }

  public pause(): void {
    if (!this.playing) return;
    this.pausedAtSec = this.getCurrentTime();
    this.clearTransitionTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.playing = false;
    this.isCrossfading = false;
    this.crossfadeTarget = null;
    this.isFadingOut = false;
    this.level = 0;
    this.stopLoop();
    this.emit();
  }

  public stop(): void {
    this.clearTransitionTimers();
    this.killDeck(this.activeDeck);
    this.killDeck(this.fadingDeck);
    this.activeDeck = null;
    this.fadingDeck = null;
    this.playing = false;
    this.pausedAtSec = this.markers.awal || 0;
    this.isCrossfading = false;
    this.crossfadeTarget = null;
    this.isFadingOut = false;
    this.level = 0;
    this.resetMasterVolume();
    this.stopLoop();
    this.emit();
  }

  public seek(sec: number): void {
    if (!this.audioBuffer) return;
    const target = clamp(sec, 0, Math.max(0, this.audioBuffer.duration - 0.05));
    if (this.playing) {
      this.crossfadeToTime(target, null, 0.35);
    } else {
      this.pausedAtSec = target;
      this.emit();
    }
  }

  /**
   * Studio Equal-Power Cosine Crossfade to one of the 3 markers (AWAL, REFF, AKHIR).
   * Guarantees smooth, musical transition without hard cuts or volume dips!
   */
  public jumpToMarker(key: MarkerKey): void {
    if (!this.audioBuffer) return;
    const target = clamp(this.markers[key], 0, Math.max(0, this.audioBuffer.duration - 0.1));
    if (!this.playing) {
      this.play(target);
      return;
    }
    this.crossfadeToTime(target, key, this.crossfadeSec);
  }

  private crossfadeToTime(targetSec: number, markerKey: MarkerKey | null, durationSec: number): void {
    if (!this.audioBuffer) return;
    const ctx = this.ensureContext();
    this.clearTransitionTimers();
    this.resetMasterVolume();

    // Clean any previously lingering fading deck
    this.killDeck(this.fadingDeck);
    this.fadingDeck = this.activeDeck;

    const fadeDur = clamp(durationSec, 0.18, 4.0);
    const now = ctx.currentTime + 0.015;

    // Incoming deck smoothly follows sine equal-power curve
    const incoming = this.spawnDeck(targetSec, 0.001);
    incoming.gain.gain.cancelScheduledValues(now);
    incoming.gain.gain.setValueCurveAtTime(buildCurve('in', 64), now, fadeDur);

    // Outgoing deck smoothly follows cosine equal-power curve
    if (this.fadingDeck) {
      const outgoing = this.fadingDeck;
      outgoing.gain.gain.cancelScheduledValues(now);
      outgoing.gain.gain.setValueCurveAtTime(buildCurve('out', 64), now, fadeDur);
      try {
        outgoing.src.stop(now + fadeDur + 0.08);
      } catch {
        // safe ignore
      }
    }

    // Subtle hall reverb bloom bridges harmonic changes seamlessly!
    if (this.transitionReverbGain && fadeDur >= 0.45) {
      const rev = this.transitionReverbGain.gain;
      rev.cancelScheduledValues(now);
      rev.setValueAtTime(0.0, now);
      rev.linearRampToValueAtTime(0.32, now + fadeDur * 0.45);
      rev.linearRampToValueAtTime(0.0, now + fadeDur * 1.45);
    }

    this.activeDeck = incoming;
    this.isCrossfading = true;
    this.crossfadeTarget = markerKey;
    this.playing = true;
    this.startLoop();
    this.emit();

    const oldDeck = this.fadingDeck;
    this.crossfadeTimerId = window.setTimeout(() => {
      this.killDeck(oldDeck);
      if (this.fadingDeck === oldDeck) this.fadingDeck = null;
      this.isCrossfading = false;
      this.crossfadeTarget = null;
      this.emit();
    }, Math.round(fadeDur * 1000) + 120);
  }

  public fadeOutAndStop(customDurationSec?: number): void {
    if (!this.playing || !this.masterGain || !this.ctx || this.isFadingOut) return;
    const dur = clamp(customDurationSec ?? this.fadeOutSec, 0.6, 10);
    const now = this.ctx.currentTime;
    const startVal = Math.max(0.01, this.masterGain.gain.value || this.volume);

    const curve = new Float32Array(new ArrayBuffer(64 * 4));
    for (let i = 0; i < 64; i++) {
      const t = i / 63;
      curve[i] = Math.max(0.0001, startVal * Math.cos(t * (Math.PI / 2)));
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
      const endPoint =
        this.markers.endSec > 0 && this.audioBuffer
          ? Math.min(this.markers.endSec, this.audioBuffer.duration)
          : this.audioBuffer?.duration ?? 0;

      // Live meter peak
      if (this.analyser && this.analyserData) {
        this.analyser.getByteTimeDomainData(this.analyserData);
        let peak = 0;
        for (let i = 0; i < this.analyserData.length; i += 2) {
          const v = Math.abs((this.analyserData[i] - 128) / 128);
          if (v > peak) peak = v;
        }
        this.level = clamp(peak * 1.9, 0, 1);
      }

      // Automatic silky Fade Out when approaching the Ending!
      if (!this.isFadingOut && endPoint > 2 && cur >= endPoint - this.fadeOutSec) {
        const remaining = Math.max(0.6, endPoint - cur);
        this.fadeOutAndStop(remaining);
      } else if (endPoint > 0 && cur >= endPoint - 0.05 && !this.isFadingOut) {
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

export const karaokeEngine = new KaraokeEngine();
