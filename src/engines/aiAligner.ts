/**
 * Client-side multimodal preprocessing for Google AI karaoke synchronization:
 * 1. Compact 16kHz mono 32kbps MP3 audio encoder (~240 KB/min).
 * 2. RMS Musical Energy Curve (helps detect intro -> Reff -> Ending on minus-one tracks!).
 * 3. Smart Scene-Change Frame Scan (compares pixel diffs in the lyric zone so frames
 *    are captured right whenever on-screen karaoke text changes!).
 */

import * as lame from '@breezystack/lamejs';
import {
  GroundingSource,
  KaraokeLyrics,
  KaraokeMarkers,
  SyncedLyricLine,
} from '../types/karaoke';

export interface AiAlignResult {
  markers: KaraokeMarkers;
  lyrics: KaraokeLyrics;
  syncedLines: SyncedLyricLine[];
  notes: string;
  sources: GroundingSource[];
  scannedFrameCount: number;
}

export interface VideoFrameSample {
  timeSec: number;
  dataBase64: string;
}

export interface EnergyPoint {
  timeSec: number;
  level: number; // 0..100 normalized RMS
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Computes a lightweight 0..100 RMS energy curve (every 2–4s depending on length)
 * so Gemini can spot verse/chorus/outro dynamics even on instrumental minus-one tracks.
 */
function computeEnergyCurve(buffer: AudioBuffer, maxPoints = 60): EnergyPoint[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const duration = Math.min(buffer.duration, 900);
  const stepSec = Math.max(2, Math.ceil(duration / maxPoints));
  const points: EnergyPoint[] = [];
  let maxRms = 0.0001;

  for (let t = 0; t < duration; t += stepSec) {
    const start = Math.floor(t * buffer.sampleRate);
    const end = Math.min(ch0.length, Math.floor((t + stepSec) * buffer.sampleRate));
    if (end <= start) break;
    const stride = Math.max(1, Math.floor((end - start) / 1600));
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += stride) {
      const sample = ((ch0[i] ?? 0) + (ch1[i] ?? 0)) * 0.5;
      sumSq += sample * sample;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    if (rms > maxRms) maxRms = rms;
    points.push({ timeSec: Math.round(t * 10) / 10, level: rms });
  }

  return points.map((p) => ({
    timeSec: p.timeSec,
    level: Math.round((p.level / maxRms) * 100),
  }));
}

async function encodeCompactAnalysisMp3(buffer: AudioBuffer): Promise<string> {
  const targetRate = 16000;
  const maxDuration = Math.min(buffer.duration, 900);
  const outLength = Math.max(1152, Math.floor(maxDuration * targetRate));

  const offline = new OfflineAudioContext(1, outLength, targetRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0, 0, maxDuration);
  const monoBuf = await offline.startRendering();
  const ch = monoBuf.getChannelData(0);

  const mod = lame as unknown as {
    Mp3Encoder?: new (channels: number, sampleRate: number, kbps: number) => {
      encodeBuffer: (left: Int16Array) => Uint8Array | Int8Array;
      flush: () => Uint8Array | Int8Array;
    };
    default?: {
      Mp3Encoder?: new (channels: number, sampleRate: number, kbps: number) => {
        encodeBuffer: (left: Int16Array) => Uint8Array | Int8Array;
        flush: () => Uint8Array | Int8Array;
      };
    };
  };
  const EncoderCtor = mod.Mp3Encoder ?? mod.default?.Mp3Encoder;
  if (!EncoderCtor) {
    throw new Error('Encoder audio analisis tidak tersedia pada browser ini.');
  }

  const encoder = new EncoderCtor(1, targetRate, 32);
  const blockSize = 1152;
  const pcm = new Int16Array(blockSize);
  const chunks: Uint8Array[] = [];

  for (let i = 0; i < ch.length; i += blockSize) {
    const len = Math.min(blockSize, ch.length - i);
    const view = len === blockSize ? pcm : new Int16Array(len);
    for (let j = 0; j < len; j++) {
      const s = Math.max(-1, Math.min(1, ch[i + j] ?? 0));
      view[j] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    const enc = encoder.encodeBuffer(view);
    if (enc.length > 0) {
      chunks.push(new Uint8Array(enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength)));
    }
  }
  const flushed = encoder.flush();
  if (flushed.length > 0) {
    chunks.push(
      new Uint8Array(flushed.buffer.slice(flushed.byteOffset, flushed.byteOffset + flushed.byteLength))
    );
  }

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }

  return uint8ToBase64(merged);
}

/**
 * Smart Scene-Change Frame Scan:
 * Probes ~24 evenly spaced frames across the karaoke video, compares grayscale pixel
 * difference in the lyric region against the last captured frame, and keeps up to
 * `maxCaptures` crisp frames representing actual lyric text changes!
 */
async function smartScanVideoFrames(
  videoUrl: string,
  durationSec: number,
  maxCaptures = 14
): Promise<VideoFrameSample[]> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = videoUrl;

    const captured: VideoFrameSample[] = [];
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      resolve(captured);
    };

    const guardTimer = window.setTimeout(finish, 14000);

    video.addEventListener(
      'error',
      () => {
        window.clearTimeout(guardTimer);
        finish();
      },
      { once: true }
    );

    video.addEventListener(
      'loadedmetadata',
      async () => {
        try {
          const vw = video.videoWidth || 640;
          const vh = video.videoHeight || 360;
          const targetW = 480;
          const targetH = Math.max(140, Math.round((vh / vw) * targetW));

          const fullCanvas = document.createElement('canvas');
          fullCanvas.width = targetW;
          fullCanvas.height = targetH;
          const fullCtx = fullCanvas.getContext('2d');

          const diffW = 64;
          const diffH = 36;
          const diffCanvas = document.createElement('canvas');
          diffCanvas.width = diffW;
          diffCanvas.height = diffH;
          const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });

          if (!fullCtx || !diffCtx) {
            window.clearTimeout(guardTimer);
            finish();
            return;
          }

          const safeDur = Math.max(2, Math.min(durationSec, video.duration || durationSec));
          const probeCount = Math.min(28, Math.max(10, Math.round(safeDur / 4)));
          let lastGray: Float32Array | null = null;
          let lastCapturedSec = -999;

          for (let i = 0; i < probeCount; i++) {
            const ratio = i / Math.max(1, probeCount - 1);
            const timeSec = Math.round(Math.min(safeDur - 0.15, Math.max(0.2, ratio * safeDur)) * 10) / 10;

            const ok = await new Promise<boolean>((seekResolve) => {
              const t = window.setTimeout(() => seekResolve(false), 950);
              const onSeeked = () => {
                window.clearTimeout(t);
                seekResolve(true);
              };
              video.addEventListener('seeked', onSeeked, { once: true });
              try {
                video.currentTime = timeSec;
              } catch {
                window.clearTimeout(t);
                seekResolve(false);
              }
            });

            if (!ok) continue;

            // Compute grayscale MAD on the center/lower area where karaoke lyrics usually appear
            diffCtx.drawImage(video, 0, Math.floor(vh * 0.2), vw, Math.floor(vh * 0.72), 0, 0, diffW, diffH);
            const imgData = diffCtx.getImageData(0, 0, diffW, diffH).data;
            const gray = new Float32Array(diffW * diffH);
            for (let p = 0; p < gray.length; p++) {
              const o = p * 4;
              gray[p] = imgData[o] * 0.299 + imgData[o + 1] * 0.587 + imgData[o + 2] * 0.114;
            }

            let shouldCapture = false;
            if (!lastGray) {
              shouldCapture = true;
            } else {
              let diffSum = 0;
              for (let p = 0; p < gray.length; p++) {
                diffSum += Math.abs(gray[p] - lastGray[p]);
              }
              const mad = diffSum / gray.length;
              // Capture when lyric screen noticeably changes, or periodically every ~18% of duration
              const timeGap = timeSec - lastCapturedSec;
              if (mad > 6.5 || timeGap > safeDur * 0.2) {
                shouldCapture = true;
              }
            }

            if (shouldCapture && captured.length < maxCaptures) {
              fullCtx.drawImage(video, 0, 0, targetW, targetH);
              const dataUrl = fullCanvas.toDataURL('image/jpeg', 0.58);
              const comma = dataUrl.indexOf(',');
              if (comma > 0) {
                captured.push({ timeSec, dataBase64: dataUrl.slice(comma + 1) });
                lastGray = gray;
                lastCapturedSec = timeSec;
              }
            }
          }
        } catch {
          // frame scanning is a safe enhancement
        } finally {
          window.clearTimeout(guardTimer);
          finish();
        }
      },
      { once: true }
    );
  });
}

export async function alignMarkersAndLyricsWithAI(params: {
  title: string;
  buffer: AudioBuffer;
  videoUrl?: string | null;
  existingLyrics?: KaraokeLyrics;
  useSearchGrounding?: boolean;
  onStatus?: (label: string) => void;
}): Promise<AiAlignResult> {
  params.onStatus?.('Menghitung energi musik & menyiapkan audio…');
  const energyCurve = computeEnergyCurve(params.buffer, 56);
  const audioBase64 = await encodeCompactAnalysisMp3(params.buffer);

  let frames: VideoFrameSample[] = [];
  if (params.videoUrl) {
    params.onStatus?.('Smart Scan mendeteksi pergantian lirik video…');
    frames = await smartScanVideoFrames(params.videoUrl, params.buffer.duration, 14);
  }

  params.onStatus?.(
    params.useSearchGrounding
      ? 'AI Google mencari referensi & menyelaraskan lirik…'
      : 'AI Google menyelaraskan menit:detik & lirik…'
  );

  const res = await fetch('/api/ai/align-markers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.title,
      durationSec: Math.min(params.buffer.duration, 900),
      audioBase64,
      audioMimeType: 'audio/mpeg',
      existingLyrics: params.existingLyrics,
      energyCurve,
      frames,
      useSearchGrounding: Boolean(params.useSearchGrounding),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    markers?: KaraokeMarkers;
    lyrics?: KaraokeLyrics;
    syncedLines?: SyncedLyricLine[];
    notes?: string;
    sources?: GroundingSource[];
  };

  if (!res.ok || !data.markers) {
    throw new Error(data.error || `Analisis AI gagal (${res.status}).`);
  }

  return {
    markers: data.markers,
    lyrics: data.lyrics ?? { awal: '', reff: '', akhir: '' },
    syncedLines: Array.isArray(data.syncedLines) ? data.syncedLines : [],
    notes: data.notes ?? '',
    sources: Array.isArray(data.sources) ? data.sources : [],
    scannedFrameCount: frames.length,
  };
}
