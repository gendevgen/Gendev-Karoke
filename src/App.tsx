import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  EyeOff,
  FileJson,
  Film,
  FolderOpen,
  MonitorPlay,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  ScanText,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  DEFAULT_PROJECTOR_SETTINGS,
  LoopConfig,
  PROJECTOR_THEMES,
  ProjectorBroadcastState,
  ProjectorSettings,
  SECTION_KIND_META,
  SectionKind,
  SectionRecommendation,
  SmartAudioSnapshot,
  SmartKaraokeProject,
  SongSectionMarker,
  VideoMeta,
  buildSectionRecommendations,
  clamp,
  formatFileSize,
  formatTime,
  formatTimePrecise,
  getActiveApprovedLyric,
  getActiveSectionMarker,
  parseTime,
  roundTenth,
  uid,
} from './types/smartKaraoke';
import { smartAudioEngine } from './engines/smartAudioEngine';
import { OcrProgress, probeVideoFile, runFullVideoOcr } from './engines/ocrPipeline';
import {
  deleteProject,
  exportProjectToJson,
  getProjectBlob,
  listProjects,
  parseProjectBackupJson,
  saveProject,
  saveProjectBlob,
} from './engines/projectStorage';
import { publishProjectorState } from './engines/projectorSync';
import { generateDemoKaraokeVideo } from './engines/demoSampleGenerator';
import { exportTrimmedMp3WithMarkers } from './engines/mp3Converter';
import { SmartTimelineWaveform } from './components/SmartTimelineWaveform';
import { OcrTimelineEditor } from './components/OcrTimelineEditor';
import { ProjectorView } from './components/ProjectorView';

type AppTab = 'operator' | 'ocr' | 'projector';

const ALL_SECTION_KINDS: SectionKind[] = [
  'awal',
  'verse1',
  'verse2',
  'reff',
  'reff_ulangan',
  'bridge',
  'interlude',
  'ending',
  'custom',
];

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Proyek Karaoke';
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function useHashIsProjector(): boolean {
  const [isProj, setIsProj] = useState(() => window.location.hash === '#projector');
  useEffect(() => {
    const onHash = () => setIsProj(window.location.hash === '#projector');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return isProj;
}

export function App() {
  const isStandaloneProjector = useHashIsProjector();
  if (isStandaloneProjector) {
    return <ProjectorView standalone />;
  }
  return <OperatorConsole />;
}

function OperatorConsole() {
  const [activeTab, setActiveTab] = useState<AppTab>('operator');
  const [projects, setProjects] = useState<SmartKaraokeProject[]>([]);
  const [activeProject, setActiveProject] = useState<SmartKaraokeProject | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaMime, setMediaMime] = useState<string>('');
  const [audioSnap, setAudioSnap] = useState<SmartAudioSnapshot>(() => smartAudioEngine.getSnapshot());

  // OCR state
  const [ocrEngine, setOcrEngine] = useState<'tesseract' | 'gemini'>('tesseract');
  const [lightweightCpu, setLightweightCpu] = useState(true);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);

  // UI state
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoPct, setDemoPct] = useState(0);
  const [mp3Exporting, setMp3Exporting] = useState(false);
  const [mp3Pct, setMp3Pct] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [newMarkerKind, setNewMarkerKind] = useState<SectionKind>('reff');
  const [newMarkerLabel, setNewMarkerLabel] = useState('');
  const [markerTimeDrafts, setMarkerTimeDrafts] = useState<Record<string, string>>({});

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const mediaUrlRef = useRef<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4800);
  }, []);

  const replaceMediaUrl = useCallback((blob: Blob | null, mime = '') => {
    if (mediaUrlRef.current) {
      URL.revokeObjectURL(mediaUrlRef.current);
      mediaUrlRef.current = null;
    }
    if (!blob) {
      setMediaUrl(null);
      setMediaMime('');
      return;
    }
    const url = URL.createObjectURL(blob);
    mediaUrlRef.current = url;
    setMediaUrl(url);
    setMediaMime(mime || blob.type || '');
  }, []);

  useEffect(() => {
    return () => {
      if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
      ocrAbortRef.current?.abort();
    };
  }, []);

  // Subscribe to master audio clock
  useEffect(() => {
    return smartAudioEngine.subscribe((snap) => setAudioSnap(snap));
  }, []);

  // Load saved projects on boot
  useEffect(() => {
    void (async () => {
      const saved = await listProjects();
      setProjects(saved);
      if (saved.length > 0) {
        setActiveProject(saved[0]);
        smartAudioEngine.setSettings(saved[0].crossfadeSec, saved[0].fadeOutSec);
        smartAudioEngine.setLoop(saved[0].loop);
        const blob = await getProjectBlob(saved[0].id);
        if (blob) {
          replaceMediaUrl(blob, blob.type);
          try {
            await smartAudioEngine.loadBlob(blob);
          } catch {
            // user can re-link media manually
          }
        }
      }
    })();
  }, [replaceMediaUrl]);

  // Keep muted Operator preview video strictly locked to Master Audio Clock
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mediaUrl) return;
    const diff = Math.abs(video.currentTime - audioSnap.currentTime);
    if (diff > 0.22) {
      try {
        video.currentTime = audioSnap.currentTime;
      } catch {
        // ignore seek before metadata
      }
    }
    if (audioSnap.playing && video.paused) {
      void video.play().catch(() => {});
    } else if (!audioSnap.playing && !video.paused) {
      video.pause();
    }
  }, [audioSnap.currentTime, audioSnap.playing, mediaUrl]);

  // Compute active APPROVED lyric & section from master clock
  const lyricState = useMemo(() => {
    if (!activeProject) return { active: null, next: null };
    return getActiveApprovedLyric(activeProject.ocrEntries, audioSnap.currentTime);
  }, [activeProject, audioSnap.currentTime]);

  const activeSection = useMemo(() => {
    if (!activeProject) return null;
    return getActiveSectionMarker(activeProject.markers, audioSnap.currentTime);
  }, [activeProject, audioSnap.currentTime]);

  // Build Projector payload containing ONLY approved lyrics (zero video, zero non-lyric OCR)
  const projectorPayload = useMemo<ProjectorBroadcastState>(() => {
    return {
      projectId: activeProject?.id ?? null,
      songTitle: activeProject?.title ?? '',
      activeText: lyricState.active?.text ?? '',
      nextText: lyricState.next?.text ?? '',
      activeSectionLabel: activeSection?.label ?? '',
      settings: activeProject?.projector ?? DEFAULT_PROJECTOR_SETTINGS,
      updatedAt: Date.now(),
    };
  }, [activeProject, lyricState.active, lyricState.next, activeSection]);

  // Publish live state to standalone Projector window (#projector)
  useEffect(() => {
    publishProjectorState(projectorPayload);
  }, [projectorPayload]);

  // Persist project edits to IndexedDB
  const persistProject = useCallback(async (updated: SmartKaraokeProject) => {
    const stamped = { ...updated, updatedAt: Date.now() };
    setActiveProject(stamped);
    setProjects((prev) => {
      const others = prev.filter((p) => p.id !== stamped.id);
      return [stamped, ...others].sort((a, b) => b.updatedAt - a.updatedAt);
    });
    smartAudioEngine.setSettings(stamped.crossfadeSec, stamped.fadeOutSec);
    smartAudioEngine.setLoop(stamped.loop);
    try {
      await saveProject(stamped);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Gagal menyimpan perubahan proyek.');
    }
  }, [showNotice]);

  const updateActiveProject = useCallback(
    (updater: (prev: SmartKaraokeProject) => SmartKaraokeProject) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        const next = { ...updater(prev), updatedAt: Date.now() };
        setProjects((list) =>
          [next, ...list.filter((p) => p.id !== next.id)].sort((a, b) => b.updatedAt - a.updatedAt)
        );
        smartAudioEngine.setSettings(next.crossfadeSec, next.fadeOutSec);
        smartAudioEngine.setLoop(next.loop);
        void saveProject(next).catch(() => {});
        return next;
      });
    },
    []
  );

  // Import local MP4 / WebM / MP3 / WAV
  const importMediaFile = useCallback(
    async (file: File) => {
      ocrAbortRef.current?.abort();
      setOcrRunning(false);
      setOcrProgress(null);
      setOcrError(null);

      const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
      replaceMediaUrl(file, file.type);

      let audioInfo = { duration: 0, sampleRate: 44100, channels: 2 };
      let hasAudio = true;
      try {
        audioInfo = await smartAudioEngine.loadBlob(file);
      } catch (err) {
        hasAudio = false;
        showNotice(
          'err',
          err instanceof Error
            ? err.message
            : 'Audio tidak ditemukan pada video ini.'
        );
      }

      const probe = isVideo
        ? await probeVideoFile(file)
        : { duration: 0, width: 0, height: 0, fpsEstimate: 0, hasVideo: false };

      const duration = audioInfo.duration || probe.duration || 0;
      const meta: VideoMeta = {
        fileName: file.name,
        fileSize: file.size,
        duration,
        width: probe.width,
        height: probe.height,
        fpsEstimate: probe.fpsEstimate,
        hasAudio,
        sampleRate: audioInfo.sampleRate,
        channels: audioInfo.channels,
        sourceType: isVideo ? 'video' : 'audio',
      };

      const id = uid('proj');
      const newProject: SmartKaraokeProject = {
        id,
        title: stripExtension(file.name),
        meta,
        ocrEntries: [],
        markers: [],
        recommendations: [],
        loop: null,
        projector: { ...DEFAULT_PROJECTOR_SETTINGS },
        crossfadeSec: 0.9,
        fadeOutSec: 3.5,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      try {
        await saveProjectBlob(id, file);
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error
            ? `${err.message} (Proyek tetap bisa dioperasikan di sesi ini.)`
            : 'File media terlalu besar untuk penyimpanan lokal browser.'
        );
      }

      await persistProject(newProject);
      showNotice(
        'ok',
        `Proyek "${newProject.title}" siap. Lanjutkan ke tab Timeline OCR untuk membaca teks video.`
      );
    },
    [persistProject, replaceMediaUrl, showNotice]
  );

  // Open existing saved project without re-running OCR
  const openSavedProject = async (proj: SmartKaraokeProject) => {
    ocrAbortRef.current?.abort();
    setOcrRunning(false);
    setOcrProgress(null);
    setOcrError(null);
    setActiveProject(proj);
    smartAudioEngine.setSettings(proj.crossfadeSec, proj.fadeOutSec);
    smartAudioEngine.setLoop(proj.loop);

    const blob = await getProjectBlob(proj.id);
    if (blob) {
      replaceMediaUrl(blob, blob.type);
      try {
        await smartAudioEngine.loadBlob(blob);
        showNotice('ok', `Proyek "${proj.title}" dibuka tanpa perlu OCR ulang.`);
      } catch {
        showNotice('err', `Audio proyek "${proj.title}" gagal didekode.`);
      }
    } else {
      replaceMediaUrl(null);
      smartAudioEngine.stop();
      showNotice(
        'err',
        `Data OCR "${proj.title}" dimuat, tetapi file video lokal belum terpasang. Klik "Buka MP4" untuk menautkan ulang.`
      );
    }
  };

  const handleDeleteProject = async (proj: SmartKaraokeProject) => {
    await deleteProject(proj.id);
    const remaining = projects.filter((p) => p.id !== proj.id);
    setProjects(remaining);
    if (activeProject?.id === proj.id) {
      if (remaining.length > 0) {
        await openSavedProject(remaining[0]);
      } else {
        setActiveProject(null);
        replaceMediaUrl(null);
        smartAudioEngine.stop();
      }
    }
    showNotice('ok', `Proyek "${proj.title}" dihapus.`);
  };

  // Run Full Video OCR (real offline Tesseract.js or Google AI Vision)
  const handleStartOcr = async () => {
    if (!activeProject || !mediaUrl) return;
    if (activeProject.meta.sourceType !== 'video') {
      setOcrError('OCR hanya berlaku pada file video karaoke (MP4/WebM/MOV).');
      return;
    }
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setOcrRunning(true);
    setOcrError(null);
    setOcrProgress({
      phase: 'sampling',
      percent: 2,
      message: 'Memulai pemindaian adaptif seluruh frame video…',
    });

    try {
      const duration = audioSnap.duration || activeProject.meta.duration || 12;
      const entries = await runFullVideoOcr({
        videoUrl: mediaUrl,
        duration,
        engine: ocrEngine,
        lightweightCpu,
        signal: controller.signal,
        onProgress: (p) => setOcrProgress(p),
      });

      const recs = buildSectionRecommendations(entries, duration);
      updateActiveProject((prev) => ({
        ...prev,
        ocrEntries: entries,
        recommendations: recs,
        ocrCompletedAt: Date.now(),
        ocrEngineUsed: ocrEngine,
      }));
      showNotice(
        'ok',
        `OCR selesai: ${entries.length} entri teks disimpan (${recs.length} saran bagian siap diperiksa).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Proses OCR gagal.';
      setOcrError(msg);
      showNotice('err', msg);
    } finally {
      setOcrRunning(false);
    }
  };

  const handleCancelOcr = () => {
    ocrAbortRef.current?.abort();
    setOcrRunning(false);
  };

  // Generate 1-click Demo Karaoke Video (WebM with burned-in lyrics)
  const handleLoadDemoVideo = async () => {
    setDemoLoading(true);
    setDemoPct(0);
    try {
      const demoFile = await generateDemoKaraokeVideo((pct) => setDemoPct(pct));
      await importMediaFile(demoFile);
      setActiveTab('ocr');
      showNotice(
        'ok',
        'Video demo "Kasih-Mu Besar" (12 dtk) berhasil dibuat. Klik "Mulai Full Video OCR" untuk menguji ekstraksi lirik!'
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Gagal membuat video demo.');
    } finally {
      setDemoLoading(false);
      setDemoPct(0);
    }
  };

  // Backup JSON export & restore
  const handleExportJson = () => {
    if (!activeProject) return;
    const blob = exportProjectToJson(activeProject);
    downloadBlob(blob, `${activeProject.title.replace(/[^\w\s-]/g, '').trim() || 'gendev-proyek'}.json`);
    setBackupMenuOpen(false);
    showNotice('ok', 'Backup proyek JSON berhasil diunduh.');
  };

  const handleImportJson = async (file: File) => {
    try {
      const imported = await parseProjectBackupJson(file);
      await persistProject(imported);
      replaceMediaUrl(null);
      smartAudioEngine.stop();
      setBackupMenuOpen(false);
      showNotice(
        'ok',
        `Backup "${imported.title}" dipulihkan (${imported.ocrEntries.length} baris OCR, ${imported.markers.length} penanda). Tautkan ulang file MP4 jika ingin memutar audio.`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'File backup JSON tidak valid.');
    }
  };

  // Preserve existing MP3 HD 320 kbps Export feature
  const handleExportMp3Hd = async () => {
    if (!activeProject) return;
    const buf = smartAudioEngine.getAudioBuffer();
    if (!buf) {
      showNotice('err', 'Muat audio/video terlebih dahulu sebelum export MP3 HD.');
      return;
    }
    setBackupMenuOpen(false);
    setMp3Exporting(true);
    setMp3Pct(0);
    try {
      const dur = buf.duration;
      const findMarker = (kinds: SectionKind[]) =>
        activeProject.markers.find((m) => kinds.includes(m.kind));
      const mAwal = findMarker(['awal', 'verse1']);
      const mReff = findMarker(['reff', 'reff_ulangan']);
      const mAkhir = findMarker(['ending']);

      const awal = mAwal?.startSec ?? 0;
      const awalEnd = mAwal?.endSec ?? Math.min(dur, dur * 0.3);
      const reff = mReff?.startSec ?? Math.min(dur, awalEnd);
      const reffEnd = mReff?.endSec ?? Math.min(dur, dur * 0.72);
      const akhir = mAkhir?.startSec ?? Math.min(dur, reffEnd);

      const approved = activeProject.ocrEntries
        .filter((e) => e.approvedAsLyric && e.text.trim())
        .sort((a, b) => a.startSec - b.startSec);

      const result = await exportTrimmedMp3WithMarkers(buf, {
        title: activeProject.title,
        markers: { awal, awalEnd, reff, reffEnd, akhir, endSec: dur },
        lyrics: {
          awal: approved.filter((l) => l.startSec < reff).map((l) => l.text).join('\n'),
          reff: approved
            .filter((l) => l.startSec >= reff && l.startSec < akhir)
            .map((l) => l.text)
            .join('\n'),
          akhir: approved.filter((l) => l.startSec >= akhir).map((l) => l.text).join('\n'),
        },
        syncedLines: approved.map((l) => ({ timeSec: l.startSec, text: l.text })),
        crossfadeSec: activeProject.crossfadeSec,
        fadeOutSec: activeProject.fadeOutSec,
        trimFromAwal: false,
        bitrateKbps: 320,
        onProgress: (p) => setMp3Pct(p),
      });

      downloadBlob(result.blob, `${activeProject.title.replace(/[^\w\s-]/g, '').trim() || 'gendev'}-HD.mp3`);
      showNotice('ok', 'MP3 HD 320 kbps lengkap dengan penanda & lirik tertanam berhasil diekspor.');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Gagal mengekspor MP3 HD.');
    } finally {
      setMp3Exporting(false);
      setMp3Pct(0);
    }
  };

  // Section Marker actions (manual verification required)
  const addMarkerAtPlayhead = () => {
    if (!activeProject) return;
    const dur = audioSnap.duration || activeProject.meta.duration || 60;
    const startSec = roundTenth(clamp(audioSnap.currentTime, 0, Math.max(0, dur - 0.5)));
    const endSec = roundTenth(Math.min(dur, startSec + 16));
    const label = newMarkerLabel.trim() || SECTION_KIND_META[newMarkerKind].shortLabel;
    const marker: SongSectionMarker = {
      id: uid('mk'),
      kind: newMarkerKind,
      label,
      startSec,
      endSec,
      showInQuickControl: true,
    };
    updateActiveProject((prev) => ({
      ...prev,
      markers: [...prev.markers, marker].sort((a, b) => a.startSec - b.startSec),
    }));
    setNewMarkerLabel('');
  };

  const applyRecommendation = (rec: SectionRecommendation) => {
    if (!activeProject) return;
    const marker: SongSectionMarker = {
      id: uid('mk'),
      kind: rec.kind,
      label: rec.label,
      startSec: rec.startSec,
      endSec: rec.endSec,
      showInQuickControl: true,
    };
    updateActiveProject((prev) => ({
      ...prev,
      markers: [...prev.markers, marker].sort((a, b) => a.startSec - b.startSec),
      recommendations: prev.recommendations.filter((r) => r.id !== rec.id),
    }));
    showNotice('ok', `Penanda "${marker.label}" ditambahkan setelah verifikasi operator.`);
  };

  const dismissRecommendation = (recId: string) => {
    updateActiveProject((prev) => ({
      ...prev,
      recommendations: prev.recommendations.filter((r) => r.id !== recId),
    }));
  };

  const patchMarker = (id: string, patch: Partial<SongSectionMarker>) => {
    updateActiveProject((prev) => ({
      ...prev,
      markers: prev.markers
        .map((m) => (m.id === id ? { ...m, ...patch } : m))
        .sort((a, b) => a.startSec - b.startSec),
    }));
  };

  const removeMarker = (id: string) => {
    updateActiveProject((prev) => ({
      ...prev,
      markers: prev.markers.filter((m) => m.id !== id),
      loop: prev.loop?.markerId === id ? null : prev.loop,
    }));
  };

  const commitMarkerTime = (id: string, field: 'startSec' | 'endSec', raw: string) => {
    const key = `${id}:${field}`;
    const parsed = parseTime(raw);
    setMarkerTimeDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (parsed === null || !activeProject) return;
    const m = activeProject.markers.find((x) => x.id === id);
    if (!m) return;
    const dur = audioSnap.duration || activeProject.meta.duration || parsed + 1;
    const clamped = roundTenth(clamp(parsed, 0, Math.max(0.5, dur)));
    if (field === 'startSec') {
      patchMarker(id, {
        startSec: clamped,
        endSec: Math.max(m.endSec, roundTenth(clamped + 1)),
      });
    } else {
      patchMarker(id, {
        endSec: Math.max(roundTenth(m.startSec + 0.5), clamped),
      });
    }
  };

  // WL Quick Control helpers
  const findFirstMarker = (kinds: SectionKind[]): SongSectionMarker | undefined =>
    activeProject?.markers.find((m) => kinds.includes(m.kind));

  const jumpToMarker = (marker: SongSectionMarker | undefined, fallbackLabel: string) => {
    if (!marker) {
      showNotice('err', `Penanda ${fallbackLabel} belum dibuat. Tambahkan di panel Penanda Bagian.`);
      return;
    }
    // Stop looping if operator jumps to a different non-looped section
    if (activeProject?.loop?.enabled && activeProject.loop.markerId !== marker.id) {
      updateActiveProject((prev) => ({ ...prev, loop: null }));
    }
    smartAudioEngine.jumpTo(marker.startSec, marker.label);
  };

  const toggleMarkerLoop = (marker: SongSectionMarker | undefined, fallbackLabel: string) => {
    if (!activeProject) return;
    if (!marker) {
      showNotice('err', `Penanda ${fallbackLabel} belum dibuat. Tambahkan dulu dengan batas mulai & akhir.`);
      return;
    }
    if (marker.endSec <= marker.startSec + 0.5) {
      showNotice('err', `Atur batas akhir "${marker.label}" lebih besar dari titik mulainya untuk looping.`);
      return;
    }
    const isSameActive = activeProject.loop?.enabled && activeProject.loop.markerId === marker.id;
    const nextLoop: LoopConfig | null = isSameActive
      ? null
      : {
          enabled: true,
          label: marker.label,
          startSec: marker.startSec,
          endSec: marker.endSec,
          markerId: marker.id,
        };
    updateActiveProject((prev) => ({ ...prev, loop: nextLoop }));
    if (nextLoop) {
      smartAudioEngine.jumpTo(marker.startSec, `Ulang ${marker.label}`);
    }
  };

  const updateProjectorSettings = (patch: Partial<ProjectorSettings>) => {
    updateActiveProject((prev) => ({
      ...prev,
      projector: { ...prev.projector, ...patch },
    }));
  };

  const customQuickMarkers = useMemo(
    () =>
      (activeProject?.markers ?? []).filter(
        (m) =>
          m.showInQuickControl &&
          !['awal', 'verse1', 'reff', 'bridge', 'ending'].includes(m.kind)
      ),
    [activeProject?.markers]
  );

  const reffMarker = findFirstMarker(['reff', 'reff_ulangan']);
  const isReffLooping = Boolean(
    activeProject?.loop?.enabled && reffMarker && activeProject.loop.markerId === reffMarker.id
  );
  const miniTheme =
    PROJECTOR_THEMES[activeProject?.projector.theme ?? 'worship_dark'] ??
    PROJECTOR_THEMES.worship_dark;

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#E6E8EF]">
      {/* Hidden file inputs */}
      <input
        ref={mediaInputRef}
        type="file"
        accept="video/*,audio/*,.mp4,.webm,.mov,.mp3,.wav,.m4a"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importMediaFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportJson(f);
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0D12]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white">
              <Waves className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-bold tracking-tight text-white">
                Gendev Smart Karaoke
              </h1>
              <div className="font-mono text-[10px] text-slate-400">
                v{__APP_VERSION__}
              </div>
            </div>
          </div>

          {/* 3 clean workspace tabs */}
          <nav className="flex items-center rounded-lg border border-white/10 bg-[#12151E] p-0.5">
            {[
              { id: 'operator' as AppTab, label: 'Operator', icon: Music },
              { id: 'ocr' as AppTab, label: 'Timeline OCR', icon: ScanText },
              { id: 'projector' as AppTab, label: 'Proyektor', icon: MonitorPlay },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    active ? 'bg-violet-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  {tab.id === 'ocr' && activeProject && activeProject.ocrEntries.length > 0 && (
                    <span className="ml-0.5 font-mono text-[10px] opacity-80">
                      ({activeProject.ocrEntries.length})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Buka MP4
            </button>

            <button
              type="button"
              disabled={demoLoading}
              onClick={handleLoadDemoVideo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12151E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              <Film className="h-3.5 w-3.5 text-emerald-400" />
              {demoLoading ? `Membuat Demo ${demoPct}%…` : 'Demo Uji'}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setBackupMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12151E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <Save className="h-3.5 w-3.5" />
                Backup
              </button>
              {backupMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl border border-white/10 bg-[#171B26] p-1.5 shadow-xl">
                  <button
                    type="button"
                    disabled={!activeProject}
                    onClick={handleExportJson}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <FileJson className="h-3.5 w-3.5 text-violet-400" />
                    Export Backup JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-white/10"
                  >
                    <Upload className="h-3.5 w-3.5 text-sky-400" />
                    Pulihkan Backup JSON
                  </button>
                  <div className="my-1 border-t border-white/10" />
                  <button
                    type="button"
                    disabled={!activeProject || !audioSnap.loaded || mp3Exporting}
                    onClick={handleExportMp3Hd}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-400" />
                    {mp3Exporting ? `Export MP3 ${mp3Pct}%…` : 'Export MP3 HD 320 kbps'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Notice toast */}
      {notice && (
        <div className="mx-auto max-w-[1600px] px-4 pt-3">
          <div
            className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs ${
              notice.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {notice.kind === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </div>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-[1600px] px-4 py-4">
        {activeTab === 'ocr' && (
          <OcrTimelineEditor
            entries={activeProject?.ocrEntries ?? []}
            duration={audioSnap.duration || activeProject?.meta.duration || 0}
            currentTime={audioSnap.currentTime}
            hasVideo={Boolean(mediaUrl && activeProject?.meta.sourceType === 'video')}
            ocrRunning={ocrRunning}
            ocrProgress={ocrProgress}
            ocrError={ocrError}
            ocrEngine={ocrEngine}
            lightweightCpu={lightweightCpu}
            onChangeEngine={setOcrEngine}
            onToggleLightweightCpu={setLightweightCpu}
            onStartOcr={() => void handleStartOcr()}
            onCancelOcr={handleCancelOcr}
            onUpdateEntries={(entries) =>
              updateActiveProject((prev) => ({ ...prev, ocrEntries: entries }))
            }
            onSeek={(sec) => smartAudioEngine.seek(sec)}
            onRebuildRecommendations={() => {
              if (!activeProject) return;
              const recs = buildSectionRecommendations(
                activeProject.ocrEntries,
                audioSnap.duration || activeProject.meta.duration || 60
              );
              updateActiveProject((prev) => ({ ...prev, recommendations: recs }));
              showNotice('ok', `${recs.length} saran bagian diperbarui (tetap butuh verifikasi operator).`);
            }}
          />
        )}

        {activeTab === 'projector' && (
          <ProjectorView
            state={projectorPayload}
            onUpdateSettings={updateProjectorSettings}
          />
        )}

        {activeTab === 'operator' && (
          <div className="grid gap-4 lg:grid-cols-12">
            {/* LEFT COLUMN: Saved Projects + Operator-Only Video Preview + Metadata */}
            <section className="space-y-4 lg:col-span-3">
              {/* Saved Projects */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Proyek Lagu Tersimpan ({projects.length})
                  </h2>
                </div>
                {projects.length === 0 ? (
                  <p className="py-3 text-xs text-slate-500">
                    Belum ada proyek. Klik <span className="text-slate-300">Buka MP4</span> atau{' '}
                    <span className="text-slate-300">Demo Uji</span> untuk memulai.
                  </p>
                ) : (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {projects.map((p) => {
                      const isSel = activeProject?.id === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                            isSel
                              ? 'border-violet-500/60 bg-violet-500/15 text-white'
                              : 'border-white/5 bg-[#0E1118] text-slate-300 hover:border-white/15'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void openSavedProject(p)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate font-semibold">{p.title}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatTime(p.meta.duration)} · {p.ocrEntries.length} OCR · {p.markers.length} tanda
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProject(p)}
                            title="Hapus proyek"
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Operator Video Preview (muted, never shown on projector) */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-3.5">
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Preview Video (Khusus Operator)
                </h2>
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-white/10 bg-[#050609]">
                  {mediaUrl &&
                  (activeProject?.meta.sourceType === 'video' || mediaMime.startsWith('video/')) ? (
                    <video
                      ref={videoRef}
                      src={mediaUrl}
                      muted
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-slate-500">
                      <Film className="mb-2 h-6 w-6 opacity-50" />
                      <span>Preview video hanya tampil di layar operator, bukan proyektor.</span>
                    </div>
                  )}
                </div>

                {/* Video metadata */}
                {activeProject && (
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                    <div>
                      <dt className="text-slate-500">Durasi</dt>
                      <dd className="font-mono text-slate-200 tabular-nums">
                        {formatTime(audioSnap.duration || activeProject.meta.duration)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Resolusi</dt>
                      <dd className="font-mono text-slate-200 tabular-nums">
                        {activeProject.meta.width > 0
                          ? `${activeProject.meta.width}×${activeProject.meta.height}`
                          : 'Audio saja'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Audio</dt>
                      <dd className={activeProject.meta.hasAudio ? 'text-emerald-300' : 'text-rose-300'}>
                        {activeProject.meta.hasAudio
                          ? `${Math.round(activeProject.meta.sampleRate / 1000)} kHz · ${activeProject.meta.channels}ch`
                          : 'Tidak ada'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Ukuran / FPS</dt>
                      <dd className="font-mono text-slate-200 tabular-nums">
                        {formatFileSize(activeProject.meta.fileSize) || '—'}
                        {activeProject.meta.fpsEstimate > 0 ? ` · ~${activeProject.meta.fpsEstimate}fps` : ''}
                      </dd>
                    </div>
                  </dl>
                )}
              </div>
            </section>

            {/* CENTER COLUMN: Master Clock Audio Player + WL Quick Control + Loop */}
            <section className="space-y-4 lg:col-span-5">
              {/* Audio Player & Master Clock Timeline */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-4">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      Master Clock Audio Player
                    </div>
                    <h2 className="mt-0.5 text-lg font-bold text-white">
                      {activeProject?.title || 'Belum ada lagu aktif'}
                    </h2>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <span className="text-xl font-bold text-white">
                      {formatTimePrecise(audioSnap.currentTime)}
                    </span>
                    <span className="ml-1.5 text-xs text-slate-400">
                      / {formatTime(audioSnap.duration)}
                    </span>
                  </div>
                </div>

                {/* Live level bar */}
                <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    style={{ width: `${Math.round(audioSnap.level * 100)}%` }}
                    className="h-full rounded-full bg-emerald-400 transition-[width] duration-75"
                  />
                </div>

                <SmartTimelineWaveform
                  peaks={audioSnap.peaks}
                  duration={audioSnap.duration || activeProject?.meta.duration || 0}
                  currentTime={audioSnap.currentTime}
                  markers={activeProject?.markers ?? []}
                  loop={activeProject?.loop ?? null}
                  onSeek={(sec) => smartAudioEngine.seek(sec)}
                />

                {audioSnap.decodeError && (
                  <p className="mt-2 text-xs text-rose-300">{audioSnap.decodeError}</p>
                )}

                {/* Transport controls */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!audioSnap.loaded}
                      onClick={() =>
                        audioSnap.playing ? smartAudioEngine.pause() : smartAudioEngine.play()
                      }
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-violet-600 px-4 text-xs font-bold uppercase tracking-wide text-white hover:bg-violet-500 disabled:opacity-40"
                    >
                      {audioSnap.playing ? (
                        <>
                          <Pause className="h-4 w-4 fill-current" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 fill-current" />
                          Play
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!audioSnap.loaded}
                      onClick={() => smartAudioEngine.stop()}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-40"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop
                    </button>
                    <button
                      type="button"
                      disabled={!audioSnap.loaded}
                      onClick={() => smartAudioEngine.restart()}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-3 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Awal
                    </button>
                    <button
                      type="button"
                      disabled={!audioSnap.playing}
                      onClick={() => smartAudioEngine.fadeOutAndStop()}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/15 disabled:opacity-40"
                    >
                      {audioSnap.isFadingOut ? 'Fading…' : 'Fade Out'}
                    </button>
                  </div>

                  {/* Volume */}
                  <div className="flex items-center gap-2">
                    <Volume2 className="h-4 w-4 text-slate-400" />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={audioSnap.volume}
                      onChange={(e) => smartAudioEngine.setVolume(Number(e.target.value))}
                      className="console-slider w-24"
                    />
                  </div>
                </div>

                {/* Crossfade & Fade-Out tuning */}
                {activeProject && (
                  <div className="mt-3 grid grid-cols-2 gap-3 border-t border-white/10 pt-3 text-[11px] text-slate-400">
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>Crossfade Pindah</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {activeProject.crossfadeSec.toFixed(1)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={2.8}
                        step={0.1}
                        value={activeProject.crossfadeSec}
                        onChange={(e) =>
                          updateActiveProject((prev) => ({
                            ...prev,
                            crossfadeSec: Number(e.target.value),
                          }))
                        }
                        className="console-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>Durasi Fade Out</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {activeProject.fadeOutSec.toFixed(1)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={8}
                        step={0.5}
                        value={activeProject.fadeOutSec}
                        onChange={(e) =>
                          updateActiveProject((prev) => ({
                            ...prev,
                            fadeOutSec: Number(e.target.value),
                          }))
                        }
                        className="console-slider w-full"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* WL QUICK CONTROL (Large >=48px buttons) */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    WL Quick Control
                  </h2>
                  {activeProject?.loop?.enabled && (
                    <button
                      type="button"
                      onClick={() => updateActiveProject((prev) => ({ ...prev, loop: null }))}
                      className="inline-flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/20 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/30"
                    >
                      <Repeat className="h-3 w-3" />
                      Matikan Loop ({activeProject.loop.label})
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => jumpToMarker(findFirstMarker(['awal']), 'AWAL')}
                    className="h-14 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-xs font-bold uppercase tracking-wide text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    AWAL
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => jumpToMarker(findFirstMarker(['verse1', 'verse2']), 'VERSE')}
                    className="h-14 rounded-xl border border-sky-500/40 bg-sky-500/15 text-xs font-bold uppercase tracking-wide text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
                  >
                    VERSE
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => jumpToMarker(reffMarker, 'REFF')}
                    className="h-14 rounded-xl border border-violet-500/50 bg-violet-500/25 text-xs font-bold uppercase tracking-wide text-white transition hover:bg-violet-500/35 disabled:opacity-40"
                  >
                    REFF
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => toggleMarkerLoop(reffMarker, 'REFF')}
                    className={`flex h-14 flex-col items-center justify-center rounded-xl border text-xs font-bold uppercase tracking-wide transition disabled:opacity-40 ${
                      isReffLooping
                        ? 'border-violet-300 bg-violet-600 text-white'
                        : 'border-violet-400/40 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
                    }`}
                  >
                    <Repeat className="mb-0.5 h-3.5 w-3.5" />
                    {isReffLooping ? 'STOP LOOP' : 'ULANGI REFF'}
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => jumpToMarker(findFirstMarker(['bridge']), 'BRIDGE')}
                    className="h-14 rounded-xl border border-amber-500/40 bg-amber-500/15 text-xs font-bold uppercase tracking-wide text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
                  >
                    BRIDGE
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => jumpToMarker(findFirstMarker(['ending']), 'ENDING')}
                    className="h-14 rounded-xl border border-rose-500/40 bg-rose-500/15 text-xs font-bold uppercase tracking-wide text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-40"
                  >
                    ENDING
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() =>
                      audioSnap.playing ? smartAudioEngine.pause() : smartAudioEngine.play()
                    }
                    className="h-14 rounded-xl border border-white/15 bg-white/10 text-xs font-bold uppercase tracking-wide text-white transition hover:bg-white/15 disabled:opacity-40"
                  >
                    {audioSnap.playing ? 'PAUSE' : 'PLAY'}
                  </button>
                  <button
                    type="button"
                    disabled={!audioSnap.loaded}
                    onClick={() => smartAudioEngine.stop()}
                    className="h-14 rounded-xl border border-white/10 bg-[#0E1118] text-xs font-bold uppercase tracking-wide text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    STOP
                  </button>
                </div>

                {/* Dynamic custom marker buttons */}
                {customQuickMarkers.length > 0 && (
                  <div className="mt-3 border-t border-white/10 pt-3">
                    <div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                      Tombol Navigasi Kustom
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {customQuickMarkers.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          disabled={!audioSnap.loaded}
                          onClick={() => jumpToMarker(m, m.label)}
                          style={{ borderColor: `${SECTION_KIND_META[m.kind].color}66` }}
                          className="h-10 rounded-lg border bg-[#0E1118] px-3.5 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-40"
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* RIGHT COLUMN: Mini Projector Preview + Section Markers + Non-Auto Recommendations */}
            <section className="space-y-4 lg:col-span-4">
              {/* Mini Approved-Only Projector Preview */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Output Proyektor (Hanya Lirik Disetujui)
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateProjectorSettings({
                          blackout: !(activeProject?.projector.blackout ?? false),
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold ${
                        activeProject?.projector.blackout
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                          : 'border-white/10 bg-[#0E1118] text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <EyeOff className="h-3 w-3" />
                      {activeProject?.projector.blackout ? 'On' : 'Kosong'}
                    </button>
                    <a
                      href="#projector"
                      target="gendev_projector"
                      rel="noopener"
                      className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-violet-500"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Layar 2
                    </a>
                  </div>
                </div>
                <div
                  style={{
                    background: activeProject?.projector.blackout ? '#000000' : miniTheme.bg,
                  }}
                  className="flex min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/10 px-4 py-5 text-center"
                >
                  {!activeProject?.projector.blackout && (
                    <>
                      {activeSection && (
                        <div
                          style={{ color: miniTheme.accent }}
                          className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest"
                        >
                          {activeSection.label}
                        </div>
                      )}
                      <p
                        style={{ color: miniTheme.text }}
                        className="text-base font-semibold leading-snug"
                      >
                        {lyricState.active?.text || (
                          <span className="text-xs font-normal opacity-50">
                            {activeProject?.ocrEntries.some((e) => e.approvedAsLyric)
                              ? 'Menunggu lirik sesuai posisi audio…'
                              : 'Belum ada lirik disetujui di tab Timeline OCR.'}
                          </span>
                        )}
                      </p>
                      {lyricState.next?.text && lyricState.active?.text && (
                        <p
                          style={{ color: miniTheme.muted }}
                          className="mt-1.5 text-xs opacity-60"
                        >
                          {lyricState.next.text}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Section Markers Editor */}
              <div className="rounded-xl border border-white/10 bg-[#12151E] p-3.5">
                <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Penanda Bagian Lagu
                </h2>

                {/* Add marker form */}
                <div className="mb-3 flex flex-wrap gap-1.5">
                  <select
                    value={newMarkerKind}
                    onChange={(e) => setNewMarkerKind(e.target.value as SectionKind)}
                    className="rounded-lg border border-white/10 bg-[#0E1118] px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
                  >
                    {ALL_SECTION_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {SECTION_KIND_META[k].label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newMarkerLabel}
                    onChange={(e) => setNewMarkerLabel(e.target.value)}
                    placeholder="Label (opsional)"
                    className="min-w-[100px] flex-1 rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!activeProject}
                    onClick={addMarkerAtPlayhead}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-600 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Di {formatTime(audioSnap.currentTime)}
                  </button>
                </div>

                {/* Marker rows */}
                {(activeProject?.markers ?? []).length === 0 ? (
                  <p className="py-2 text-xs text-slate-500">
                    Belum ada penanda bagian. Putar audio lalu klik tambah di posisi yang diinginkan.
                  </p>
                ) : (
                  <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                    {activeProject!.markers.map((m) => {
                      const meta = SECTION_KIND_META[m.kind];
                      const isLooping =
                        activeProject?.loop?.enabled && activeProject.loop.markerId === m.id;
                      const startKey = `${m.id}:startSec`;
                      const endKey = `${m.id}:endSec`;
                      return (
                        <div
                          key={m.id}
                          style={{ borderLeftColor: meta.color }}
                          className="rounded-lg border border-white/10 border-l-[3px] bg-[#0E1118] p-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={m.label}
                              onChange={(e) => patchMarker(m.id, { label: e.target.value })}
                              className="min-w-0 flex-1 bg-transparent font-semibold text-white focus:outline-none"
                            />
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleMarkerLoop(m, m.label)}
                                title="Ulangi bagian ini terus-menerus"
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isLooping
                                    ? 'bg-violet-600 text-white'
                                    : 'bg-white/10 text-slate-300 hover:bg-violet-500/30'
                                }`}
                              >
                                Loop
                              </button>
                              <button
                                type="button"
                                onClick={() => removeMarker(m.id)}
                                className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                            <div className="flex items-center gap-1">
                              <span className="text-slate-500">Mulai</span>
                              <input
                                type="text"
                                value={markerTimeDrafts[startKey] ?? formatTimePrecise(m.startSec)}
                                onChange={(e) =>
                                  setMarkerTimeDrafts((p) => ({ ...p, [startKey]: e.target.value }))
                                }
                                onBlur={(e) => commitMarkerTime(m.id, 'startSec', e.target.value)}
                                className="w-14 rounded border border-white/10 bg-[#12151E] px-1 py-0.5 font-mono text-white tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  patchMarker(m.id, {
                                    startSec: roundTenth(audioSnap.currentTime),
                                    endSec: Math.max(m.endSec, roundTenth(audioSnap.currentTime + 1)),
                                  })
                                }
                                className="rounded bg-white/10 px-1 py-0.5 text-[10px] hover:bg-violet-600"
                              >
                                Set
                              </button>
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-slate-500">Akhir</span>
                              <input
                                type="text"
                                value={markerTimeDrafts[endKey] ?? formatTimePrecise(m.endSec)}
                                onChange={(e) =>
                                  setMarkerTimeDrafts((p) => ({ ...p, [endKey]: e.target.value }))
                                }
                                onBlur={(e) => commitMarkerTime(m.id, 'endSec', e.target.value)}
                                className="w-14 rounded border border-white/10 bg-[#12151E] px-1 py-0.5 font-mono text-white tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  patchMarker(m.id, {
                                    endSec: Math.max(
                                      roundTenth(m.startSec + 0.5),
                                      roundTenth(audioSnap.currentTime)
                                    ),
                                  })
                                }
                                className="rounded bg-white/10 px-1 py-0.5 text-[10px] hover:bg-violet-600"
                              >
                                Set
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Non-automatic Section Recommendations */}
              {activeProject && activeProject.recommendations.length > 0 && (
                <div className="rounded-xl border border-violet-500/30 bg-[#12151E] p-3.5">
                  <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-violet-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    Rekomendasi Bagian (Butuh Verifikasi)
                  </h2>
                  <p className="mb-2.5 text-[11px] text-slate-400">
                    Tidak diterapkan otomatis. Periksa lalu klik Terapkan jika sudah tepat.
                  </p>
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {activeProject.recommendations.map((rec) => (
                      <div
                        key={rec.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white">
                            {rec.label}{' '}
                            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                              ({formatTime(rec.startSec)}–{formatTime(rec.endSec)})
                            </span>
                          </div>
                          <div className="truncate text-[10px] text-slate-400">{rec.reason}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => applyRecommendation(rec)}
                            className="rounded bg-violet-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-violet-500"
                          >
                            Terapkan
                          </button>
                          <button
                            type="button"
                            onClick={() => dismissRecommendation(rec.id)}
                            className="rounded bg-white/10 px-1.5 py-1 text-[10px] text-slate-300 hover:bg-white/15"
                          >
                            Abaikan
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
