export type MarkerKey = 'awal' | 'reff' | 'akhir';

export interface KaraokeMarkers {
  awal: number; // detik (start of Awal)
  reff: number; // detik (start of Reff)
  akhir: number; // detik (start of Akhir / Ending)
  endSec: number; // detik (final end / fade-out endpoint)
}

export interface KaraokeLyrics {
  awal: string;
  reff: string;
  akhir: string;
}

export interface EmbeddedMarkerPayload {
  v: 1;
  title: string;
  awal: number;
  reff: number;
  akhir: number;
  endSec: number;
  crossfadeSec: number;
  fadeOutSec: number;
  lyrics?: KaraokeLyrics;
}

export interface KaraokeTrack {
  id: string;
  title: string;
  sourceType: 'video' | 'mp3';
  fileName: string;
  fileSize: number;
  duration: number;
  markers: KaraokeMarkers;
  crossfadeSec: number; // 0.4 - 3.5s equal-power crossfade
  fadeOutSec: number; // 1.0 - 8.0s smooth ending fade-out
  lyrics?: KaraokeLyrics;
  hasEmbeddedMarkers?: boolean;
  isExportedMp3?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface KaraokeEngineSnapshot {
  loaded: boolean;
  decoding: boolean;
  decodeError: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  activeMarker: MarkerKey | null;
  isCrossfading: boolean;
  crossfadeTarget: MarkerKey | null;
  isFadingOut: boolean;
  level: number; // 0..1 live meter
  volume: number; // 0..1 master volume
  peaks: number[]; // normalized 0..1 waveform bars
}

export const MARKER_META: Record<
  MarkerKey,
  {
    label: string;
    shortHint: string;
    shortcut: string;
    hex: string;
    btnActive: string;
    btnIdle: string;
    textColor: string;
  }
> = {
  awal: {
    label: 'AWAL',
    shortHint: 'Intro / Bait awal',
    shortcut: '1',
    hex: '#10B981',
    btnActive: 'bg-emerald-500 border-emerald-300 text-[#07110C] shadow-[0_0_28px_rgba(16,185,129,0.42)]',
    btnIdle: 'bg-[#12151E] border-emerald-500/40 text-emerald-100 hover:bg-emerald-500/18 hover:border-emerald-400',
    textColor: 'text-emerald-300',
  },
  reff: {
    label: 'REFF',
    shortHint: 'Ulangi bagian puncak',
    shortcut: '2',
    hex: '#8B5CF6',
    btnActive: 'bg-violet-500 border-violet-300 text-white shadow-[0_0_28px_rgba(139,92,246,0.48)]',
    btnIdle: 'bg-[#12151E] border-violet-500/45 text-violet-100 hover:bg-violet-500/20 hover:border-violet-400',
    textColor: 'text-violet-300',
  },
  akhir: {
    label: 'AKHIR',
    shortHint: 'Menuju penutup halus',
    shortcut: '3',
    hex: '#F43F5E',
    btnActive: 'bg-rose-500 border-rose-300 text-white shadow-[0_0_28px_rgba(244,63,94,0.42)]',
    btnIdle: 'bg-[#12151E] border-rose-500/40 text-rose-100 hover:bg-rose-500/18 hover:border-rose-400',
    textColor: 'text-rose-300',
  },
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function formatTime(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseTime(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  const parts = clean.split(':').map((p) => p.trim());
  if (parts.length === 1) {
    const n = Number(parts[0]);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (!Number.isFinite(m) || !Number.isFinite(s) || m < 0 || s < 0 || s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s) || h < 0 || m < 0 || s < 0) {
      return null;
    }
    return h * 3600 + m * 60 + s;
  }
  return null;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function suggestDefaultMarkers(duration: number): KaraokeMarkers {
  const dur = Math.max(1, duration);
  return {
    awal: 0,
    reff: Math.round(dur * 0.34 * 10) / 10,
    akhir: Math.round(dur * 0.84 * 10) / 10,
    endSec: Math.round(dur * 10) / 10,
  };
}

export function sanitizeFileName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || 'Lagu Karaoke';
}

export function createEmptyLyrics(): KaraokeLyrics {
  return { awal: '', reff: '', akhir: '' };
}

export function hasAnyLyrics(lyrics?: KaraokeLyrics): boolean {
  if (!lyrics) return false;
  return Boolean(lyrics.awal.trim() || lyrics.reff.trim() || lyrics.akhir.trim());
}

