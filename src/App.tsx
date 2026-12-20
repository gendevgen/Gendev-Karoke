import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  Save,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Upload,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  GroundingSource,
  KaraokeEngineSnapshot,
  KaraokeLyrics,
  KaraokeMarkers,
  KaraokeTrack,
  MARKER_META,
  MARKER_RANGE_KEYS,
  MarkerBoundKey,
  MarkerKey,
  clamp,
  createEmptyLyrics,
  formatFileSize,
  formatTime,
  getActiveLyricLineIndex,
  hasAnyLyrics,
  normalizeMarkers,
  parseLrcToSyncedLines,
  parseTime,
  sanitizeFileName,
  serializeSyncedLinesToLrc,
  suggestDefaultMarkers,
} from './types/karaoke';
import { karaokeEngine } from './engines/karaokeEngine';
import { readEmbeddedMarkers } from './engines/id3Markers';
import { exportTrimmedMp3WithMarkers } from './engines/mp3Converter';
import {
  deleteTrack,
  getMediaBlob,
  listTracks,
  saveMediaBlob,
  saveTrack,
} from './engines/karaokeStorage';
import { WaveformTimeline } from './components/WaveformTimeline';
import { HomePlayerView } from './components/HomePlayerView';
import {
  generateDemoKaraokeVideo,
  generateDemoWorshipMp3,
} from './engines/demoSampleGenerator';
import { alignMarkersAndLyricsWithAI } from './engines/aiAligner';

type AppMenu = 'home' | 'tools';

export function App() {
  const [activeMenu, setActiveMenu] = useState<AppMenu>('home');
  const [tracks, setTracks] = useState<KaraokeTrack[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [snap, setSnap] = useState<KaraokeEngineSnapshot>(() => karaokeEngine.getSnapshot());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [exportTitle, setExportTitle] = useState('');
  const [trimFromAwal, setTrimFromAwal] = useState(false);
  const [converting, setConverting] = useState(false);
  const [convertPct, setConvertPct] = useState(0);
  const [demoBusy, setDemoBusy] = useState(false);
  const [videoDemoBusy, setVideoDemoBusy] = useState(false);
  const [videoDemoPct, setVideoDemoPct] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState('');
  const [useSearchGrounding, setUseSearchGrounding] = useState(true);
  const [aiSources, setAiSources] = useState<GroundingSource[]>([]);
  const [lrcDraft, setLrcDraft] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [showVideoLyrics, setShowVideoLyrics] = useState(true);

  const [timeDrafts, setTimeDrafts] = useState<Record<MarkerBoundKey, string>>({
    awal: '00:00',
    awalEnd: '00:00',
    reff: '00:00',
    reffEnd: '00:00',
    akhir: '00:00',
    endSec: '00:00',
  });

  const syncDraftsFromMarkers = (m: KaraokeMarkers) => {
    setTimeDrafts({
      awal: formatTime(m.awal),
      awalEnd: formatTime(m.awalEnd),
      reff: formatTime(m.reff),
      reffEnd: formatTime(m.reffEnd),
      akhir: formatTime(m.akhir),
      endSec: formatTime(m.endSec),
    });
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const activeVideoUrlRef = useRef<string | null>(null);

  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? null;

  // Subscribe to dual-deck Web Audio engine
  useEffect(() => {
    return karaokeEngine.subscribe(setSnap);
  }, []);

  // Load saved library from IndexedDB
  useEffect(() => {
    let alive = true;
    void (async () => {
      const loadedRaw = await listTracks();
      const loaded = loadedRaw.map((tr) => ({
        ...tr,
        markers: normalizeMarkers(tr.markers, tr.duration),
      }));
      if (!alive) return;
      setTracks(loaded);
      if (loaded[0]) {
        void activateTrack(loaded[0]);
      }
      setHydrated(true);
    })();
    return () => {
      alive = false;
      karaokeEngine.stop();
      if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep video element smoothly locked to the active Web Audio deck (video is muted!)
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoUrl || !activeTrack || activeTrack.sourceType !== 'video') return;
    const diff = Math.abs(v.currentTime - snap.currentTime);
    if (diff > 0.28) {
      try {
        v.currentTime = snap.currentTime;
      } catch {
        // video metadata not ready yet
      }
    }
    if (snap.playing && v.paused) {
      void v.play().catch(() => {});
    } else if (!snap.playing && !v.paused) {
      v.pause();
    }
  }, [snap.currentTime, snap.playing, videoUrl, activeTrack]);

  // Sync marker drafts & export title when active track changes
  useEffect(() => {
    if (!activeTrack) return;
    setExportTitle(activeTrack.title);
    setLrcDraft(serializeSyncedLinesToLrc(activeTrack.syncedLines));
    setAiSources([]);
    syncDraftsFromMarkers(normalizeMarkers(activeTrack.markers, activeTrack.duration));
    karaokeEngine.syncSettings(
      activeTrack.markers,
      activeTrack.crossfadeSec,
      activeTrack.fadeOutSec
    );
  }, [activeTrack?.id]);

  // Push live settings changes to audio engine
  useEffect(() => {
    if (!activeTrack) return;
    karaokeEngine.syncSettings(
      activeTrack.markers,
      activeTrack.crossfadeSec,
      activeTrack.fadeOutSec
    );
  }, [activeTrack?.markers, activeTrack?.crossfadeSec, activeTrack?.fadeOutSec]);

  // Keyboard shortcuts for effortless live worship operation: Space, 1 (AWAL), 2 (REFF), 3 (AKHIR), F (Fade Out)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (!activeTrack || !snap.loaded) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (snap.playing) karaokeEngine.pause();
        else karaokeEngine.play();
      } else if (e.key === '1') {
        karaokeEngine.jumpToMarker('awal');
      } else if (e.key === '2') {
        karaokeEngine.jumpToMarker('reff');
      } else if (e.key === '3') {
        karaokeEngine.jumpToMarker('akhir');
      } else if (e.key === 'f' || e.key === 'F') {
        karaokeEngine.fadeOutAndStop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTrack, snap.loaded, snap.playing]);

  const setVideoObjectUrl = (url: string | null) => {
    if (activeVideoUrlRef.current) {
      URL.revokeObjectURL(activeVideoUrlRef.current);
    }
    activeVideoUrlRef.current = url;
    setVideoUrl(url);
  };

  const activateTrack = async (track: KaraokeTrack) => {
    setActiveTrackId(track.id);
    setNotice(null);
    const blob = await getMediaBlob(track.id);
    if (!blob) {
      setVideoObjectUrl(null);
      setNotice({ kind: 'err', text: 'File media tidak ditemukan di browser. Muat ulang file MP4/MP3.' });
      return;
    }

    if (track.sourceType === 'video') {
      setVideoObjectUrl(URL.createObjectURL(blob));
    } else {
      setVideoObjectUrl(null);
    }

    karaokeEngine.syncSettings(track.markers, track.crossfadeSec, track.fadeOutSec);
    try {
      const dur = await karaokeEngine.loadBlob(blob);
      if (Math.abs(dur - track.duration) > 0.5) {
        updateTrackFields(track.id, { duration: dur });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Gagal memuat audio.' });
    }
  };

  const persistDebounced = useCallback((track: KaraokeTrack) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void saveTrack(track).catch(() => {});
    }, 260);
  }, []);

  const updateTrackFields = (trackId: string, patch: Partial<KaraokeTrack>) => {
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== trackId) return t;
        const next = { ...t, ...patch, updatedAt: Date.now() };
        persistDebounced(next);
        return next;
      })
    );
  };

  const handleMarkerChange = (target: MarkerBoundKey, rawSec: number) => {
    if (!activeTrack) return;
    const maxDur = Math.max(1, snap.duration || activeTrack.duration);
    const val = Math.round(clamp(rawSec, 0, maxDur) * 10) / 10;
    const cur = normalizeMarkers(activeTrack.markers, maxDur);
    const nextMarkers: KaraokeMarkers = { ...cur, [target]: val };

    if (target === 'awal' && nextMarkers.awalEnd < val) {
      nextMarkers.awalEnd = val;
    } else if (target === 'awalEnd' && val < nextMarkers.awal) {
      nextMarkers.awal = val;
    } else if (target === 'reff' && nextMarkers.reffEnd < val) {
      nextMarkers.reffEnd = val;
    } else if (target === 'reffEnd' && val < nextMarkers.reff) {
      nextMarkers.reff = val;
    } else if (target === 'akhir' && nextMarkers.endSec <= val) {
      nextMarkers.endSec = Math.min(maxDur, val + Math.max(4, activeTrack.fadeOutSec));
    } else if (target === 'endSec' && val < nextMarkers.akhir) {
      nextMarkers.akhir = Math.max(0, val - 0.5);
    }

    syncDraftsFromMarkers(nextMarkers);
    updateTrackFields(activeTrack.id, { markers: nextMarkers });
  };

  const handleImportFile = async (file: File) => {
    setNotice(null);
    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isAudio =
      file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg)$/i.test(file.name);

    if (!isVideo && !isAudio) {
      setNotice({
        kind: 'err',
        text: 'Format file belum didukung. Pilih video karaoke MP4/WebM/MOV atau audio MP3/WAV/M4A.',
      });
      return;
    }

    // Check for embedded AWAL / REFF / AKHIR markers inside MP3!
    let embedded: ReturnType<typeof readEmbeddedMarkers> = null;
    if (/\.mp3$/i.test(file.name) || file.type === 'audio/mpeg') {
      try {
        const arr = await file.arrayBuffer();
        embedded = readEmbeddedMarkers(arr);
      } catch {
        embedded = null;
      }
    }

    const tempId = `trk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const baseTitle =
      embedded?.markers?.title ||
      embedded?.title ||
      file.name.replace(/\.[^/.]+$/, '').trim() ||
      'Lagu Karaoke';

    if (isVideo) {
      setVideoObjectUrl(URL.createObjectURL(file));
    } else {
      setVideoObjectUrl(null);
    }

    try {
      const duration = await karaokeEngine.loadBlob(file);
      const markers = embedded?.markers
        ? normalizeMarkers(embedded.markers, duration)
        : suggestDefaultMarkers(duration);

      const restoredLyrics = embedded?.markers?.lyrics ?? embedded?.lyrics ?? createEmptyLyrics();
      const restoredSynced = embedded?.markers?.syncedLines ?? embedded?.syncedLines;
      const newTrack: KaraokeTrack = {
        id: tempId,
        title: baseTitle,
        sourceType: isVideo ? 'video' : 'mp3',
        fileName: file.name,
        fileSize: file.size,
        duration,
        markers,
        crossfadeSec: embedded?.markers?.crossfadeSec ?? 1.2,
        fadeOutSec: embedded?.markers?.fadeOutSec ?? 3.5,
        lyrics: restoredLyrics,
        syncedLines: restoredSynced,
        hasEmbeddedMarkers: Boolean(embedded?.markers),
        isExportedMp3: Boolean(embedded?.markers),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await saveMediaBlob(newTrack.id, file);
      await saveTrack(newTrack);

      setTracks((prev) => [newTrack, ...prev]);
      setActiveTrackId(newTrack.id);
      setExportTitle(newTrack.title);
      syncDraftsFromMarkers(newTrack.markers);
      karaokeEngine.syncSettings(newTrack.markers, newTrack.crossfadeSec, newTrack.fadeOutSec);
      if (isVideo) {
        setActiveMenu('tools');
      }

      const gotLyrics = hasAnyLyrics(restoredLyrics);
      setNotice({
        kind: 'ok',
        text: embedded?.markers
          ? `MP3 dimuat! Penanda tertanam (AWAL ${formatTime(markers.awal)} · REFF ${formatTime(markers.reff)} · AKHIR ${formatTime(markers.akhir)})${gotLyrics ? ' dan lirik' : ''} otomatis dipulihkan.`
          : gotLyrics
            ? 'MP3 dimuat lengkap dengan lirik tertanam. Atur 3 penanda AWAL, REFF, dan AKHIR lalu simpan.'
            : `${isVideo ? 'Video karaoke' : 'Audio'} berhasil dimuat. Atur 3 penanda AWAL, REFF, AKHIR, dan lirik lalu simpan ke MP3 HD.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca file media.',
      });
    }
  };

  const handleConvertAndSave = async (mode: 'library' | 'download') => {
    const buffer = karaokeEngine.getAudioBuffer();
    if (!activeTrack || !buffer) {
      setNotice({ kind: 'err', text: 'Muat video atau audio terlebih dahulu sebelum convert ke MP3 HD.' });
      return;
    }

    const finalTitle = sanitizeFileName(exportTitle || activeTrack.title);
    setConverting(true);
    setConvertPct(1);
    setNotice(null);

    try {
      const result = await exportTrimmedMp3WithMarkers(buffer, {
        title: finalTitle,
        markers: activeTrack.markers,
        lyrics: activeTrack.lyrics,
        syncedLines: activeTrack.syncedLines,
        crossfadeSec: activeTrack.crossfadeSec,
        fadeOutSec: activeTrack.fadeOutSec,
        trimFromAwal,
        bitrateKbps: 320,
        onProgress: setConvertPct,
      });

      const fileName = `${finalTitle}.mp3`;

      if (mode === 'download') {
        const dlUrl = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
        setNotice({
          kind: 'ok',
          text: `Berhasil! "${fileName}" (MP3 HD 320 kbps) diunduh lengkap dengan penanda AWAL/REFF/AKHIR dan lirik tertanam.`,
        });
      } else {
        const newId = `mp3-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const newTrack: KaraokeTrack = {
          id: newId,
          title: finalTitle,
          sourceType: 'mp3',
          fileName,
          fileSize: result.blob.size,
          duration: result.durationSec,
          markers: result.adjustedMarkers,
          crossfadeSec: activeTrack.crossfadeSec,
          fadeOutSec: activeTrack.fadeOutSec,
          lyrics: activeTrack.lyrics,
          syncedLines: result.adjustedSyncedLines,
          hasEmbeddedMarkers: true,
          isExportedMp3: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        await saveMediaBlob(newId, result.blob);
        await saveTrack(newTrack);
        setTracks((prev) => [newTrack, ...prev]);
        setNotice({
          kind: 'ok',
          text: `Lagu baru "${finalTitle}" (MP3 HD) tersimpan di Daftar Lagu lengkap dengan 3 penanda dan lirik tertanam.`,
        });
      }
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengonversi ke MP3 HD.',
      });
    } finally {
      setConverting(false);
      setConvertPct(0);
    }
  };

  const handleMoveTrack = (trackId: string, dir: -1 | 1) => {
    setTracks((prev) => {
      const idx = prev.findIndex((t) => t.id === trackId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleGenerateDemo = async () => {
    setDemoBusy(true);
    setNotice(null);
    try {
      const { track, blob, verifiedMarkersOk } = await generateDemoWorshipMp3();
      await saveMediaBlob(track.id, blob);
      await saveTrack(track);
      setTracks((prev) => [track, ...prev]);
      setActiveTrackId(track.id);
      setVideoObjectUrl(null);
      setExportTitle(track.title);
      syncDraftsFromMarkers(track.markers);
      karaokeEngine.syncSettings(track.markers, track.crossfadeSec, track.fadeOutSec);
      await karaokeEngine.loadBlob(blob);
      setNotice({
        kind: 'ok',
        text: verifiedMarkersOk
          ? `Demo "${track.title}" (MP3 HD 320 kbps) siap! Uji tekan PLAY lalu pindah AWAL / REFF / AKHIR — lirik & penanda tertanam terverifikasi aktif.`
          : `Demo "${track.title}" dimuat ke Playlist. Silakan uji tombol AWAL, REFF, AKHIR, dan Fade Out.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal membuat lagu demo uji.',
      });
    } finally {
      setDemoBusy(false);
    }
  };

  const handleDeleteTrack = async (trackId: string) => {
    const remaining = tracks.filter((t) => t.id !== trackId);
    setTracks(remaining);
    setConfirmDeleteId(null);
    await deleteTrack(trackId);
    if (activeTrackId === trackId) {
      karaokeEngine.stop();
      setVideoObjectUrl(null);
      if (remaining[0]) {
        void activateTrack(remaining[0]);
      } else {
        setActiveTrackId(null);
      }
    }
  };

  const triggerFilePicker = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleLyricChange = (key: MarkerKey, text: string) => {
    if (!activeTrack) return;
    const nextLyrics: KaraokeLyrics = {
      ...(activeTrack.lyrics ?? createEmptyLyrics()),
      [key]: text,
    };
    updateTrackFields(activeTrack.id, { lyrics: nextLyrics });
  };

  const handleToggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else if (el.requestFullscreen) {
      void el.requestFullscreen();
    }
  };

  const handleCreateVideoDemo = async () => {
    setVideoDemoBusy(true);
    setVideoDemoPct(0);
    setNotice(null);
    try {
      const videoFile = await generateDemoKaraokeVideo(setVideoDemoPct);
      await handleImportFile(videoFile);
      setActiveMenu('tools');
      setNotice({
        kind: 'ok',
        text: 'Video karaoke demo (lirik terbakar di layar) siap! Klik "Sesuaikan dengan AI Google" untuk menguji Smart Frame Scan + Energi Musik + LRC otomatis.',
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal membuat video karaoke demo.',
      });
    } finally {
      setVideoDemoBusy(false);
      setVideoDemoPct(0);
    }
  };

  const handleAiAlign = async () => {
    const buffer = karaokeEngine.getAudioBuffer();
    if (!activeTrack || !buffer) {
      setNotice({
        kind: 'err',
        text: 'Muat video atau audio terlebih dahulu sebelum menjalankan analisis AI Google.',
      });
      return;
    }

    setAiBusy(true);
    setAiStatus('Menyiapkan analisis…');
    setNotice(null);

    try {
      const result = await alignMarkersAndLyricsWithAI({
        title: exportTitle || activeTrack.title,
        buffer,
        videoUrl: activeTrack.sourceType === 'video' ? videoUrl : null,
        existingLyrics: activeTrack.lyrics,
        useSearchGrounding,
        onStatus: setAiStatus,
      });

      const normalized = normalizeMarkers(result.markers, buffer.duration);
      const nextLyrics: KaraokeLyrics = {
        awal: result.lyrics.awal || activeTrack.lyrics?.awal || '',
        reff: result.lyrics.reff || activeTrack.lyrics?.reff || '',
        akhir: result.lyrics.akhir || activeTrack.lyrics?.akhir || '',
      };
      const nextSynced =
        result.syncedLines.length > 0 ? result.syncedLines : activeTrack.syncedLines;

      syncDraftsFromMarkers(normalized);
      setLrcDraft(serializeSyncedLinesToLrc(nextSynced));
      setAiSources(result.sources);
      updateTrackFields(activeTrack.id, {
        markers: normalized,
        lyrics: nextLyrics,
        syncedLines: nextSynced,
      });

      const scanInfo =
        result.scannedFrameCount > 0 ? ` (${result.scannedFrameCount} frame lirik dipindai)` : '';
      const lrcInfo =
        result.syncedLines.length > 0 ? ` · ${result.syncedLines.length} baris LRC` : '';
      setNotice({
        kind: 'ok',
        text: `AI Google selesai${scanInfo}${lrcInfo}! AWAL ${formatTime(normalized.awal)}–${formatTime(normalized.awalEnd)} · REFF ${formatTime(normalized.reff)}–${formatTime(normalized.reffEnd)} · AKHIR ${formatTime(normalized.akhir)}–${formatTime(normalized.endSec)}.${result.notes ? ` ${result.notes}` : ''}`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Analisis AI Google gagal.',
      });
    } finally {
      setAiBusy(false);
      setAiStatus('');
    }
  };

  const displayedMarker: MarkerKey | null =
    (snap.isCrossfading && snap.crossfadeTarget) || snap.activeMarker;
  const activeSyncedIdx = getActiveLyricLineIndex(activeTrack?.syncedLines, snap.currentTime);
  const activeSyncedText =
    activeSyncedIdx >= 0 ? activeTrack?.syncedLines?.[activeSyncedIdx]?.text ?? '' : '';
  const activeLyricText =
    activeSyncedText || (displayedMarker ? activeTrack?.lyrics?.[displayedMarker]?.trim() ?? '' : '');
  const trackHasLyrics =
    hasAnyLyrics(activeTrack?.lyrics) || Boolean(activeTrack?.syncedLines?.length);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImportFile(file);
  };

  if (!hydrated) {
    return (
      <div className="h-screen w-screen bg-[#0B0D12] text-slate-300 flex items-center justify-center text-sm">
        Memuat Gendev Karaoke…
      </div>
    );
  }

  return (
    <div
      className="min-h-dvh lg:h-dvh w-full overflow-x-hidden lg:overflow-hidden flex flex-col bg-[#0B0D12] text-[#E6E8EF]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
    >
      {/* Hidden Universal File Input: Video MP4/WebM/MOV OR Audio MP3/WAV/M4A */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/ogg,.mp4,.webm,.mov,.m4v,.mp3,.wav,.m4a,.ogg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
        }}
      />

      {/* Minimal Responsive Top Bar: Brand | Home · Tools | Action */}
      <header className="shrink-0 h-14 px-3 sm:px-5 bg-[#12151E] border-b border-white/[0.08] flex items-center justify-between gap-2 sm:gap-6">
        <button
          type="button"
          onClick={() => setActiveMenu('home')}
          className="flex items-center gap-2 min-w-0 shrink-0 cursor-pointer"
        >
          <Waves className="w-5 h-5 text-violet-400 shrink-0" />
          <span className="text-sm sm:text-base font-semibold tracking-tight text-white whitespace-nowrap">
            Gendev <span className="hidden sm:inline">Karaoke</span>
          </span>
          <span className="hidden md:inline font-mono text-[10px] text-slate-400 tabular-nums">
            v{__APP_VERSION__}
          </span>
        </button>

        {/* Clean 2-Item Menu Switch */}
        <nav className="flex items-center gap-5 sm:gap-8 text-xs sm:text-sm font-medium h-full shrink-0">
          {(
            [
              { id: 'home', label: 'Home' },
              { id: 'tools', label: 'Tools' },
            ] as const
          ).map((item) => {
            const active = activeMenu === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveMenu(item.id)}
                className={`relative h-14 inline-flex items-center whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-violet-500 rounded-full" />
                )}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={triggerFilePicker}
          className="h-9 px-3 sm:px-4 rounded-lg bg-violet-600 hover:bg-violet-500 active:bg-violet-700 text-[11px] sm:text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Upload className="w-3.5 h-3.5 shrink-0" />
          <span className="sm:hidden">Buka</span>
          <span className="hidden sm:inline">
            {activeMenu === 'home' ? 'Tambah MP3' : 'Buka Video / MP3'}
          </span>
        </button>
      </header>

      {/* MENU HOME: 3-Column Live MP3 Player (Playlist | Kontrol | Lirik) */}
      {activeMenu === 'home' ? (
        <HomePlayerView
          tracks={tracks}
          activeTrack={activeTrack}
          snap={snap}
          notice={notice}
          onDismissNotice={() => setNotice(null)}
          onAddMp3Click={triggerFilePicker}
          onSelectTrack={(tr) => void activateTrack(tr)}
          onMoveTrack={handleMoveTrack}
          onDeleteTrack={(id) => void handleDeleteTrack(id)}
          onPlayPause={() => (snap.playing ? karaokeEngine.pause() : karaokeEngine.play())}
          onStop={() => karaokeEngine.stop()}
          onFadeOut={() => karaokeEngine.fadeOutAndStop()}
          onJumpMarker={(key) => karaokeEngine.jumpToMarker(key)}
          onSeek={(sec) => karaokeEngine.seek(sec)}
          onVolumeChange={(v) => karaokeEngine.setVolume(v)}
          onCrossfadeChange={(sec) =>
            activeTrack && updateTrackFields(activeTrack.id, { crossfadeSec: sec })
          }
          onFadeOutSecChange={(sec) =>
            activeTrack && updateTrackFields(activeTrack.id, { fadeOutSec: sec })
          }
          onOpenTools={() => setActiveMenu('tools')}
          onGenerateDemo={() => void handleGenerateDemo()}
          demoBusy={demoBusy}
        />
      ) : (
      /* MENU TOOLS: Video Karaoke Marker Editor + Embedded Lyrics + MP3 HD Converter */
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto lg:overflow-hidden">
        {/* Compact Left Library Sidebar */}
        <aside className="w-full md:w-[220px] xl:w-[258px] shrink-0 max-h-[190px] md:max-h-none flex flex-col min-h-0 bg-[#12151E] border-b md:border-b-0 md:border-r border-white/[0.08]">
          <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Daftar Lagu</span>
            <span className="font-mono tabular-nums text-xs text-slate-400">{tracks.length}</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
            {tracks.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500 border border-dashed border-white/[0.1] rounded-lg leading-relaxed">
                Belum ada lagu. Klik <span className="text-slate-300">Buka Video / MP3</span> untuk mulai.
              </div>
            ) : (
              tracks.map((tr) => {
                const active = tr.id === activeTrackId;
                const confirming = confirmDeleteId === tr.id;
                return (
                  <div
                    key={tr.id}
                    className={`group rounded-lg border transition-colors ${
                      active
                        ? 'bg-violet-500/15 border-violet-500/45'
                        : 'border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-start gap-2 px-2.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => void activateTrack(tr)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          {tr.sourceType === 'video' ? (
                            <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          ) : (
                            <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          <span
                            className={`text-xs font-semibold truncate ${
                              active ? 'text-white' : 'text-slate-200'
                            }`}
                          >
                            {tr.title}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono text-slate-400 tabular-nums">
                          <span>{tr.isExportedMp3 ? 'MP3 HD' : tr.sourceType === 'video' ? 'MP4' : 'AUDIO'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTime(tr.duration)}</span>
                        </div>
                      </button>

                      {confirming ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleDeleteTrack(tr.id)}
                            className="p-1 rounded bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                            title="Ya, hapus"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="p-1 rounded bg-[#171B26] text-slate-300 cursor-pointer"
                            title="Batal"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(tr.id)}
                          className="p-1 rounded text-slate-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
                          title="Hapus lagu"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Studio Area */}
        <main className="relative flex-1 min-w-0 md:min-h-0 md:overflow-y-auto px-3 sm:px-5 py-3 sm:py-5">
          {isDraggingFile && (
            <div className="fixed inset-0 z-50 bg-violet-950/75 border-4 border-dashed border-violet-400 flex items-center justify-center pointer-events-none">
              <div className="text-center space-y-2">
                <Upload className="w-10 h-10 text-violet-300 mx-auto" />
                <div className="text-lg font-bold text-white">Lepaskan file Video MP4 atau MP3 di sini</div>
              </div>
            </div>
          )}

          {!activeTrack ? (
            /* Super Simple First-Run Empty State */
            <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center py-12">
              <div className="w-full rounded-2xl border border-dashed border-white/[0.16] bg-[#12151E] p-10 space-y-5">
                <div className="w-14 h-14 rounded-2xl bg-violet-600/20 border border-violet-400/35 flex items-center justify-center mx-auto">
                  <Upload className="w-7 h-7 text-violet-300" />
                </div>
                <div className="space-y-2">
                  <h1 className="text-xl font-bold text-white">
                    Pemutar Karaoke 3 Tombol &amp; Converter MP3 HD
                  </h1>
                  <p className="text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
                    Masukkan <span className="text-slate-200 font-medium">video karaoke MP4</span>, tandai cukup 3 posisi (<span className="text-emerald-300 font-semibold">AWAL</span>, <span className="text-violet-300 font-semibold">REFF</span>, <span className="text-rose-300 font-semibold">AKHIR</span>), lalu simpan sebagai <span className="text-slate-200 font-medium">MP3 HD (320 kbps)</span> dengan penanda tertanam.
                  </p>
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={triggerFilePicker}
                    className="h-12 px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    Pilih Video MP4 atau MP3
                  </button>
                  <button
                    type="button"
                    disabled={videoDemoBusy}
                    onClick={() => void handleCreateVideoDemo()}
                    className="h-12 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {videoDemoBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Film className="w-4 h-4" />
                    )}
                    {videoDemoBusy ? `Membuat Video ${videoDemoPct}%…` : 'Uji Video Karaoke Demo'}
                  </button>
                </div>

                <p className="text-xs text-slate-500">
                  Mendukung drag-and-drop file MP4, WebM, MOV, MP3, WAV, M4A. Cari pengiring karaoke rohani bebas di{' '}
                  <a
                    href="https://www.youtube.com/results?search_query=karaoke+lagu+rohani+indonesia+minus+one"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-violet-300 hover:text-violet-200 underline underline-offset-2"
                  >
                    YouTube Karaoke Rohani
                  </a>
                  .
                </p>
              </div>
            </div>
          ) : (
            <div className="max-w-[1040px] mx-auto space-y-4 pb-6">
              {/* Inline Notice Banner */}
              {notice && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 ${
                    notice.kind === 'ok'
                      ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
                      : 'bg-rose-500/12 border-rose-400/35 text-rose-200'
                  }`}
                >
                  <span>{notice.text}</span>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* 1. Video / MP3 HD Stage + Automatic Marker-Synced Lyrics */}
              <div
                ref={stageRef}
                className="relative rounded-2xl overflow-hidden bg-[#07080C] border border-white/[0.1]"
              >
                {/* Compact Stage Controls (top-right) */}
                <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                  {activeTrack.sourceType === 'video' && trackHasLyrics && (
                    <button
                      type="button"
                      onClick={() => setShowVideoLyrics((v) => !v)}
                      title="Tampilkan / sembunyikan lirik tertanam di atas video"
                      className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        showVideoLyrics
                          ? 'bg-violet-600/90 border-violet-300/60 text-white'
                          : 'bg-black/65 border-white/[0.2] text-slate-200 hover:bg-black/85'
                      }`}
                    >
                      <Subtitles className="w-3.5 h-3.5" />
                      Lirik
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    title="Layar Penuh"
                    className="h-8 px-2.5 rounded-lg bg-black/65 hover:bg-black/85 border border-white/[0.2] text-[11px] font-semibold text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Layar Penuh</span>
                  </button>
                </div>

                {activeTrack.sourceType === 'video' && videoUrl ? (
                  <div className="relative aspect-video max-h-[48dvh] w-full bg-black mx-auto">
                    <video
                      ref={videoRef}
                      src={videoUrl}
                      muted
                      playsInline
                      className="w-full h-full object-contain bg-black"
                    />
                    {snap.decoding && (
                      <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-sm text-slate-200">
                        Menyiapkan audio crossfade halus…
                      </div>
                    )}
                    {snap.isCrossfading && (
                      <div className="absolute top-3 left-3 px-3 py-1 rounded-md bg-violet-600/90 text-xs font-semibold text-white">
                        Pindah halus ke {snap.crossfadeTarget ? MARKER_META[snap.crossfadeTarget].label : 'posisi baru'}…
                      </div>
                    )}
                    {snap.isFadingOut && (
                      <div className="absolute top-3 left-3 px-3 py-1 rounded-md bg-rose-600/90 text-xs font-semibold text-white">
                        Fade Out…
                      </div>
                    )}
                    {/* Optional Automatic Marker-Synced Lyrics Overlay on Video */}
                    {showVideoLyrics && displayedMarker && activeLyricText && (
                      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
                        <div className="max-w-3xl rounded-xl bg-black/75 border border-white/[0.15] px-5 py-3 text-center shadow-xl">
                          <div
                            className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${MARKER_META[displayedMarker].textColor}`}
                          >
                            {MARKER_META[displayedMarker].label}
                          </div>
                          <p className="text-base sm:text-xl font-bold text-white leading-snug whitespace-pre-line">
                            {activeLyricText}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Spacious Live Lyrics Stage for Exported MP3 HD with Embedded Markers & Lyrics */
                  <div className="relative min-h-[260px] sm:min-h-[300px] px-6 py-8 bg-gradient-to-b from-[#151826] to-[#0B0D12] flex flex-col items-center justify-between text-center gap-4">
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-400">
                        {activeTrack.hasEmbeddedMarkers
                          ? 'MP3 HD · Penanda & Lirik Tertanam Aktif'
                          : 'Audio Karaoke'}
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight max-w-xl truncate">
                        {activeTrack.title}
                      </h1>
                    </div>

                    {/* Automatic Active Marker Lyrics */}
                    <div className="my-auto py-2 max-w-2xl">
                      {activeLyricText ? (
                        <p className="text-2xl sm:text-3xl font-bold text-white leading-snug whitespace-pre-line transition-opacity duration-200">
                          {activeLyricText}
                        </p>
                      ) : (
                        <div className="font-mono text-4xl sm:text-5xl font-bold tabular-nums tracking-tight text-white">
                          {formatTime(snap.currentTime)}
                          <span className="text-slate-500 text-2xl sm:text-3xl font-medium">
                            {' '}
                            / {formatTime(snap.duration || activeTrack.duration)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-center gap-2">
                      <div className="text-xs font-semibold flex items-center gap-2.5">
                        <span className="font-mono tabular-nums text-slate-300">
                          {formatTime(snap.currentTime)} / {formatTime(snap.duration || activeTrack.duration)}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        {snap.isFadingOut ? (
                          <span className="text-rose-300">Fade Out halus…</span>
                        ) : snap.isCrossfading ? (
                          <span className="text-violet-300">
                            Pindah halus ke {snap.crossfadeTarget ? MARKER_META[snap.crossfadeTarget].label : 'posisi baru'}…
                          </span>
                        ) : displayedMarker ? (
                          <span className={MARKER_META[displayedMarker].textColor}>
                            {MARKER_META[displayedMarker].label}
                          </span>
                        ) : (
                          <span className="text-slate-400">Intro / Jeda Musik</span>
                        )}
                      </div>
                      {/* Subtle Live Signal Bar */}
                      <div className="w-48 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-violet-400 transition-[width] duration-75"
                          style={{ width: `${snap.playing ? Math.round(snap.level * 100) : 0}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. THE 3 GIANT LIVE BUTTONS (AWAL · REFF · AKHIR) */}
              <div className="grid grid-cols-3 gap-3.5">
                {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
                  const meta = MARKER_META[key];
                  const isActive = snap.playing && snap.activeMarker === key && !snap.isCrossfading;
                  const isTarget = snap.isCrossfading && snap.crossfadeTarget === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={!snap.loaded}
                      onClick={() => karaokeEngine.jumpToMarker(key)}
                      className={`h-24 sm:h-28 rounded-2xl border-2 px-4 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-40 select-none ${
                        isActive || isTarget ? meta.btnActive : meta.btnIdle
                      }`}
                    >
                      <span className="text-xl sm:text-2xl font-extrabold tracking-wide">
                        {meta.label}
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums opacity-90">
                        {formatTime(activeTrack.markers[key])} · [{meta.shortcut}]
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* 3. Simple Transport + Waveform Timeline */}
              <div className="rounded-xl bg-[#12151E] border border-white/[0.08] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!snap.loaded}
                      onClick={() => (snap.playing ? karaokeEngine.pause() : karaokeEngine.play())}
                      className={`h-11 px-5 rounded-lg inline-flex items-center gap-2 text-sm font-bold cursor-pointer transition-colors disabled:opacity-40 ${
                        snap.playing
                          ? 'bg-amber-400 hover:bg-amber-300 text-[#0B0D12]'
                          : 'bg-violet-600 hover:bg-violet-500 text-white'
                      }`}
                    >
                      {snap.playing ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current" />
                      )}
                      {snap.playing ? 'PAUSE' : 'PLAY'}
                    </button>

                    <button
                      type="button"
                      disabled={!snap.loaded}
                      onClick={() => karaokeEngine.stop()}
                      className="h-11 w-11 rounded-lg bg-[#171B26] hover:bg-white/[0.1] border border-white/[0.1] inline-flex items-center justify-center text-slate-200 cursor-pointer disabled:opacity-40"
                      title="Stop"
                    >
                      <Square className="w-4 h-4 fill-current" />
                    </button>

                    <button
                      type="button"
                      disabled={!snap.playing || snap.isFadingOut}
                      onClick={() => karaokeEngine.fadeOutAndStop()}
                      className="h-11 px-4 rounded-lg bg-[#171B26] hover:bg-rose-500/20 border border-white/[0.1] hover:border-rose-400/50 text-xs font-semibold text-slate-200 hover:text-rose-200 cursor-pointer disabled:opacity-35"
                    >
                      {snap.isFadingOut ? 'Fading Out…' : 'FADE OUT'}
                    </button>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="font-mono text-sm tabular-nums text-slate-200">
                      {formatTime(snap.currentTime)}{' '}
                      <span className="text-slate-500">/ {formatTime(snap.duration || activeTrack.duration)}</span>
                    </span>
                    <div className="hidden sm:flex items-center gap-2 w-28">
                      <Volume2 className="w-4 h-4 text-slate-400 shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={snap.volume}
                        onChange={(e) => karaokeEngine.setVolume(Number(e.target.value))}
                        className="console-slider w-full cursor-pointer"
                        aria-label="Volume"
                      />
                    </div>
                  </div>
                </div>

                <WaveformTimeline
                  peaks={snap.peaks}
                  duration={snap.duration || activeTrack.duration}
                  currentTime={snap.currentTime}
                  markers={activeTrack.markers}
                  activeMarker={snap.activeMarker}
                  onSeek={(sec) => karaokeEngine.seek(sec)}
                  onChangeMarker={handleMarkerChange}
                />
              </div>

              {/* 4. Marker Time Range Setup (Mulai & Akhir per Bagian) + Crossfade Smoothness */}
              <div className="rounded-xl bg-[#12151E] border border-white/[0.08] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Batas Menit:Detik Tiap Bagian Lirik (Mulai – Akhir)
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Sesuaikan batas mulai &amp; akhir untuk AWAL, REFF, dan AKHIR agar lirik berganti tepat sesuai lagu, atau pakai AI Google di bawah.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={useSearchGrounding}
                        onChange={(e) => setUseSearchGrounding(e.target.checked)}
                        className="accent-violet-500 w-3.5 h-3.5 cursor-pointer"
                      />
                      Validasi Google Search
                    </label>
                    <button
                      type="button"
                      disabled={!snap.loaded || aiBusy}
                      onClick={() => void handleAiAlign()}
                      className="h-9 px-3.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {aiBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      {aiBusy ? aiStatus || 'Menganalisis…' : 'Sesuaikan dengan AI Google'}
                    </button>
                    <button
                      type="button"
                      disabled={videoDemoBusy || aiBusy}
                      onClick={() => void handleCreateVideoDemo()}
                      title="Buat video karaoke demo singkat dengan lirik di layar untuk menguji Smart Frame Scan"
                      className="h-9 px-3 rounded-lg bg-[#171B26] hover:bg-white/[0.1] border border-white/[0.12] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
                    >
                      {videoDemoBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Film className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      {videoDemoBusy ? `Video ${videoDemoPct}%` : 'Video Demo'}
                    </button>
                  </div>
                </div>

                {aiSources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 border-t border-white/[0.06] pt-2">
                    <span className="font-semibold text-slate-300">Referensi Google Search:</span>
                    {aiSources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200 underline underline-offset-2 truncate max-w-[220px]"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title || src.url}</span>
                      </a>
                    ))}
                  </div>
                )}

                {/* 3 Range Cards: AWAL (Mulai-Akhir), REFF (Mulai-Akhir), AKHIR (Mulai-Akhir) */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
                    const meta = MARKER_META[key];
                    const range = MARKER_RANGE_KEYS[key];
                    const startVal = activeTrack.markers[range.start];
                    const endVal = activeTrack.markers[range.end];
                    const lenSec = Math.max(0, endVal - startVal);
                    return (
                      <div
                        key={key}
                        className={`rounded-xl bg-[#0B0D12] border ${meta.borderSoft} p-3 space-y-2.5`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta.hex }}
                            />
                            <span className="text-white">{meta.label}</span>
                            <span className="font-mono text-[10px] text-slate-400 font-normal">
                              ({formatTime(lenSec)})
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={!snap.loaded}
                            onClick={() => karaokeEngine.jumpToMarker(key)}
                            className="h-6 px-2 rounded bg-[#171B26] hover:bg-white/[0.1] border border-white/[0.1] text-[10px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            title={`Putar dari mulai ${meta.label}`}
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            Uji
                          </button>
                        </div>

                        {([
                          { bound: range.start, label: 'Mulai', title: 'Ambil waktu lagu saat ini sebagai mulai' },
                          {
                            bound: range.end,
                            label: key === 'akhir' ? 'Akhir (Batas MP3)' : 'Akhir',
                            title: 'Ambil waktu lagu saat ini sebagai akhir',
                          },
                        ] as const).map((item) => (
                          <div key={item.bound} className="space-y-1">
                            <div className="text-[10px] font-medium text-slate-400">
                              {item.label}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={timeDrafts[item.bound]}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setTimeDrafts((prev) => ({ ...prev, [item.bound]: raw }));
                                  const parsed = parseTime(raw);
                                  if (parsed !== null) handleMarkerChange(item.bound, parsed);
                                }}
                                placeholder="00:00"
                                className="flex-1 min-w-0 h-8 rounded bg-[#12151E] border border-white/[0.12] px-2 font-mono text-xs tabular-nums text-white focus:outline-none focus:border-violet-400"
                              />
                              <button
                                type="button"
                                disabled={!snap.loaded}
                                onClick={() => handleMarkerChange(item.bound, snap.currentTime)}
                                title={item.title}
                                className="h-8 px-2.5 rounded bg-[#171B26] hover:bg-violet-600 border border-white/[0.1] text-[11px] font-semibold text-slate-200 hover:text-white cursor-pointer disabled:opacity-40"
                              >
                                Set
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>

                {/* Crossfade & Fade-out Smoothness Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg bg-[#0B0D12] border border-white/[0.08] p-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-medium">Kehalusan Pindah (Crossfade)</span>
                      <span className="font-mono tabular-nums text-violet-300">
                        {activeTrack.crossfadeSec.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={3.5}
                      step={0.1}
                      value={activeTrack.crossfadeSec}
                      onChange={(e) =>
                        updateTrackFields(activeTrack.id, { crossfadeSec: Number(e.target.value) })
                      }
                      className="console-slider w-full cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-medium">Durasi Fade Out Akhir</span>
                      <span className="font-mono tabular-nums text-rose-300">
                        {activeTrack.fadeOutSec.toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={8.0}
                      step={0.5}
                      value={activeTrack.fadeOutSec}
                      onChange={(e) =>
                        updateTrackFields(activeTrack.id, { fadeOutSec: Number(e.target.value) })
                      }
                      className="console-slider w-full cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* 5. 3-Section Embedded Lyrics Editor (AWAL · REFF · AKHIR) */}
              <div className="rounded-xl bg-[#12151E] border border-white/[0.08] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Lirik Tertanam (Otomatis Berubah Mengikuti Penanda Menit:Detik)
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Ketik lirik manual atau klik <span className="text-violet-300 font-medium">Sesuaikan dengan AI Google</span> agar AI membaca video/audio dan menyelaraskan lirik beserta menit:detiknya sebelum diubah ke MP3 HD.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
                    const meta = MARKER_META[key];
                    const range = MARKER_RANGE_KEYS[key];
                    return (
                      <label key={key} className="block space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs font-bold">
                          <span className="flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: meta.hex }}
                            />
                            <span className="text-slate-200">Lirik {meta.label}</span>
                          </span>
                          <span className={`font-mono text-[10px] font-semibold tabular-nums ${meta.textColor}`}>
                            {formatTime(activeTrack.markers[range.start])}–{formatTime(activeTrack.markers[range.end])}
                          </span>
                        </div>
                        <textarea
                          rows={4}
                          value={activeTrack.lyrics?.[key] ?? ''}
                          onChange={(e) => handleLyricChange(key, e.target.value)}
                          placeholder={`Tulis lirik bagian ${meta.label} di sini…`}
                          className="w-full rounded-lg bg-[#0B0D12] border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-400 resize-y leading-relaxed"
                        />
                      </label>
                    );
                  })}
                </div>

                {/* Compact Per-Line Time-Synced LRC Lyrics Editor */}
                <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-200">
                      Lirik Per Baris Tersinkronisasi (Format LRC)
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {activeTrack.syncedLines?.length ?? 0} baris aktif
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    value={lrcDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setLrcDraft(raw);
                      const parsed = parseLrcToSyncedLines(raw);
                      updateTrackFields(activeTrack.id, {
                        syncedLines: parsed.length > 0 ? parsed : undefined,
                      });
                    }}
                    placeholder={'[00:02.00]Baris pertama lirik…\n[00:12.00]Baris masuk reff…'}
                    className="w-full rounded-lg bg-[#0B0D12] border border-white/[0.12] px-3 py-2 font-mono text-[11px] text-emerald-100 placeholder:text-slate-600 focus:outline-none focus:border-violet-400 resize-y leading-relaxed"
                  />
                  <p className="text-[11px] text-slate-500">
                    Otomatis terisi dari Smart Frame Scan AI Google, ikut tertanam ke MP3 HD, dan disorot baris demi baris di layar Home.
                  </p>
                </div>
              </div>

              {/* 6. Convert & Save as New Trimmed MP3 HD (320 kbps) with Embedded Markers & Lyrics */}
              <div className="rounded-xl bg-[#12151E] border border-white/[0.08] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Simpan &amp; Convert ke MP3 HD (320 kbps) dengan Penanda &amp; Lirik Tertanam
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Lagu otomatis dipotong sampai <span className="font-mono text-slate-200">{formatTime(activeTrack.markers.endSec)}</span> dengan fade out halus. Saat file MP3 ini dibuka kembali nanti, tombol <span className="text-slate-200">AWAL / REFF / AKHIR</span> dan liriknya langsung aktif.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={trimFromAwal}
                      onChange={(e) => setTrimFromAwal(e.target.checked)}
                      className="accent-violet-500 w-4 h-4 cursor-pointer"
                    />
                    Mulai potong dari AWAL ({formatTime(activeTrack.markers.awal)})
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={exportTitle}
                    onChange={(e) => setExportTitle(e.target.value)}
                    placeholder="Nama lagu baru…"
                    className="flex-1 min-w-0 h-10 rounded-lg bg-[#0B0D12] border border-white/[0.12] px-3 text-sm text-white focus:outline-none focus:border-violet-400"
                  />

                  <button
                    type="button"
                    disabled={!snap.loaded || converting}
                    onClick={() => void handleConvertAndSave('library')}
                    className="h-10 px-4 rounded-lg bg-[#171B26] hover:bg-white/[0.09] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Simpan ke Daftar
                  </button>

                  <button
                    type="button"
                    disabled={!snap.loaded || converting}
                    onClick={() => void handleConvertAndSave('download')}
                    className="h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {converting ? `Convert ${convertPct}%…` : 'Download MP3 HD'}
                  </button>
                </div>

                {converting && (
                  <div className="space-y-1">
                    <div className="w-full h-2 rounded-full bg-[#0B0D12] overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-[width] duration-150"
                        style={{ width: `${convertPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 flex justify-between">
                      <span>Mengonversi audio ke MP3 HD 320 kbps + menyematkan penanda…</span>
                      <span>{convertPct}%</span>
                    </div>
                  </div>
                )}

                <div className="text-[11px] text-slate-500">
                  Sumber saat ini: {activeTrack.fileName} ({formatFileSize(activeTrack.fileSize) || 'file lokal'})
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
      )}
    </div>
  );
}

export default App;
