/**
 * Generates original, royalty-free Indonesian worship demo assets so anyone can test
 * the complete karaoke pipeline end-to-end with 1 click:
 * - generateDemoWorshipMp3(): 36s MP3 HD 320kbps with embedded ID3v2.3 v3 markers,
 *   3-section lyrics, and per-line LRC timestamps (verified via read-back!).
 * - generateDemoKaraokeVideo(): real playable WebM karaoke video with burned-in
 *   on-screen lyrics changing on beat, ideal for testing Smart Scene-Change Frame
 *   Scan + Energy Map + Google AI Alignment before exporting to MP3 HD.
 */

import { KaraokeTrack, SyncedLyricLine } from '../types/karaoke';
import { exportTrimmedMp3WithMarkers } from './mp3Converter';
import { readEmbeddedMarkers } from './id3Markers';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const DEMO_TITLE = 'Kasih-Mu Besar (Demo Uji)';

const DEMO_LYRICS = {
  awal: 'Ku bersyukur atas kasih-Mu\nYang setia menjaga langkahku',
  reff: 'Kasih-Mu besar bagi jiwaku\nSungguh mulia nama-Mu Tuhan\nKu menyembah selamanya',
  akhir: 'Hanya bagi-Mu segala pujian\nKini dan selamanya, Amin',
};

const DEMO_MP3_SYNCED_LINES: SyncedLyricLine[] = [
  { timeSec: 2, text: 'Ku bersyukur atas kasih-Mu' },
  { timeSec: 7, text: 'Yang setia menjaga langkahku' },
  { timeSec: 12, text: 'Kasih-Mu besar bagi jiwaku' },
  { timeSec: 16, text: 'Sungguh mulia nama-Mu Tuhan' },
  { timeSec: 20, text: 'Ku menyembah selamanya' },
  { timeSec: 24, text: 'Hanya bagi-Mu segala pujian' },
  { timeSec: 29, text: 'Kini dan selamanya, Amin' },
];

// Warm worship progression in G major:
// AWAL  (00:00 - 00:12): soft G - D/F# - Em7 - Cadd9
// REFF  (00:12 - 00:24): soaring G - D - Em7 - C (richer strings & bass)
// AKHIR (00:24 - 00:36): gentle C - D - G - G (resolving cleanly into fade out)
const CHORDS_36S: { start: number; dur: number; bass: number; notes: number[]; energy: number }[] = [
  { start: 0, dur: 3, bass: 43, notes: [55, 59, 62, 67], energy: 0.45 },
  { start: 3, dur: 3, bass: 42, notes: [54, 57, 62, 66], energy: 0.5 },
  { start: 6, dur: 3, bass: 40, notes: [55, 59, 62, 64], energy: 0.55 },
  { start: 9, dur: 3, bass: 48, notes: [55, 60, 62, 64], energy: 0.6 },
  { start: 12, dur: 3, bass: 43, notes: [59, 62, 67, 71], energy: 0.94 },
  { start: 15, dur: 3, bass: 50, notes: [57, 62, 66, 69], energy: 0.96 },
  { start: 18, dur: 3, bass: 40, notes: [59, 62, 64, 67], energy: 0.96 },
  { start: 21, dur: 3, bass: 48, notes: [60, 64, 67, 72], energy: 0.9 },
  { start: 24, dur: 3, bass: 48, notes: [55, 60, 64, 67], energy: 0.58 },
  { start: 27, dur: 3, bass: 50, notes: [57, 62, 66, 69], energy: 0.5 },
  { start: 30, dur: 6, bass: 43, notes: [55, 59, 62, 67], energy: 0.4 },
];

function scheduleChords(
  ctx: BaseAudioContext,
  destination: AudioNode,
  chords: typeof CHORDS_36S,
  offsetSec = 0,
  reffStart = 12,
  reffEnd = 24
): void {
  const masterLp = ctx.createBiquadFilter();
  masterLp.type = 'lowpass';
  masterLp.frequency.value = 3400;
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.62;
  masterLp.connect(masterGain);
  masterGain.connect(destination);

  for (const ch of chords) {
    const start = offsetSec + ch.start;
    const bassOsc = ctx.createOscillator();
    const bassGain = ctx.createGain();
    bassOsc.type = 'triangle';
    bassOsc.frequency.value = midiToFreq(ch.bass);
    bassGain.gain.setValueAtTime(0.001, start);
    bassGain.gain.linearRampToValueAtTime(0.28 * ch.energy, start + 0.08);
    bassGain.gain.exponentialRampToValueAtTime(0.001, start + ch.dur);
    bassOsc.connect(bassGain);
    bassGain.connect(masterLp);
    bassOsc.start(start);
    bassOsc.stop(start + ch.dur + 0.05);

    for (const midi of ch.notes) {
      const freq = midiToFreq(midi);
      const pOsc = ctx.createOscillator();
      const pGain = ctx.createGain();
      pOsc.type = 'triangle';
      pOsc.frequency.value = freq;
      pGain.gain.setValueAtTime(0.001, start);
      pGain.gain.linearRampToValueAtTime(0.11 * ch.energy, start + 0.025);
      pGain.gain.exponentialRampToValueAtTime(0.001, start + ch.dur * 0.92);
      pOsc.connect(pGain);
      pGain.connect(masterLp);
      pOsc.start(start);
      pOsc.stop(start + ch.dur);

      for (const det of [-6, 6]) {
        const sOsc = ctx.createOscillator();
        const sGain = ctx.createGain();
        sOsc.type = 'sine';
        sOsc.frequency.value = freq;
        sOsc.detune.value = det;
        sGain.gain.setValueAtTime(0.001, start);
        sGain.gain.linearRampToValueAtTime(0.075 * ch.energy, start + 0.35);
        sGain.gain.linearRampToValueAtTime(0.001, start + ch.dur + 0.2);
        sOsc.connect(sGain);
        sGain.connect(masterLp);
        sOsc.start(start);
        sOsc.stop(start + ch.dur + 0.25);
      }
    }

    if (ch.start >= reffStart && ch.start < reffEnd) {
      const step = Math.max(0.5, ch.dur / 3);
      for (let b = 0; b < 3; b++) {
        const t = start + b * step;
        const mOsc = ctx.createOscillator();
        const mGain = ctx.createGain();
        mOsc.type = 'sine';
        mOsc.frequency.value = midiToFreq(ch.notes[b % ch.notes.length] + 12);
        mGain.gain.setValueAtTime(0.001, t);
        mGain.gain.linearRampToValueAtTime(0.09, t + 0.02);
        mGain.gain.exponentialRampToValueAtTime(0.001, t + Math.min(0.75, step * 0.9));
        mOsc.connect(mGain);
        mGain.connect(masterLp);
        mOsc.start(t);
        mOsc.stop(t + step);
      }
    }
  }
}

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
  scheduleChords(offline, offline.destination, CHORDS_36S, 0, 12, 24);
  const rendered = await offline.startRendering();

  const markers = { awal: 2, awalEnd: 12, reff: 12, reffEnd: 24, akhir: 24, endSec: 36 };

  const result = await exportTrimmedMp3WithMarkers(rendered, {
    title: DEMO_TITLE,
    markers,
    lyrics: DEMO_LYRICS,
    syncedLines: DEMO_MP3_SYNCED_LINES,
    crossfadeSec: 1.2,
    fadeOutSec: 3.5,
    trimFromAwal: false,
    bitrateKbps: 320,
    onProgress,
  });

  const check = readEmbeddedMarkers(await result.blob.arrayBuffer());
  const verifiedMarkersOk = Boolean(
    check?.markers &&
      check.markers.awal === 2 &&
      check.markers.awalEnd === 12 &&
      check.markers.reff === 12 &&
      check.markers.reffEnd === 24 &&
      check.markers.akhir === 24 &&
      check.syncedLines &&
      check.syncedLines.length === DEMO_MP3_SYNCED_LINES.length
  );

  const track: KaraokeTrack = {
    id: `demo-mp3-${Date.now().toString(36)}`,
    title: DEMO_TITLE,
    sourceType: 'mp3',
    fileName: `${DEMO_TITLE}.mp3`,
    fileSize: result.blob.size,
    duration: result.durationSec,
    markers: result.adjustedMarkers,
    crossfadeSec: 1.2,
    fadeOutSec: 3.5,
    lyrics: DEMO_LYRICS,
    syncedLines: result.adjustedSyncedLines ?? DEMO_MP3_SYNCED_LINES,
    hasEmbeddedMarkers: true,
    isExportedMp3: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { track, blob: result.blob, verifiedMarkersOk };
}

/**
 * Generates a real 12-second WebM karaoke video with burned-in Indonesian lyrics
 * changing across Intro -> AWAL -> REFF -> AKHIR so the user can test Smart Scene-Change
 * Frame Scan + Google AI Alignment directly on a video file before converting to MP3 HD!
 */
export async function generateDemoKaraokeVideo(
  onProgress?: (pct: number) => void
): Promise<File> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser ini tidak mendukung perekaman video demo WebM.');
  }

  const width = 640;
  const height = 360;
  const durationSec = 12;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');

  const videoStream = canvas.captureStream(15);
  const audioCtx = new AudioContext();
  await audioCtx.resume();
  const dest = audioCtx.createMediaStreamDestination();

  // 12s musical arc: 0-2s soft intro, 2-5s AWAL, 5-9s energetic REFF, 9-12s calm AKHIR
  const chords12 = [
    { start: 0, dur: 2, bass: 43, notes: [55, 59, 62, 67], energy: 0.35 },
    { start: 2, dur: 1.5, bass: 42, notes: [54, 57, 62, 66], energy: 0.5 },
    { start: 3.5, dur: 1.5, bass: 40, notes: [55, 59, 62, 64], energy: 0.56 },
    { start: 5, dur: 2, bass: 43, notes: [59, 62, 67, 71], energy: 0.96 },
    { start: 7, dur: 2, bass: 50, notes: [57, 62, 66, 69], energy: 0.95 },
    { start: 9, dur: 1.5, bass: 48, notes: [55, 60, 64, 67], energy: 0.52 },
    { start: 10.5, dur: 1.5, bass: 43, notes: [55, 59, 62, 67], energy: 0.34 },
  ];

  const cues = [
    { start: 0, end: 2, section: 'INTRO', color: '#94A3B8', text: '♫ Musik Intro ♫', sub: 'Kasih-Mu Besar (Karaoke Demo)' },
    { start: 2, end: 3.5, section: 'AWAL', color: '#10B981', text: 'Ku bersyukur atas kasih-Mu', sub: 'Yang setia menjaga langkahku' },
    { start: 3.5, end: 5, section: 'AWAL', color: '#10B981', text: 'Yang setia menjaga langkahku', sub: 'Menuju bagian Reff…' },
    { start: 5, end: 7, section: 'REFF', color: '#8B5CF6', text: 'Kasih-Mu besar bagi jiwaku', sub: 'Sungguh mulia nama-Mu Tuhan' },
    { start: 7, end: 9, section: 'REFF', color: '#8B5CF6', text: 'Ku menyembah selamanya', sub: 'Sungguh mulia nama-Mu Tuhan' },
    { start: 9, end: 10.6, section: 'AKHIR', color: '#F43F5E', text: 'Hanya bagi-Mu segala pujian', sub: 'Kini dan selamanya, Amin' },
    { start: 10.6, end: 12.1, section: 'AKHIR', color: '#F43F5E', text: 'Kini dan selamanya, Amin', sub: 'Fade Out Ending' },
  ];

  const combined = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : 'video/webm';
  const recorder = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 650_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const donePromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
  });

  recorder.start(200);
  scheduleChords(audioCtx, dest, chords12, audioCtx.currentTime + 0.05, 5, 9);

  const startedAt = performance.now();
  await new Promise<void>((resolve) => {
    const draw = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const cue = cues.find((c) => elapsed >= c.start && elapsed < c.end) ?? cues[cues.length - 1];

      // Clean worship stage backdrop
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, cue.section === 'REFF' ? '#1E1436' : cue.section === 'AKHIR' ? '#24121B' : '#0B1220');
      grad.addColorStop(1, '#07080C');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Subtle section header bar
      ctx.fillStyle = cue.color;
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`[${cue.section}]  ·  Kasih-Mu Besar`, width / 2, 72);

      // Main burned-in karaoke lyric
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(cue.text, width / 2, 185);

      // Next line preview
      ctx.fillStyle = 'rgba(226, 232, 240, 0.58)';
      ctx.font = '20px sans-serif';
      ctx.fillText(cue.sub, width / 2, 235);

      // Progress bar at bottom
      const pct = Math.min(1, elapsed / durationSec);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(60, 312, width - 120, 6);
      ctx.fillStyle = cue.color;
      ctx.fillRect(60, 312, (width - 120) * pct, 6);

      onProgress?.(Math.min(99, Math.round(pct * 100)));

      if (elapsed >= durationSec) {
        resolve();
        return;
      }
      window.setTimeout(draw, 66);
    };
    draw();
  });

  recorder.stop();
  const blob = await donePromise;
  void audioCtx.close();
  onProgress?.(100);
  return new File([blob], 'Kasih-Mu Besar (Video Karaoke Demo).webm', { type: 'video/webm' });
}
