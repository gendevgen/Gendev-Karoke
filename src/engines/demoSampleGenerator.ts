/**
 * Generates an original, royalty-free 36-second Indonesian worship ballad sample
 * using Web Audio OfflineAudioContext, encodes it through our real 320kbps MP3 HD
 * converter with embedded ID3v2.3 AWAL/REFF/AKHIR markers and original lyrics,
 * so anyone can test the full software pipeline end-to-end with 1 click.
 */

import { KaraokeTrack } from '../types/karaoke';
import { exportTrimmedMp3WithMarkers } from './mp3Converter';
import { readEmbeddedMarkers } from './id3Markers';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Warm worship progression in G major:
// AWAL  (00:00 - 00:12): soft G - D/F# - Em7 - Cadd9
// REFF  (00:12 - 00:24): soaring G - D - Em7 - C (richer strings & bass)
// AKHIR (00:24 - 00:36): gentle C - D - G - G (resolving cleanly into fade out)
const CHORDS: { start: number; dur: number; bass: number; notes: number[]; energy: number }[] = [
  // AWAL
  { start: 0, dur: 3, bass: 43, notes: [55, 59, 62, 67], energy: 0.48 },
  { start: 3, dur: 3, bass: 42, notes: [54, 57, 62, 66], energy: 0.5 },
  { start: 6, dur: 3, bass: 40, notes: [55, 59, 62, 64], energy: 0.55 },
  { start: 9, dur: 3, bass: 48, notes: [55, 60, 62, 64], energy: 0.6 },
  // REFF (fuller & brighter so crossfade transitions are unmistakably clear!)
  { start: 12, dur: 3, bass: 43, notes: [59, 62, 67, 71], energy: 0.92 },
  { start: 15, dur: 3, bass: 50, notes: [57, 62, 66, 69], energy: 0.95 },
  { start: 18, dur: 3, bass: 40, notes: [59, 62, 64, 67], energy: 0.95 },
  { start: 21, dur: 3, bass: 48, notes: [60, 64, 67, 72], energy: 0.9 },
  // AKHIR
  { start: 24, dur: 3, bass: 48, notes: [55, 60, 64, 67], energy: 0.58 },
  { start: 27, dur: 3, bass: 50, notes: [57, 62, 66, 69], energy: 0.5 },
  { start: 30, dur: 6, bass: 43, notes: [55, 59, 62, 67], energy: 0.42 },
];

export interface DemoGenerationResult {
  track: KaraokeTrack;
  blob: Blob;
  verifiedMarkersOk: boolean;
}

export async function generateDemoWorshipMp3(
  onProgress?: (pct: number) => void
): Promise<DemoGenerationResult> {
  const sampleRate = 44100;
  const durationSec = 36;
  const offline = new OfflineAudioContext(2, sampleRate * durationSec, sampleRate);

  // Subtle master lowpass to keep synth warm and pleasant
  const masterLp = offline.createBiquadFilter();
  masterLp.type = 'lowpass';
  masterLp.frequency.value = 3400;
  const masterGain = offline.createGain();
  masterGain.gain.value = 0.65;
  masterLp.connect(masterGain);
  masterGain.connect(offline.destination);

  for (const ch of CHORDS) {
    // 1. Warm Bass
    const bassOsc = offline.createOscillator();
    const bassGain = offline.createGain();
    bassOsc.type = 'triangle';
    bassOsc.frequency.value = midiToFreq(ch.bass);
    bassGain.gain.setValueAtTime(0.001, ch.start);
    bassGain.gain.linearRampToValueAtTime(0.28 * ch.energy, ch.start + 0.08);
    bassGain.gain.exponentialRampToValueAtTime(0.001, ch.start + ch.dur);
    bassOsc.connect(bassGain);
    bassGain.connect(masterLp);
    bassOsc.start(ch.start);
    bassOsc.stop(ch.start + ch.dur + 0.05);

    // 2. Warm Detuned Pad + Piano-like attack
    for (const midi of ch.notes) {
      const freq = midiToFreq(midi);

      // Soft piano arpeggio/chord attack
      const pOsc = offline.createOscillator();
      const pGain = offline.createGain();
      pOsc.type = 'triangle';
      pOsc.frequency.value = freq;
      pGain.gain.setValueAtTime(0.001, ch.start);
      pGain.gain.linearRampToValueAtTime(0.11 * ch.energy, ch.start + 0.025);
      pGain.gain.exponentialRampToValueAtTime(0.001, ch.start + ch.dur * 0.92);
      pOsc.connect(pGain);
      pGain.connect(masterLp);
      pOsc.start(ch.start);
      pOsc.stop(ch.start + ch.dur);

      // Shimmering worship pad sustain
      for (const det of [-6, 6]) {
        const sOsc = offline.createOscillator();
        const sGain = offline.createGain();
        sOsc.type = 'sine';
        sOsc.frequency.value = freq;
        sOsc.detune.value = det;
        sGain.gain.setValueAtTime(0.001, ch.start);
        sGain.gain.linearRampToValueAtTime(0.075 * ch.energy, ch.start + 0.45);
        sGain.gain.linearRampToValueAtTime(0.001, ch.start + ch.dur + 0.25);
        sOsc.connect(sGain);
        sGain.connect(masterLp);
        sOsc.start(ch.start);
        sOsc.stop(ch.start + ch.dur + 0.3);
      }
    }

    // Subtle bell pulse in REFF section so listener clearly hears the section energy shift
    if (ch.start >= 12 && ch.start < 24) {
      for (let b = 0; b < 3; b++) {
        const t = ch.start + b;
        const mOsc = offline.createOscillator();
        const mGain = offline.createGain();
        mOsc.type = 'sine';
        mOsc.frequency.value = midiToFreq(ch.notes[b % ch.notes.length] + 12);
        mGain.gain.setValueAtTime(0.001, t);
        mGain.gain.linearRampToValueAtTime(0.09, t + 0.02);
        mGain.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
        mOsc.connect(mGain);
        mGain.connect(masterLp);
        mOsc.start(t);
        mOsc.stop(t + 0.8);
      }
    }
  }

  const rendered = await offline.startRendering();

  const title = 'Kasih-Mu Besar (Demo Uji)';
  const markers = { awal: 0, awalEnd: 12, reff: 12, reffEnd: 24, akhir: 24, endSec: 36 };
  const lyrics = {
    awal: 'Ku bersyukur atas kasih-Mu\nYang setia menjaga langkahku',
    reff: 'Kasih-Mu besar bagi jiwaku\nSungguh mulia nama-Mu Tuhan\nKu menyembah selamanya',
    akhir: 'Hanya bagi-Mu segala pujian\nKini dan selamanya, Amin',
  };

  const result = await exportTrimmedMp3WithMarkers(rendered, {
    title,
    markers,
    lyrics,
    crossfadeSec: 1.2,
    fadeOutSec: 3.5,
    trimFromAwal: false,
    bitrateKbps: 320,
    onProgress,
  });

  // Self-verify the generated MP3 ID3v2.3 tags read back identically!
  const check = readEmbeddedMarkers(await result.blob.arrayBuffer());
  const verifiedMarkersOk = Boolean(
    check?.markers &&
      check.markers.reff === 12 &&
      check.markers.akhir === 24 &&
      check.lyrics?.reff === lyrics.reff
  );

  const track: KaraokeTrack = {
    id: `demo-mp3-${Date.now().toString(36)}`,
    title,
    sourceType: 'mp3',
    fileName: `${title}.mp3`,
    fileSize: result.blob.size,
    duration: result.durationSec,
    markers: result.adjustedMarkers,
    crossfadeSec: 1.2,
    fadeOutSec: 3.5,
    lyrics,
    hasEmbeddedMarkers: true,
    isExportedMp3: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { track, blob: result.blob, verifiedMarkersOk };
}
