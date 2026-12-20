/**
 * Real Full-Video Adaptive OCR Pipeline for Gendev Smart Karaoke.
 *
 * Designed for low-spec hardware (Intel Celeron N4020 / 4 GB RAM):
 * - Processes ONE video frame at a time (never loads the entire video into RAM).
 * - Adaptive sampling across the ENTIRE frame (not just lyric strip!) using pixel MAD diff
 *   so short-lived text appearances are captured while static stretches are skipped.
 * - Supports TWO real OCR engines:
 *   1. Offline CPU Tesseract.js ('ind+eng' — runs 100% locally in browser/EXE/APK).
 *   2. Google AI Vision OCR (/api/ai/ocr-frames — high-accuracy Indonesian reading).
 * - Deduplicates identical adjacent frames by extending endSec, preserves reappearances
 *   at later timestamps, and retains ALL text (including low-confidence and non-lyric text).
 */

import { createWorker } from 'tesseract.js';
import {
  OcrCategory,
  OcrEntry,
  classifyOcrText,
  roundTenth,
  uid,
} from '../types/smartKaraoke';

export interface SampledVideoFrame {
  timeSec: number;
  width: number;
  height: number;
  dataUrl: string; // full JPEG for OCR
  thumbUrl: string; // tiny reference thumbnail stored in project
}

export interface OcrProgress {
  phase: 'sampling' | 'ocr' | 'merging' | 'done';
  percent: number;
  message: string;
  currentSec?: number;
  totalSec?: number;
  capturedFrames?: number;
}

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function textSimilarity(a: string, b: string): number {
  const na = normalizeForCompare(a);
  const nb = normalizeForCompare(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const setA = new Set(na.split(' '));
  const setB = new Set(nb.split(' '));
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Extracts metadata directly from a local video File without decoding the whole file into RAM.
 */
export async function probeVideoFile(file: File): Promise<{
  duration: number;
  width: number;
  height: number;
  fpsEstimate: number;
  hasVideo: boolean;
}> {
  const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
  if (!isVideo) {
    return { duration: 0, width: 0, height: 0, fpsEstimate: 0, hasVideo: false };
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'metadata';
      video.src = url;
      const timer = window.setTimeout(() => {
        resolve({ duration: 0, width: 0, height: 0, fpsEstimate: 0, hasVideo: true });
      }, 6000);

      video.addEventListener(
        'loadedmetadata',
        () => {
          window.clearTimeout(timer);
          resolve({
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
            fpsEstimate: 30, // browser HTMLVideoElement doesn't expose raw container fps; FFmpeg in Tauri reads exact fps
            hasVideo: true,
          });
        },
        { once: true }
      );
      video.addEventListener(
        'error',
        () => {
          window.clearTimeout(timer);
          resolve({ duration: 0, width: 0, height: 0, fpsEstimate: 0, hasVideo: true });
        },
        { once: true }
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Adaptive full-frame sampling across the entire video duration.
 * Low-memory sequential seek-and-diff — safe on 4 GB RAM laptops.
 */
async function extractAdaptiveFrames(params: {
  videoUrl: string;
  duration: number;
  lightweightCpu: boolean;
  signal: AbortSignal;
  onProgress: (p: OcrProgress) => void;
}): Promise<SampledVideoFrame[]> {
  const { videoUrl, duration, lightweightCpu, signal, onProgress } = params;
  const maxFrames = lightweightCpu ? 28 : 48;
  const baseStepSec = Math.max(0.8, duration / (lightweightCpu ? 42 : 72));
  const ocrWidth = lightweightCpu ? 640 : 854;
  const thumbWidth = 220;

  return new Promise<SampledVideoFrame[]>((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = videoUrl;

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    const onAbort = () => {
      cleanup();
      reject(new Error('Proses OCR dibatalkan operator.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    video.addEventListener(
      'error',
      () => {
        signal.removeEventListener('abort', onAbort);
        cleanup();
        reject(new Error('Video tidak dapat dibaca untuk ekstraksi frame OCR.'));
      },
      { once: true }
    );

    video.addEventListener(
      'loadedmetadata',
      async () => {
        try {
          const vw = video.videoWidth || 640;
          const vh = video.videoHeight || 360;
          const ocrH = Math.max(180, Math.round((vh / vw) * ocrWidth));
          const thumbH = Math.max(80, Math.round((vh / vw) * thumbWidth));

          const ocrCanvas = document.createElement('canvas');
          ocrCanvas.width = ocrWidth;
          ocrCanvas.height = ocrH;
          const ocrCtx = ocrCanvas.getContext('2d');

          const thumbCanvas = document.createElement('canvas');
          thumbCanvas.width = thumbWidth;
          thumbCanvas.height = thumbH;
          const thumbCtx = thumbCanvas.getContext('2d');

          const diffW = 96;
          const diffH = 54;
          const diffCanvas = document.createElement('canvas');
          diffCanvas.width = diffW;
          diffCanvas.height = diffH;
          const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });

          if (!ocrCtx || !thumbCtx || !diffCtx) {
            throw new Error('Canvas tidak tersedia untuk ekstraksi frame.');
          }

          const frames: SampledVideoFrame[] = [];
          const safeDur = Math.max(0.5, Math.min(duration, video.duration || duration));
          let lastGray: Float32Array | null = null;
          let lastCapturedSec = -999;

          for (let t = 0.2; t <= safeDur - 0.1 && frames.length < maxFrames; t += baseStepSec) {
            if (signal.aborted) {
              throw new Error('Proses OCR dibatalkan operator.');
            }
            const timeSec = roundTenth(t);
            const ok = await new Promise<boolean>((seekResolve) => {
              const timer = window.setTimeout(() => seekResolve(false), 1200);
              video.addEventListener(
                'seeked',
                () => {
                  window.clearTimeout(timer);
                  seekResolve(true);
                },
                { once: true }
              );
              try {
                video.currentTime = timeSec;
              } catch {
                window.clearTimeout(timer);
                seekResolve(false);
              }
            });
            if (!ok) continue;

            // Compare grayscale MAD across ENTIRE frame (not only lyric band!)
            diffCtx.drawImage(video, 0, 0, vw, vh, 0, 0, diffW, diffH);
            const data = diffCtx.getImageData(0, 0, diffW, diffH).data;
            const gray = new Float32Array(diffW * diffH);
            for (let i = 0; i < gray.length; i++) {
              const o = i * 4;
              gray[i] = data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114;
            }

            let capture = false;
            if (!lastGray) {
              capture = true;
            } else {
              let sum = 0;
              for (let i = 0; i < gray.length; i++) {
                sum += Math.abs(gray[i] - lastGray[i]);
              }
              const mad = sum / gray.length;
              // Adaptive threshold: capture immediately on change OR heartbeat interval
              if (mad > (lightweightCpu ? 5.2 : 3.6) || timeSec - lastCapturedSec >= Math.max(4, safeDur * 0.12)) {
                capture = true;
              }
            }

            if (capture) {
              ocrCtx.drawImage(video, 0, 0, ocrWidth, ocrH);
              thumbCtx.drawImage(video, 0, 0, thumbWidth, thumbH);
              frames.push({
                timeSec,
                width: ocrWidth,
                height: ocrH,
                dataUrl: ocrCanvas.toDataURL('image/jpeg', 0.72),
                thumbUrl: thumbCanvas.toDataURL('image/jpeg', 0.55),
              });
              lastGray = gray;
              lastCapturedSec = timeSec;
            }

            onProgress({
              phase: 'sampling',
              percent: Math.round((t / safeDur) * 35),
              message: `Ekstraksi frame adaptif (${frames.length} frame unik)…`,
              currentSec: timeSec,
              totalSec: safeDur,
              capturedFrames: frames.length,
            });
          }

          signal.removeEventListener('abort', onAbort);
          cleanup();
          resolve(frames);
        } catch (err) {
          signal.removeEventListener('abort', onAbort);
          cleanup();
          reject(err);
        }
      },
      { once: true }
    );
  });
}

/**
 * Deduplicates consecutive identical OCR lines by extending endSec, while
 * KEEPING reappearances that occur after a different text/gap (e.g. REFF sung twice!).
 */
function mergeConsecutiveOcrEntries(raw: OcrEntry[], duration: number): OcrEntry[] {
  const sorted = [...raw].sort((a, b) => a.startSec - b.startSec);
  const merged: OcrEntry[] = [];

  for (const item of sorted) {
    if (!item.text.trim()) continue;
    // Check if an identical line appeared very recently (same visual hold on screen)
    const recentMatch = [...merged]
      .reverse()
      .find(
        (prev) =>
          item.startSec - prev.endSec <= 4.5 &&
          textSimilarity(prev.text, item.text) >= 0.82 &&
          Math.abs(prev.bbox.y - item.bbox.y) < 0.14
      );

    if (recentMatch) {
      recentMatch.endSec = roundTenth(Math.min(duration, Math.max(recentMatch.endSec, item.endSec)));
      if (item.confidence > recentMatch.confidence) {
        recentMatch.text = item.text;
        recentMatch.confidence = item.confidence;
        recentMatch.needsReview = item.confidence < 65;
        if (item.frameDataUrl) recentMatch.frameDataUrl = item.frameDataUrl;
      }
    } else {
      merged.push({ ...item });
    }
  }

  return merged.sort((a, b) => a.startSec - b.startSec);
}

/**
 * Runs offline CPU OCR using Tesseract.js (Indonesian + English).
 * Retains ALL recognized text lines including low-confidence and non-lyric text.
 */
async function runTesseractOnFrames(params: {
  frames: SampledVideoFrame[];
  duration: number;
  signal: AbortSignal;
  onProgress: (p: OcrProgress) => void;
}): Promise<OcrEntry[]> {
  const { frames, duration, signal, onProgress } = params;
  onProgress({
    phase: 'ocr',
    percent: 38,
    message: 'Memuat mesin OCR offline (Bahasa Indonesia)…',
    capturedFrames: frames.length,
  });

  const worker = await createWorker('ind+eng');
  const rawEntries: OcrEntry[] = [];

  try {
    for (let i = 0; i < frames.length; i++) {
      if (signal.aborted) {
        throw new Error('Proses OCR dibatalkan operator.');
      }
      const frame = frames[i];
      const nextTime = frames[i + 1]?.timeSec ?? duration;
      const res = await worker.recognize(frame.dataUrl);

      // Extract lines with real bounding boxes & confidence scores!
      const blocks = res.data.blocks ?? [];
      let foundLine = false;

      for (const blk of blocks) {
        for (const para of blk.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            const clean = line.text.replace(/\s+/g, ' ').trim();
            if (!clean) continue;
            foundLine = true;
            const conf = Math.round(Math.max(0, Math.min(100, line.confidence || 0)));
            const category: OcrCategory = classifyOcrText(clean);
            const x0 = line.bbox.x0 / Math.max(1, frame.width);
            const y0 = line.bbox.y0 / Math.max(1, frame.height);
            const x1 = line.bbox.x1 / Math.max(1, frame.width);
            const y1 = line.bbox.y1 / Math.max(1, frame.height);

            rawEntries.push({
              id: uid('ocr'),
              text: clean,
              startSec: frame.timeSec,
              endSec: roundTenth(Math.min(duration, Math.max(frame.timeSec + 0.8, nextTime))),
              bbox: {
                x: Math.max(0, Math.min(1, x0)),
                y: Math.max(0, Math.min(1, y0)),
                w: Math.max(0.01, Math.min(1, x1 - x0)),
                h: Math.max(0.01, Math.min(1, y1 - y0)),
              },
              confidence: conf,
              category,
              approvedAsLyric: category === 'lirik' && conf >= 55,
              frameDataUrl: frame.thumbUrl,
              engine: 'tesseract',
              needsReview: conf < 65,
            });
          }
        }
      }

      // Fallback if block structure was empty but full text exists
      if (!foundLine && res.data.text?.trim()) {
        const clean = res.data.text.replace(/\s+/g, ' ').trim();
        const conf = Math.round(Math.max(0, Math.min(100, res.data.confidence || 0)));
        const category = classifyOcrText(clean);
        rawEntries.push({
          id: uid('ocr'),
          text: clean,
          startSec: frame.timeSec,
          endSec: roundTenth(Math.min(duration, Math.max(frame.timeSec + 0.8, nextTime))),
          bbox: { x: 0.08, y: 0.3, w: 0.84, h: 0.4 },
          confidence: conf,
          category,
          approvedAsLyric: category === 'lirik' && conf >= 55,
          frameDataUrl: frame.thumbUrl,
          engine: 'tesseract',
          needsReview: conf < 65,
        });
      }

      onProgress({
        phase: 'ocr',
        percent: 40 + Math.round(((i + 1) / Math.max(1, frames.length)) * 52),
        message: `Membaca teks frame ${i + 1} / ${frames.length}…`,
        currentSec: frame.timeSec,
        totalSec: duration,
        capturedFrames: frames.length,
      });
    }
  } finally {
    await worker.terminate().catch(() => {});
  }

  return rawEntries;
}

/**
 * Runs high-accuracy Indonesian OCR via our server-side Gemini Vision route (/api/ai/ocr-frames).
 */
async function runGeminiVisionOnFrames(params: {
  frames: SampledVideoFrame[];
  duration: number;
  signal: AbortSignal;
  onProgress: (p: OcrProgress) => void;
}): Promise<OcrEntry[]> {
  const { frames, duration, signal, onProgress } = params;
  const rawEntries: OcrEntry[] = [];
  const batchSize = 6;

  for (let i = 0; i < frames.length; i += batchSize) {
    if (signal.aborted) {
      throw new Error('Proses OCR dibatalkan operator.');
    }
    const batch = frames.slice(i, i + batchSize);
    onProgress({
      phase: 'ocr',
      percent: 38 + Math.round((i / Math.max(1, frames.length)) * 54),
      message: `Google AI Vision membaca frame ${i + 1}–${Math.min(frames.length, i + batchSize)} dari ${frames.length}…`,
      capturedFrames: frames.length,
    });

    const res = await fetch('/api/ai/ocr-frames', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        frames: batch.map((f) => ({
          timeSec: f.timeSec,
          dataBase64: f.dataUrl.slice(f.dataUrl.indexOf(',') + 1),
        })),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      items?: Array<{
        frameIndex: number;
        text: string;
        category: OcrCategory;
        confidence: number;
        bbox?: { x: number; y: number; w: number; h: number };
      }>;
    };

    if (!res.ok || !Array.isArray(data.items)) {
      throw new Error(data.error || `OCR Google AI gagal (${res.status}).`);
    }

    for (const item of data.items) {
      const fIdx = Math.max(0, Math.min(batch.length - 1, item.frameIndex));
      const frame = batch[fIdx];
      const nextTime = frames[i + fIdx + 1]?.timeSec ?? duration;
      const clean = String(item.text || '').trim();
      if (!clean) continue;
      const conf = Math.round(Math.max(0, Math.min(100, Number(item.confidence) || 85)));
      const cat: OcrCategory = [
        'lirik',
        'judul',
        'penyanyi',
        'penanda_bagian',
        'instruksi',
        'lainnya',
      ].includes(item.category)
        ? item.category
        : classifyOcrText(clean);

      rawEntries.push({
        id: uid('ocr'),
        text: clean,
        startSec: frame.timeSec,
        endSec: roundTenth(Math.min(duration, Math.max(frame.timeSec + 0.8, nextTime))),
        bbox: item.bbox ?? { x: 0.08, y: 0.3, w: 0.84, h: 0.3 },
        confidence: conf,
        category: cat,
        approvedAsLyric: cat === 'lirik',
        frameDataUrl: frame.thumbUrl,
        engine: 'gemini',
        needsReview: conf < 70,
      });
    }
  }

  return rawEntries;
}

export async function runFullVideoOcr(params: {
  videoUrl: string;
  duration: number;
  engine: 'tesseract' | 'gemini';
  lightweightCpu: boolean;
  signal: AbortSignal;
  onProgress: (p: OcrProgress) => void;
}): Promise<OcrEntry[]> {
  const { videoUrl, duration, engine, lightweightCpu, signal, onProgress } = params;

  const frames = await extractAdaptiveFrames({
    videoUrl,
    duration,
    lightweightCpu,
    signal,
    onProgress,
  });

  if (frames.length === 0) {
    throw new Error('Tidak ada frame video yang berhasil diambil untuk OCR.');
  }

  const rawEntries =
    engine === 'gemini'
      ? await runGeminiVisionOnFrames({ frames, duration, signal, onProgress })
      : await runTesseractOnFrames({ frames, duration, signal, onProgress });

  onProgress({
    phase: 'merging',
    percent: 95,
    message: 'Menggabungkan teks duplikat berurutan & menyusun timeline…',
    capturedFrames: frames.length,
  });

  const merged = mergeConsecutiveOcrEntries(rawEntries, duration);
  onProgress({
    phase: 'done',
    percent: 100,
    message: `Selesai! ${merged.length} entri teks terdeteksi dari ${frames.length} frame.`,
    capturedFrames: frames.length,
  });

  return merged;
}
