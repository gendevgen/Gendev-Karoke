export type VideoSourceKind = 'youtube' | 'local';

export type PrimarySectionKey = 'awal' | 'reff' | 'akhir';

export type ExtraMarkerKind =
  | 'intro'
  | 'verse1'
  | 'verse2'
  | 'pre_reff'
  | 'bridge'
  | 'interlude'
  | 'reff_2'
  | 'coda'
  | 'custom';

export const EXTRA_MARKER_META: Record<
  ExtraMarkerKind,
  { label: string; shortLabel: string; color: string }
> = {
  intro: { label: 'Intro', shortLabel: 'INTRO', color: '#94A3B8' },
  verse1: { label: 'Bait 1', shortLabel: 'BAIT 1', color: '#38BDF8' },
  verse2: { label: 'Bait 2', shortLabel: 'BAIT 2', color: '#0EA5E9' },
  pre_reff: { label: 'Pre-Reff', shortLabel: 'PRE-REFF', color: '#2DD4BF' },
  bridge: { label: 'Bridge', shortLabel: 'BRIDGE', color: '#F59E0B' },
  interlude: { label: 'Interlude / Musik', shortLabel: 'MUSIK', color: '#A3A3A3' },
  reff_2: { label: 'Reff Ulangan / Naik Nada', shortLabel: 'REFF 2', color: '#C084FC' },
  coda: { label: 'Coda / Tag', shortLabel: 'CODA', color: '#FB7185' },
  custom: { label: 'Penanda Kustom', shortLabel: 'KUSTOM', color: '#818CF8' },
};

export interface SectionBound {
  startSec: number;
  endSec: number;
  note: string;
}

export interface ExtraMarker {
  id: string;
  kind: ExtraMarkerKind;
  label: string;
  startSec: number;
  endSec: number;
  note: string;
  showButton: boolean;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface AiSuggestionSnapshot {
  keySignature: string;
  bpmEstimate: string;
  mood: string;
  summary: string;
  wlTips: string[];
  medleyIdeas: string[];
  recommendedCrossfadeSec: number;
  recommendedFadeOutSec: number;
  recommendedMarkers?: {
    awal: { startSec: number; endSec: number; note: string };
    reff: { startSec: number; endSec: number; note: string };
    akhir: { startSec: number; endSec: number; note: string };
  };
  sources: GroundingSource[];
  updatedAt: number;
}

export interface KaraokeVideoItem {
  id: string;
  title: string;
  artist?: string;
  source: VideoSourceKind;
  // YouTube specific
  youtubeUrl?: string;
  youtubeId?: string;
  thumbnailUrl?: string;
  // Local download specific
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  durationSec: number;
  // Primary 3-section precise markers (always editable manually)
  markers: {
    awal: SectionBound;
    reff: SectionBound;
    akhir: SectionBound;
  };
  // Additional optional cues (Bridge, Bait 2, Interlude, etc.)
  extraMarkers: ExtraMarker[];
  // Transition tuning
  crossfadeSec: number; // 0.3..3.5s
  fadeOutSec: number; // 0.8..8.0s
  // Metadata for church/stage workflow
  keySignature?: string;
  bpm?: string;
  tags: string[];
  isMarked: boolean;
  // Saved Google AI analysis
  aiSuggestion?: AiSuggestionSnapshot;
  // Playbook timestamps
  playCount: number;
  lastPlayedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PlaylistRecord {
  id: string;
  name: string;
  description?: string;
  videoIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface StudioBackupPayload {
  format: 'gendev-karaoke-studio-backup';
  version: 3;
  exportedAt: string;
  videos: KaraokeVideoItem[];
  playlists: PlaylistRecord[];
}

export interface PlayerStatus {
  ready: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isTransitioning: boolean;
  transitionLabel: string | null;
  isFadingOut: boolean;
  error: string | null;
}

export const PRIMARY_SECTION_META: Record<
  PrimarySectionKey,
  { label: string; shortLabel: string; color: string; bgTint: string; borderClass: string; buttonClass: string }
> = {
  awal: {
    label: 'AWAL',
    shortLabel: 'AWAL',
    color: '#10B981',
    bgTint: 'rgba(16, 185, 129, 0.20)',
    borderClass: 'border-emerald-500/45',
    buttonClass: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25',
  },
  reff: {
    label: 'REFF',
    shortLabel: 'REFF',
    color: '#8B5CF6',
    bgTint: 'rgba(139, 92, 246, 0.24)',
    borderClass: 'border-violet-500/50',
    buttonClass: 'border-violet-400/55 bg-violet-600/30 text-white hover:bg-violet-600/45',
  },
  akhir: {
    label: 'AKHIR',
    shortLabel: 'AKHIR',
    color: '#F43F5E',
    bgTint: 'rgba(244, 63, 94, 0.20)',
    borderClass: 'border-rose-500/45',
    buttonClass: 'border-rose-500/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25',
  },
};

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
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
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const d = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

export function parseTimeInput(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  const parts = clean.split(':').map((p) => p.trim());
  if (parts.length === 1) {
    const val = Number(parts[0].replace(',', '.'));
    return Number.isFinite(val) && val >= 0 ? val : null;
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
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s) || h < 0 || m < 0 || s < 0 || s >= 60) {
      return null;
    }
    return h * 3600 + m * 60 + s;
  }
  return null;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Extracts a valid 11-character YouTube video ID from standard watch, youtu.be,
 * embed, shorts, music.youtube.com URLs, or a raw video ID.
 */
export function extractYouTubeId(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;

  try {
    const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const u = new URL(withProto);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const match = u.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (match?.[1]) return match[1];
    }
  } catch {
    // fallback regex below
  }

  const regexMatch = input.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
  return regexMatch?.[1] ?? null;
}

export function buildDefaultMarkers(durationSec: number): KaraokeVideoItem['markers'] {
  const d = Math.max(12, durationSec || 180);
  const awalEnd = roundTenth(d * 0.34);
  const reffEnd = roundTenth(d * 0.78);
  return {
    awal: { startSec: 0, endSec: awalEnd, note: '' },
    reff: { startSec: awalEnd, endSec: reffEnd, note: '' },
    akhir: { startSec: reffEnd, endSec: roundTenth(d), note: '' },
  };
}

export function detectActiveSection(
  item: KaraokeVideoItem | null,
  timeSec: number
): { label: string; color: string; note: string } | null {
  if (!item) return null;

  // Check extra markers first when tighter
  const activeExtra = item.extraMarkers.find(
    (m) => timeSec >= m.startSec - 0.1 && m.endSec > m.startSec && timeSec <= m.endSec + 0.1
  );
  if (activeExtra) {
    return {
      label: activeExtra.label,
      color: EXTRA_MARKER_META[activeExtra.kind].color,
      note: activeExtra.note,
    };
  }

  const { awal, reff, akhir } = item.markers;
  if (timeSec >= reff.startSec - 0.1 && timeSec < reff.endSec + 0.1) {
    return { label: 'REFF', color: PRIMARY_SECTION_META.reff.color, note: reff.note };
  }
  if (timeSec >= akhir.startSec - 0.1 && timeSec <= akhir.endSec + 0.5) {
    return { label: 'AKHIR', color: PRIMARY_SECTION_META.akhir.color, note: akhir.note };
  }
  if (timeSec >= awal.startSec - 0.1 && timeSec < awal.endSec + 0.1) {
    return { label: 'AWAL', color: PRIMARY_SECTION_META.awal.color, note: awal.note };
  }
  return null;
}

export function stripFileExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Video Karaoke';
}

/**
 * Reliably probes the full duration of a local video/audio file before saving to DB.
 * Handles WebM/downloaded files that initially report Infinity duration via durationchange seek trick.
 */
export function probeVideoDuration(file: File | Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.muted = true;
    el.playsInline = true;

    let finished = false;
    const done = (dur: number) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? roundTenth(dur) : 0);
    };

    const timer = window.setTimeout(() => {
      done(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0);
    }, 6000);

    el.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(el.duration) && el.duration > 0 && el.duration !== Infinity) {
        done(el.duration);
        return;
      }
      // Handle WebM / streaming MP4 files that report Infinity initially
      const onDurationChange = () => {
        if (Number.isFinite(el.duration) && el.duration > 0 && el.duration !== Infinity) {
          el.removeEventListener('durationchange', onDurationChange);
          done(el.duration);
        }
      };
      el.addEventListener('durationchange', onDurationChange);
      try {
        el.currentTime = 1e7;
      } catch {
        // ignore if seek blocked
      }
    });

    el.addEventListener('error', () => done(0));
    el.src = url;
  });
}
