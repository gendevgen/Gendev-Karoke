/**
 * Client-side helper to prepare compact mono audio (32 kbps MP3) and optional
 * timestamped JPEG frames from a karaoke video, then call the server-side
 * Google AI alignment route (/api/ai/align-markers).
 */

import * as lame from '@breezystack/lamejs';
import { KaraokeLyrics, KaraokeMarkers } from '../types/karaoke';

export interface AiAlignResult {
  markers: KaraokeMarkers;
  lyrics: KaraokeLyrics;
  notes: string;
}

export interface VideoFrameSample {
  timeSec: number;
  dataBase64: string;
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
 * Downmixes & downsamples AudioBuffer into a tiny 16kHz mono 32kbps MP3 (~240 KB/min)
 * so even large MP4 karaoke videos upload cleanly and quickly for AI analysis.
 */
async function encodeCompactAnalysisMp3(buffer: AudioBuffer): Promise<string> {
  const targetRate = 16000;
  const maxDuration = Math.min(buffer.duration, 900); // cap at 15 min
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
 * Samples evenly spaced lightweight JPEG frames from a karaoke video so Gemini
 * can read on-screen lyrics along with exact timestamps.
 */
async function captureVideoFrames(
  videoUrl: string,
  durationSec: number,
  maxFrames = 8
): Promise<VideoFrameSample[]> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = videoUrl;

    const frames: VideoFrameSample[] = [];
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      resolve(frames);
    };

    const guardTimer = window.setTimeout(finish, 9000);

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
          const vw = video.videoWidth || 480;
          const vh = video.videoHeight || 270;
          const targetW = 420;
          const targetH = Math.max(120, Math.round((vh / vw) * targetW));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            window.clearTimeout(guardTimer);
            finish();
            return;
          }

          const safeDur = Math.max(2, Math.min(durationSec, video.duration || durationSec));
          for (let i = 0; i < maxFrames; i++) {
            const ratio = (i + 0.5) / maxFrames;
            const timeSec = Math.round(ratio * safeDur * 10) / 10;

            const ok = await new Promise<boolean>((seekResolve) => {
              const t = window.setTimeout(() => seekResolve(false), 1100);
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
            ctx.drawImage(video, 0, 0, targetW, targetH);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.55);
            const comma = dataUrl.indexOf(',');
            if (comma > 0) {
              frames.push({ timeSec, dataBase64: dataUrl.slice(comma + 1) });
            }
          }
        } catch {
          // frame extraction is strictly optional enhancement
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
  onStatus?: (label: string) => void;
}): Promise<AiAlignResult> {
  params.onStatus?.('Menyiapkan audio ringkas untuk AI…');
  const audioBase64 = await encodeCompactAnalysisMp3(params.buffer);

  let frames: VideoFrameSample[] = [];
  if (params.videoUrl) {
    params.onStatus?.('Membaca cuplikan lirik dari video…');
    frames = await captureVideoFrames(params.videoUrl, params.buffer.duration, 8);
  }

  params.onStatus?.('AI Google menganalisis menit:detik & lirik…');
  const res = await fetch('/api/ai/align-markers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.title,
      durationSec: Math.min(params.buffer.duration, 900),
      audioBase64,
      audioMimeType: 'audio/mpeg',
      existingLyrics: params.existingLyrics,
      frames,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    markers?: KaraokeMarkers;
    lyrics?: KaraokeLyrics;
    notes?: string;
  };

  if (!res.ok || !data.markers) {
    throw new Error(data.error || `Analisis AI gagal (${res.status}).`);
  }

  return {
    markers: data.markers,
    lyrics: data.lyrics ?? { awal: '', reff: '', akhir: '' },
    notes: data.notes ?? '',
  };
}
