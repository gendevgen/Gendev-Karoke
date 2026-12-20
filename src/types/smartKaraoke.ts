export type OcrCategory =
  | 'lirik'
  | 'judul'
  | 'penyanyi'
  | 'penanda_bagian'
  | 'instruksi'
  | 'lainnya';

export const OCR_CATEGORY_LABELS: Record<OcrCategory, string> = {
  lirik: 'Lirik',
  judul: 'Judul lagu',
  penyanyi: 'Penyanyi / Pencipta',
  penanda_bagian: 'Penanda bagian',
  instruksi: 'Instruksi',
  lainnya: 'Teks lainnya',
};

export interface OcrBoundingBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w: number; // normalized 0..1
  h: number; // normalized 0..1
}

export interface OcrEntry {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  bbox: OcrBoundingBox;
  confidence: number; // 0..100
  category: OcrCategory;
  approvedAsLyric: boolean;
  frameDataUrl?: string;
  engine: 'tesseract' | 'gemini' | 'manual';
  needsReview: boolean;
}

export type SectionKind =
  | 'awal'
  | 'verse1'
  | 'verse2'
  | 'reff'
  | 'reff_ulangan'
  | 'bridge'
  | 'interlude'
  | 'ending'
  | 'custom';

export const SECTION_KIND_META: Record<
  SectionKind,
  { label: string; shortLabel: string; color: string; tint: string }
> = {
  awal: { label: 'AWAL / INTRO', shortLabel: 'AWAL', color: '#10B981', tint: 'rgba(16,185,129,0.16)' },
  verse1: { label: 'VERSE 1', shortLabel: 'VERSE 1', color: '#38BDF8', tint: 'rgba(56,189,248,0.16)' },
  verse2: { label: 'VERSE 2', shortLabel: 'VERSE 2', color: '#0EA5E9', tint: 'rgba(14,165,233,0.16)' },
  reff: { label: 'REFF', shortLabel: 'REFF', color: '#8B5CF6', tint: 'rgba(139,92,246,0.20)' },
  reff_ulangan: {
    label: 'REFF ULANGAN',
    shortLabel: 'REFF 2',
    color: '#A78BFA',
    tint: 'rgba(167,139,250,0.18)',
  },
  bridge: { label: 'BRIDGE', shortLabel: 'BRIDGE', color: '#F59E0B', tint: 'rgba(245,158,11,0.16)' },
  interlude: { label: 'INTERLUDE', shortLabel: 'INTERLUDE', color: '#94A3B8', tint: 'rgba(148,163,184,0.14)' },
  ending: { label: 'ENDING', shortLabel: 'ENDING', color: '#F43F5E', tint: 'rgba(244,63,94,0.16)' },
  custom: { label: 'PENANDA KUSTOM', shortLabel: 'KUSTOM', color: '#2DD4BF', tint: 'rgba(45,212,191,0.16)' },
};

export interface SongSectionMarker {
  id: string;
  kind: SectionKind;
  label: string;
  startSec: number;
  endSec: number;
  showInQuickControl: boolean;
}

export interface SectionRecommendation {
  id: string;
  kind: SectionKind;
  label: string;
  startSec: number;
  endSec: number;
  reason: string;
}

export interface LoopConfig {
  enabled: boolean;
  label: string;
  startSec: number;
  endSec: number;
  markerId?: string;
}

export type ProjectorThemeId = 'worship_dark' | 'midnight_blue' | 'warm_gold' | 'pure_black';

export const PROJECTOR_THEMES: Record<
  ProjectorThemeId,
  { label: string; bg: string; text: string; muted: string; accent: string }
> = {
  worship_dark: {
    label: 'Gendev Worship Dark',
    bg: 'radial-gradient(circle at 50% 28%, #1E1B3A 0%, #0B0D14 62%, #050609 100%)',
    text: '#FFFFFF',
    muted: '#94A3B8',
    accent: '#A78BFA',
  },
  midnight_blue: {
    label: 'Midnight Sanctuary',
    bg: 'radial-gradient(circle at 50% 25%, #0F2544 0%, #071121 65%, #03070F 100%)',
    text: '#F8FAFC',
    muted: '#93C5FD',
    accent: '#38BDF8',
  },
  warm_gold: {
    label: 'Warm Stage Gold',
    bg: 'radial-gradient(circle at 50% 28%, #2C1E10 0%, #120C07 65%, #070503 100%)',
    text: '#FFFBEB',
    muted: '#D6B88C',
    accent: '#F59E0B',
  },
  pure_black: {
    label: 'Pure Black (Proyektor LED)',
    bg: '#000000',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    accent: '#E4E4E7',
  },
};

export interface ProjectorSettings {
  theme: ProjectorThemeId;
  fontSizePx: number;
  showSectionLabel: boolean;
  showNextLine: boolean;
  textAlign: 'center' | 'left';
  blackout: boolean;
}

export const DEFAULT_PROJECTOR_SETTINGS: ProjectorSettings = {
  theme: 'worship_dark',
  fontSizePx: 54,
  showSectionLabel: true,
  showNextLine: true,
  textAlign: 'center',
  blackout: false,
};

export interface VideoMeta {
  fileName: string;
  fileSize: number;
  duration: number;
  width: number;
  height: number;
  fpsEstimate: number;
  hasAudio: boolean;
  sampleRate: number;
  channels: number;
  sourceType: 'video' | 'audio';
}

export interface SmartKaraokeProject {
  id: string;
  title: string;
  meta: VideoMeta;
  ocrEntries: OcrEntry[];
  markers: SongSectionMarker[];
  recommendations: SectionRecommendation[];
  loop: LoopConfig | null;
  projector: ProjectorSettings;
  crossfadeSec: number;
  fadeOutSec: number;
  ocrCompletedAt?: number;
  ocrEngineUsed?: 'tesseract' | 'gemini';
  createdAt: number;
  updatedAt: number;
}

export interface SmartAudioSnapshot {
  loaded: boolean;
  decoding: boolean;
  decodeError: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  isCrossfading: boolean;
  crossfadeLabel: string | null;
  isFadingOut: boolean;
  level: number;
  volume: number;
  peaks: number[];
  loopActive: boolean;
}

export interface ProjectorBroadcastState {
  projectId: string | null;
  songTitle: string;
  activeText: string;
  nextText: string;
  activeSectionLabel: string;
  settings: ProjectorSettings;
  updatedAt: number;
}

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

export function formatTimePrecise(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec - Math.floor(sec)) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

export function parseTime(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  const parts = clean.split(':').map((p) => p.trim());
  if (parts.length === 1) {
    const n = Number(parts[0].replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1].replace(',', '.'));
    if (!Number.isFinite(m) || !Number.isFinite(s) || m < 0 || s < 0 || s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2].replace(',', '.'));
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

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getActiveApprovedLyric(
  entries: OcrEntry[],
  timeSec: number
): { active: OcrEntry | null; next: OcrEntry | null } {
  const approved = entries
    .filter((e) => e.approvedAsLyric && e.text.trim().length > 0)
    .sort((a, b) => a.startSec - b.startSec);

  let active: OcrEntry | null = null;
  let next: OcrEntry | null = null;

  for (let i = 0; i < approved.length; i++) {
    const e = approved[i];
    if (timeSec >= e.startSec - 0.12 && timeSec <= e.endSec + 0.15) {
      active = e;
      next = approved[i + 1] ?? null;
      break;
    }
    if (e.startSec > timeSec && !next) {
      next = e;
    }
  }

  return { active, next };
}

export function getActiveSectionMarker(
  markers: SongSectionMarker[],
  timeSec: number
): SongSectionMarker | null {
  const sorted = [...markers].sort((a, b) => a.startSec - b.startSec);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i];
    if (timeSec >= m.startSec - 0.1 && (m.endSec <= m.startSec || timeSec <= m.endSec + 0.1)) {
      return m;
    }
  }
  return null;
}

/**
 * Heuristic text category suggestion (never deletes non-lyric text!).
 */
export function classifyOcrText(raw: string): OcrCategory {
  const text = raw.trim();
  const lower = text.toLowerCase();
  if (/^(intro|bait|verse|reff|chorus|bridge|interlude|ending|outro|pre[- ]?chorus|coda|tag)\b/i.test(text)) {
    return 'penanda_bagian';
  }
  if (
    /(cipt\.?|pencipta|arr\.?|aransemen|vocal|voc|by\s+|musik|music\s+by|karaoke|subscribe|youtube|channel|official|cover)/i.test(
      lower
    )
  ) {
    return 'penyanyi';
  }
  if (/(ulangi|ulang|repeat|fade\s*out|tepuk\s*tangan|silakan|berdiri|tahan|modulation|naik\s*nada|2x|3x)/i.test(lower)) {
    return 'instruksi';
  }
  if (/^[\d\s:;.,\-–—/|()\[\]♫♪•]+$/.test(text) || text.length <= 2) {
    return 'lainnya';
  }
  if (text.length <= 28 && !/[,.!?]/.test(text) && /^[A-Z0-9\s\-']+$/i.test(text) && text === text.toUpperCase()) {
    return 'judul';
  }
  return 'lirik';
}

/**
 * Generates non-binding section recommendations based on detected OCR marker patterns
 * and repeated lyric lines. Operator MUST click to apply any recommendation.
 */
export function buildSectionRecommendations(
  entries: OcrEntry[],
  duration: number
): SectionRecommendation[] {
  const recs: SectionRecommendation[] = [];
  const sorted = [...entries].sort((a, b) => a.startSec - b.startSec);

  // 1. Explicit section markers found in OCR text
  for (const e of sorted) {
    const l = e.text.toLowerCase();
    let kind: SectionKind | null = null;
    if (/\b(intro|awal)\b/.test(l)) kind = 'awal';
    else if (/\bverse\s*2|bait\s*2\b/.test(l)) kind = 'verse2';
    else if (/\bverse\s*1?|bait\s*1?\b/.test(l)) kind = 'verse1';
    else if (/\b(reff|chorus)\b/.test(l)) kind = 'reff';
    else if (/\bbridge\b/.test(l)) kind = 'bridge';
    else if (/\binterlude|musik\b/.test(l)) kind = 'interlude';
    else if (/\b(ending|outro|akhir)\b/.test(l)) kind = 'ending';

    if (kind && e.category === 'penanda_bagian') {
      recs.push({
        id: uid('rec'),
        kind,
        label: SECTION_KIND_META[kind].label,
        startSec: roundTenth(e.startSec),
        endSec: roundTenth(Math.min(duration, Math.max(e.endSec, e.startSec + 12))),
        reason: `Terdeteksi teks penanda "${e.text.slice(0, 28)}"`,
      });
    }
  }

  // 2. Repeated lyric lines hint REFF / REFF ULANGAN
  const normCounts = new Map<string, OcrEntry[]>();
  for (const e of sorted) {
    if (e.category !== 'lirik') continue;
    const key = e.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (key.length < 10) continue;
    const list = normCounts.get(key) ?? [];
    list.push(e);
    normCounts.set(key, list);
  }
  let reffAdded = 0;
  for (const [, list] of normCounts) {
    if (list.length >= 2 && reffAdded < 2) {
      const target = list[reffAdded === 0 ? 0 : 1];
      const kind: SectionKind = reffAdded === 0 ? 'reff' : 'reff_ulangan';
      recs.push({
        id: uid('rec'),
        kind,
        label: SECTION_KIND_META[kind].label,
        startSec: roundTenth(target.startSec),
        endSec: roundTenth(Math.min(duration, Math.max(target.endSec, target.startSec + 16))),
        reason: `Pola lirik muncul berulang (${list.length}x)`,
      });
      reffAdded++;
    }
  }

  return recs
    .sort((a, b) => a.startSec - b.startSec)
    .slice(0, 10);
}
