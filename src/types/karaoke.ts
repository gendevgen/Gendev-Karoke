export type MarkerKey = 'awal' | 'reff' | 'akhir';
export type MarkerBoundKey = 'awal' | 'awalEnd' | 'reff' | 'reffEnd' | 'akhir' | 'endSec';

export interface KaraokeMarkers {
  awal: number; // detik (batas mulai AWAL)
  awalEnd: number; // detik (batas akhir AWAL)
  reff: number; // detik (batas mulai REFF)
  reffEnd: number; // detik (batas akhir REFF)
  akhir: number; // detik (batas mulai AKHIR)
  endSec: number; // detik (batas akhir AKHIR / titik selesai & fade-out MP3)
}

export interface KaraokeLyrics {
  awal: string;
  reff: string;
  akhir: string;
}

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

export interface GroundingSource {
  url: string;
  title?: string;
}

export interface EmbeddedMarkerPayload {
  v: 1 | 2 | 3;
  title: string;
  awal: number;
  awalEnd?: number;
  reff: number;
  reffEnd?: number;
  akhir: number;
  endSec: number;
  crossfadeSec: number;
  fadeOutSec: number;
  lyrics?: KaraokeLyrics;
  syncedLines?: SyncedLyricLine[];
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
  syncedLines?: SyncedLyricLine[];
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

export const MARKER_RANGE_KEYS: Record<
  MarkerKey,
  { start: MarkerBoundKey; end: MarkerBoundKey }
> = {
  awal: { start: 'awal', end: 'awalEnd' },
  reff: { start: 'reff', end: 'reffEnd' },
  akhir: { start: 'akhir', end: 'endSec' },
};

export const MARKER_META: Record<
  MarkerKey,
  {
    label: string;
    shortHint: string;
    shortcut: string;
    hex: string;
    tintBg: string;
    btnActive: string;
    btnIdle: string;
    textColor: string;
    borderSoft: string;
  }
> = {
  awal: {
    label: 'AWAL',
    shortHint: 'Intro / Bait awal',
    shortcut: '1',
    hex: '#10B981',
    tintBg: 'rgba(16, 185, 129, 0.16)',
    btnActive: 'bg-emerald-500 border-emerald-300 text-[#07110C] shadow-[0_0_28px_rgba(16,185,129,0.42)]',
    btnIdle: 'bg-[#12151E] border-emerald-500/40 text-emerald-100 hover:bg-emerald-500/18 hover:border-emerald-400',
    textColor: 'text-emerald-300',
    borderSoft: 'border-emerald-500/35',
  },
  reff: {
    label: 'REFF',
    shortHint: 'Ulangi bagian puncak',
    shortcut: '2',
    hex: '#8B5CF6',
    tintBg: 'rgba(139, 92, 246, 0.18)',
    btnActive: 'bg-violet-500 border-violet-300 text-white shadow-[0_0_28px_rgba(139,92,246,0.48)]',
    btnIdle: 'bg-[#12151E] border-violet-500/45 text-violet-100 hover:bg-violet-500/20 hover:border-violet-400',
    textColor: 'text-violet-300',
    borderSoft: 'border-violet-500/35',
  },
  akhir: {
    label: 'AKHIR',
    shortHint: 'Menuju penutup halus',
    shortcut: '3',
    hex: '#F43F5E',
    tintBg: 'rgba(244, 63, 94, 0.16)',
    btnActive: 'bg-rose-500 border-rose-300 text-white shadow-[0_0_28px_rgba(244,63,94,0.42)]',
    btnIdle: 'bg-[#12151E] border-rose-500/40 text-rose-100 hover:bg-rose-500/18 hover:border-rose-400',
    textColor: 'text-rose-300',
    borderSoft: 'border-rose-500/35',
  },
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function roundTenth(val: number): number {
  return Math.round(val * 10) / 10;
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
  const reff = roundTenth(dur * 0.34);
  const akhir = roundTenth(dur * 0.84);
  return {
    awal: 0,
    awalEnd: reff,
    reff,
    reffEnd: akhir,
    akhir,
    endSec: roundTenth(dur),
  };
}

/**
 * Normalizes partial / legacy v1 markers into full 6-boundary ranges
 * (awal..awalEnd, reff..reffEnd, akhir..endSec) safely clamped to duration.
 */
export function normalizeMarkers(
  raw: Partial<KaraokeMarkers> | undefined,
  duration: number
): KaraokeMarkers {
  const dur = Math.max(1, duration);
  const def = suggestDefaultMarkers(dur);

  const awal = roundTenth(clamp(typeof raw?.awal === 'number' ? raw.awal : def.awal, 0, Math.max(0, dur - 0.5)));
  const reff = roundTenth(clamp(typeof raw?.reff === 'number' ? raw.reff : def.reff, 0, Math.max(0, dur - 0.5)));
  const akhir = roundTenth(clamp(typeof raw?.akhir === 'number' ? raw.akhir : def.akhir, 0, Math.max(0, dur - 0.2)));
  const endSec = roundTenth(
    clamp(
      typeof raw?.endSec === 'number' ? raw.endSec : def.endSec,
      Math.min(dur, Math.max(0.5, akhir + 0.2)),
      dur
    )
  );

  const awalEndRaw = typeof raw?.awalEnd === 'number' ? raw.awalEnd : reff;
  const reffEndRaw = typeof raw?.reffEnd === 'number' ? raw.reffEnd : akhir;

  const awalEnd = roundTenth(clamp(awalEndRaw, awal, dur));
  const reffEnd = roundTenth(clamp(reffEndRaw, reff, dur));

  return { awal, awalEnd, reff, reffEnd, akhir, endSec };
}

/**
 * Detects which lyrics section matches the exact playback second.
 * Returns null if playback sits inside an unmarked instrumental intro/interlude gap.
 */
export function detectSectionForTime(
  timeSec: number,
  rawMarkers: Partial<KaraokeMarkers>,
  duration: number
): MarkerKey | null {
  const m = normalizeMarkers(rawMarkers, Math.max(1, duration || rawMarkers.endSec || 1));
  const eps = 0.12;

  if (m.akhir > 0 && timeSec >= m.akhir - eps && timeSec <= m.endSec + eps) {
    return 'akhir';
  }
  if (m.reffEnd > m.reff && timeSec >= m.reff - eps && timeSec <= m.reffEnd + eps) {
    return 'reff';
  }
  if (m.awalEnd > m.awal && timeSec >= m.awal - eps && timeSec <= m.awalEnd + eps) {
    return 'awal';
  }
  // If user configured equal start/end (instant jump marker), fallback to chronological threshold
  if (m.akhir > 0 && timeSec >= m.akhir - eps) return 'akhir';
  if (m.reff > 0 && timeSec >= m.reff - eps && m.reffEnd <= m.reff) return 'reff';
  if (timeSec >= m.awal - eps && m.awalEnd <= m.awal) return 'awal';

  return null;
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

export function formatLrcTime(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function serializeSyncedLinesToLrc(lines?: SyncedLyricLine[]): string {
  if (!lines || lines.length === 0) return '';
  return lines
    .filter((l) => l.text.trim())
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((l) => `[${formatLrcTime(l.timeSec)}]${l.text.trim()}`)
    .join('\n');
}

export function parseLrcToSyncedLines(raw: string): SyncedLyricLine[] {
  const out: SyncedLyricLine[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.trim().match(/^\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]\s*(.+)$/);
    if (!m) continue;
    const min = Number(m[1]);
    const sec = Number(m[2]);
    const fracRaw = m[3] ? Number(`0.${m[3]}`) : 0;
    const text = m[4].trim();
    if (Number.isFinite(min) && Number.isFinite(sec) && text) {
      out.push({ timeSec: roundTenth(min * 60 + sec + fracRaw), text });
    }
  }
  return out.sort((a, b) => a.timeSec - b.timeSec);
}

export function getActiveLyricLineIndex(
  lines: SyncedLyricLine[] | undefined,
  currentTime: number
): number {
  if (!lines || lines.length === 0) return -1;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (currentTime >= lines[i].timeSec - 0.15) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}
