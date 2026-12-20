/**
 * Client-side 320kbps Stereo MP3 HD Encoder using @breezystack/lamejs.
 * Trims cleanly from startSec to endSec, applies a silky equal-power cosine fade-out
 * at the ending, and prepends ID3v2.3 metadata containing embedded AWAL/REFF/AKHIR markers.
 */

import * as lame from '@breezystack/lamejs';
import {
  EmbeddedMarkerPayload,
  KaraokeLyrics,
  KaraokeMarkers,
  SyncedLyricLine,
  clamp,
} from '../types/karaoke';
import { writeId3v23Tag } from './id3Markers';

export interface ExportMp3Options {
  title: string;
  markers: KaraokeMarkers;
  lyrics?: KaraokeLyrics;
  syncedLines?: SyncedLyricLine[];
  crossfadeSec: number;
  fadeOutSec: number;
  trimFromAwal: boolean;
  bitrateKbps?: number;
  onProgress?: (pct: number) => void;
}

export interface ExportMp3Result {
  blob: Blob;
  adjustedMarkers: KaraokeMarkers;
  adjustedSyncedLines?: SyncedLyricLine[];
  durationSec: number;
}

function floatToInt16(sample: number): number {
  const s = Math.max(-1, Math.min(1, sample));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

export async function exportTrimmedMp3WithMarkers(
  buffer: AudioBuffer,
  options: ExportMp3Options
): Promise<ExportMp3Result> {
  const sampleRate = buffer.sampleRate;
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const bitrate = options.bitrateKbps ?? 320; // HD 320 kbps stereo MP3

  const startSec = options.trimFromAwal
    ? clamp(options.markers.awal, 0, Math.max(0, buffer.duration - 1))
    : 0;

  const endSec = clamp(options.markers.endSec, startSec + 1, buffer.duration);
  const startSample = Math.floor(startSec * sampleRate);
  const endSample = Math.floor(endSec * sampleRate);
  const totalSamples = Math.max(1152, endSample - startSample);
  const durationSec = totalSamples / sampleRate;

  const fadeOutSamples = Math.min(
    totalSamples,
    Math.max(0, Math.floor(options.fadeOutSec * sampleRate))
  );
  const fadeInSamples = Math.min(totalSamples, Math.floor(0.08 * sampleRate));

  const leftSrc = buffer.getChannelData(0);
  const rightSrc = numChannels === 2 ? buffer.getChannelData(1) : leftSrc;

  // Instantiate LameJS encoder safely for Vite/ESM & CJS interop
  const mod = lame as unknown as {
    Mp3Encoder?: new (channels: number, sampleRate: number, kbps: number) => {
      encodeBuffer: (left: Int16Array, right?: Int16Array) => Uint8Array | Int8Array;
      flush: () => Uint8Array | Int8Array;
    };
    default?: {
      Mp3Encoder?: new (channels: number, sampleRate: number, kbps: number) => {
        encodeBuffer: (left: Int16Array, right?: Int16Array) => Uint8Array | Int8Array;
        flush: () => Uint8Array | Int8Array;
      };
    };
  };
  const EncoderCtor = mod.Mp3Encoder ?? mod.default?.Mp3Encoder;
  if (!EncoderCtor) {
    throw new Error('Encoder MP3 tidak tersedia pada browser ini.');
  }
  const encoder = new EncoderCtor(numChannels, sampleRate, bitrate);

  const chunks: Uint8Array[] = [];
  const blockSize = 1152;
  const leftChunk = new Int16Array(blockSize);
  const rightChunk = new Int16Array(blockSize);

  const yieldEveryBlocks = 45;
  let blockCount = 0;

  for (let i = 0; i < totalSamples; i += blockSize) {
    const len = Math.min(blockSize, totalSamples - i);
    const lView = len === blockSize ? leftChunk : new Int16Array(len);
    const rView = len === blockSize ? rightChunk : new Int16Array(len);

    for (let j = 0; j < len; j++) {
      const rel = i + j;
      const srcIdx = startSample + rel;
      let env = 1;

      // Soft anti-click fade in (80ms)
      if (fadeInSamples > 0 && rel < fadeInSamples) {
        env *= Math.sin((rel / fadeInSamples) * (Math.PI / 2));
      }

      // Silky equal-power cosine fade out baked right into the ending!
      if (fadeOutSamples > 0 && rel >= totalSamples - fadeOutSamples) {
        const t = (rel - (totalSamples - fadeOutSamples)) / fadeOutSamples;
        env *= Math.cos(clamp(t, 0, 1) * (Math.PI / 2));
      }

      lView[j] = floatToInt16((leftSrc[srcIdx] ?? 0) * env);
      if (numChannels === 2) {
        rView[j] = floatToInt16((rightSrc[srcIdx] ?? 0) * env);
      }
    }

    const encoded =
      numChannels === 2 ? encoder.encodeBuffer(lView, rView) : encoder.encodeBuffer(lView);
    if (encoded.length > 0) {
      chunks.push(new Uint8Array(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength)));
    }

    blockCount++;
    if (blockCount % yieldEveryBlocks === 0) {
      options.onProgress?.(Math.min(96, Math.round((i / totalSamples) * 96)));
      await new Promise<void>((r) => window.setTimeout(r, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    chunks.push(new Uint8Array(flushed.buffer.slice(flushed.byteOffset, flushed.byteOffset + flushed.byteLength)));
  }

  // Adjusted 6-boundary markers relative to the newly trimmed file
  const adjAwal = Math.round(clamp(options.markers.awal - startSec, 0, Math.max(0, durationSec - 0.5)) * 10) / 10;
  const adjReff = Math.round(clamp(options.markers.reff - startSec, 0, Math.max(0, durationSec - 0.5)) * 10) / 10;
  const adjAkhir = Math.round(clamp(options.markers.akhir - startSec, 0, Math.max(0, durationSec - 0.2)) * 10) / 10;
  const adjEnd = Math.round(durationSec * 10) / 10;
  const adjAwalEnd =
    Math.round(clamp((options.markers.awalEnd ?? options.markers.reff) - startSec, adjAwal, adjEnd) * 10) / 10;
  const adjReffEnd =
    Math.round(clamp((options.markers.reffEnd ?? options.markers.akhir) - startSec, adjReff, adjEnd) * 10) / 10;

  const adjustedMarkers: KaraokeMarkers = {
    awal: adjAwal,
    awalEnd: adjAwalEnd,
    reff: adjReff,
    reffEnd: adjReffEnd,
    akhir: adjAkhir,
    endSec: adjEnd,
  };

  const adjustedSyncedLines = options.syncedLines
    ?.filter((l) => l.text.trim() && l.timeSec <= endSec + 0.5 && l.timeSec >= startSec - 0.5)
    .map((l) => ({
      timeSec: Math.round(clamp(l.timeSec - startSec, 0, durationSec) * 10) / 10,
      text: l.text.trim(),
    }))
    .sort((a, b) => a.timeSec - b.timeSec);

  const payload: EmbeddedMarkerPayload = {
    v: 3,
    title: options.title,
    awal: adjustedMarkers.awal,
    awalEnd: adjustedMarkers.awalEnd,
    reff: adjustedMarkers.reff,
    reffEnd: adjustedMarkers.reffEnd,
    akhir: adjustedMarkers.akhir,
    endSec: adjustedMarkers.endSec,
    crossfadeSec: options.crossfadeSec,
    fadeOutSec: options.fadeOutSec,
    lyrics: options.lyrics,
    syncedLines: adjustedSyncedLines && adjustedSyncedLines.length > 0 ? adjustedSyncedLines : undefined,
  };

  const id3Tag = writeId3v23Tag(options.title, payload);
  const blobParts: BlobPart[] = [
    id3Tag.buffer.slice(id3Tag.byteOffset, id3Tag.byteOffset + id3Tag.byteLength) as ArrayBuffer,
    ...chunks.map((c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer),
  ];
  const blob = new Blob(blobParts, { type: 'audio/mpeg' });

  options.onProgress?.(100);
  return { blob, adjustedMarkers, adjustedSyncedLines, durationSec };
}
