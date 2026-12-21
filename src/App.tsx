import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ListMusic,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  AiSuggestionSnapshot,
  KaraokeVideoItem,
  PlayerStatus,
  PlaylistRecord,
  PrimarySectionKey,
  buildDefaultMarkers,
  clamp,
  formatTime,
  probeVideoDuration,
  roundTenth,
  stripFileExtension,
  uid,
} from './types/studio';
import {
  buildBackupJsonBlob,
  dbDeletePlaylist,
  dbDeleteVideo,
  dbGetVideoBlob,
  dbListPlaylists,
  dbListVideos,
  dbSavePlaylist,
  dbSaveVideo,
  dbSaveVideoBlob,
  parseBackupJsonFile,
} from './engines/studioDb';
import { generateDemoKaraokeVideo } from './engines/demoSampleGenerator';
import { VideoStage, VideoStageHandle } from './components/VideoStage';
import { PlaylistColumn } from './components/PlaylistColumn';
import { GUIDED_MARK_STEPS, ModernMarkerBar } from './components/ModernMarkerBar';
import { AddVideoModal } from './components/AddVideoModal';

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

function makeDefaultPlaylist(): PlaylistRecord {
  const now = Date.now();
  return {
    id: 'pl-default',
    name: 'Playlist Utama',
    videoIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function App() {
  const [videos, setVideos] = useState<KaraokeVideoItem[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string>('pl-default');
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.92);
  const [loopReff, setLoopReff] = useState(false);
  const [skipRepeats, setSkipRepeats] = useState(true);
  const [guidedStepIndex, setGuidedStepIndex] = useState<number | null>(null);
  const [showTransitionTune, setShowTransitionTune] = useState(false);
  const [status, setStatus] = useState<PlayerStatus>({
    ready: false,
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 0.92,
    isTransitioning: false,
    transitionLabel: null,
    isFadingOut: false,
    error: null,
  });

  const [mobilePane, setMobilePane] = useState<'playlist' | 'player'>('player');
  const [addModal, setAddModal] = useState<'youtube' | 'local' | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const stageRef = useRef<VideoStageHandle | null>(null);
  const localUrlRef = useRef<string | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4200);
  }, []);

  const setLocalObjectUrl = useCallback((blob: Blob | null) => {
    if (localUrlRef.current) {
      URL.revokeObjectURL(localUrlRef.current);
      localUrlRef.current = null;
    }
    if (!blob) {
      setLocalUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    localUrlRef.current = url;
    setLocalUrl(url);
  }, []);

  useEffect(() => {
    return () => {
      if (localUrlRef.current) URL.revokeObjectURL(localUrlRef.current);
    };
  }, []);

  const activeVideo = useMemo(
    () => videos.find((v) => v.id === activeVideoId) ?? null,
    [videos, activeVideoId]
  );

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? playlists[0] ?? null,
    [playlists, activePlaylistId]
  );

  const playlistVideos = useMemo(() => {
    if (!activePlaylist) return [];
    const map = new Map(videos.map((v) => [v.id, v]));
    return activePlaylist.videoIds
      .map((id) => map.get(id))
      .filter((v): v is KaraokeVideoItem => Boolean(v));
  }, [activePlaylist, videos]);

  // Load saved local database (IndexedDB) on boot
  useEffect(() => {
    void (async () => {
      const [loadedVideos, loadedPlaylists] = await Promise.all([
        dbListVideos(),
        dbListPlaylists(),
      ]);

      let pls = loadedPlaylists;
      if (pls.length === 0) {
        const def = makeDefaultPlaylist();
        pls = [def];
        await dbSavePlaylist(def).catch(() => {});
      }

      setVideos(loadedVideos);
      setPlaylists(pls);
      setActivePlaylistId(pls[0].id);

      const firstId = pls[0].videoIds[0] ?? loadedVideos[0]?.id ?? null;
      if (firstId) {
        const firstVideo = loadedVideos.find((v) => v.id === firstId) ?? null;
        setActiveVideoId(firstId);
        if (firstVideo?.source === 'local') {
          setLocalObjectUrl(await dbGetVideoBlob(firstVideo.id));
        }
      }
    })();
  }, [setLocalObjectUrl]);

  const persistVideo = useCallback(async (updated: KaraokeVideoItem) => {
    const stamped = { ...updated, updatedAt: Date.now() };
    setVideos((prev) =>
      [stamped, ...prev.filter((v) => v.id !== stamped.id)].sort((a, b) => b.updatedAt - a.updatedAt)
    );
    await dbSaveVideo(stamped).catch(() => {});
  }, []);

  const updateActiveVideo = useCallback(
    (updater: (v: KaraokeVideoItem) => KaraokeVideoItem) => {
      setVideos((prev) => {
        const target = prev.find((v) => v.id === activeVideoId);
        if (!target) return prev;
        const next = { ...updater(target), updatedAt: Date.now() };
        void dbSaveVideo(next).catch(() => {});
        return [next, ...prev.filter((v) => v.id !== next.id)].sort((a, b) => b.updatedAt - a.updatedAt);
      });
    },
    [activeVideoId]
  );

  const persistPlaylist = useCallback(async (pl: PlaylistRecord) => {
    const stamped = { ...pl, updatedAt: Date.now() };
    setPlaylists((prev) => {
      const idx = prev.findIndex((p) => p.id === stamped.id);
      if (idx === -1) return [...prev, stamped];
      const copy = [...prev];
      copy[idx] = stamped;
      return copy;
    });
    await dbSavePlaylist(stamped).catch(() => {});
  }, []);

  const handleSelectVideo = useCallback(
    async (videoId: string) => {
      const target = videos.find((v) => v.id === videoId);
      if (!target) return;
      setLoopReff(false);
      setGuidedStepIndex(null);
      setActiveVideoId(target.id);
      setMobilePane('player');

      if (target.source === 'local') {
        const blob = await dbGetVideoBlob(target.id);
        setLocalObjectUrl(blob);
        if (!blob) {
          showNotice('err', `Penanda "${target.title}" dimuat. Klik "Tautkan File" untuk memuat file video.`);
        }
      } else {
        setLocalObjectUrl(null);
      }

      void persistVideo({
        ...target,
        playCount: (target.playCount || 0) + 1,
        lastPlayedAt: Date.now(),
      });
    },
    [videos, setLocalObjectUrl, showNotice, persistVideo]
  );

  const handleAddYouTube = async (payload: {
    title: string;
    artist: string;
    youtubeUrl: string;
    youtubeId: string;
    thumbnailUrl?: string;
    addToPlaylist: boolean;
  }) => {
    const now = Date.now();
    const item: KaraokeVideoItem = {
      id: uid('yt'),
      title: payload.title,
      artist: payload.artist || undefined,
      source: 'youtube',
      youtubeUrl: payload.youtubeUrl,
      youtubeId: payload.youtubeId,
      thumbnailUrl: payload.thumbnailUrl,
      durationSec: 240,
      markers: buildDefaultMarkers(240),
      extraMarkers: [],
      crossfadeSec: 1.2,
      fadeOutSec: 3.5,
      tags: [],
      isMarked: false,
      playCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await persistVideo(item);
    if (payload.addToPlaylist && activePlaylist && !activePlaylist.videoIds.includes(item.id)) {
      await persistPlaylist({
        ...activePlaylist,
        videoIds: [...activePlaylist.videoIds, item.id],
      });
    }
    setActiveVideoId(item.id);
    setLocalObjectUrl(null);
    setLoopReff(false);
    setGuidedStepIndex(null);
    setMobilePane('player');
    showNotice('ok', `"${item.title}" ditambahkan. Klik Tandai AI atau geser batas timeline.`);
  };

  const handleAddLocalFile = async (file: File, customTitle: string, addToPlaylist: boolean) => {
    const now = Date.now();
    const id = uid('loc');
    const probedDur = await probeVideoDuration(file);
    const realDur = probedDur > 1 ? probedDur : 180;

    const item: KaraokeVideoItem = {
      id,
      title: customTitle || stripFileExtension(file.name),
      source: 'local',
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || 'video/mp4',
      durationSec: realDur,
      markers: buildDefaultMarkers(realDur),
      extraMarkers: [],
      crossfadeSec: 1.2,
      fadeOutSec: 3.5,
      tags: [],
      isMarked: false,
      playCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await dbSaveVideoBlob(id, file);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'File terlalu besar untuk cache lokal.');
    }

    await persistVideo(item);
    if (addToPlaylist && activePlaylist && !activePlaylist.videoIds.includes(id)) {
      await persistPlaylist({
        ...activePlaylist,
        videoIds: [...activePlaylist.videoIds, id],
      });
    }
    setActiveVideoId(id);
    setLocalObjectUrl(file);
    setLoopReff(false);
    setGuidedStepIndex(null);
    setMobilePane('player');
    showNotice(
      'ok',
      probedDur > 1
        ? `Video "${item.title}" (${formatTime(realDur)}) siap diputar penuh dengan transisi halus.`
        : `Video "${item.title}" siap diputar dengan transisi halus.`
    );
  };

  const handleRelinkLocalFile = async (file: File) => {
    if (!activeVideo) return;
    const probedDur = await probeVideoDuration(file);
    await dbSaveVideoBlob(activeVideo.id, file).catch(() => {});
    setLocalObjectUrl(file);
    updateActiveVideo((v) => ({
      ...v,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || v.mimeType,
      durationSec: probedDur > 1 ? probedDur : v.durationSec,
    }));
    showNotice(
      'ok',
      probedDur > 1
        ? `File "${file.name}" (${formatTime(probedDur)}) berhasil ditautkan kembali.`
        : `File "${file.name}" berhasil ditautkan kembali.`
    );
  };

  const handleCreateDemoVideo = async () => {
    setDemoLoading(true);
    try {
      const demoFile = await generateDemoKaraokeVideo();
      const now = Date.now();
      const id = uid('demo');
      const item: KaraokeVideoItem = {
        id,
        title: 'Kasih-Mu Besar (Demo)',
        artist: 'Gendev Demo',
        source: 'local',
        fileName: demoFile.name,
        fileSize: demoFile.size,
        mimeType: demoFile.type,
        durationSec: 12,
        markers: {
          awal: { startSec: 2, endSec: 5, note: 'Bait pembuka' },
          reff: { startSec: 5, endSec: 9, note: 'Puncak reff' },
          akhir: { startSec: 9, endSec: 12, note: 'Penutup' },
        },
        extraMarkers: [],
        crossfadeSec: 0.9,
        fadeOutSec: 2.5,
        keySignature: 'G Major',
        bpm: '74 BPM',
        tags: ['Demo'],
        isMarked: true,
        playCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      await dbSaveVideoBlob(id, demoFile).catch(() => {});
      await persistVideo(item);
      if (activePlaylist) {
        await persistPlaylist({
          ...activePlaylist,
          videoIds: [...activePlaylist.videoIds, id],
        });
      }
      setActiveVideoId(id);
      setGuidedStepIndex(null);
      setLocalObjectUrl(demoFile);
      setMobilePane('player');
      showNotice('ok', 'Video demo siap! Coba klik AWAL, REFF, Ulang Reff, dan AKHIR.');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Gagal membuat video demo.');
    } finally {
      setDemoLoading(false);
    }
  };

  // Playlist actions
  const handleCreatePlaylist = async (name: string) => {
    const now = Date.now();
    const pl: PlaylistRecord = {
      id: uid('pl'),
      name,
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    };
    await persistPlaylist(pl);
    setActivePlaylistId(pl.id);
    showNotice('ok', `Playlist "${name}" dibuat.`);
  };

  const handleDeletePlaylist = async (id: string) => {
    if (playlists.length <= 1) return;
    await dbDeletePlaylist(id).catch(() => {});
    const rest = playlists.filter((p) => p.id !== id);
    setPlaylists(rest);
    if (activePlaylistId === id) setActivePlaylistId(rest[0].id);
  };

  const handleAddToPlaylist = async (videoId: string) => {
    if (!activePlaylist || activePlaylist.videoIds.includes(videoId)) return;
    await persistPlaylist({
      ...activePlaylist,
      videoIds: [...activePlaylist.videoIds, videoId],
    });
    showNotice('ok', `Ditambahkan ke playlist "${activePlaylist.name}".`);
  };

  const handleRemoveFromPlaylist = async (videoId: string) => {
    if (!activePlaylist) return;
    await persistPlaylist({
      ...activePlaylist,
      videoIds: activePlaylist.videoIds.filter((id) => id !== videoId),
    });
  };

  const handleMoveInPlaylist = async (index: number, direction: -1 | 1) => {
    if (!activePlaylist) return;
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= activePlaylist.videoIds.length) return;
    const ids = [...activePlaylist.videoIds];
    const [moved] = ids.splice(index, 1);
    ids.splice(nextIdx, 0, moved);
    await persistPlaylist({ ...activePlaylist, videoIds: ids });
  };

  const handleDeleteVideoFromDb = async (videoId: string) => {
    await dbDeleteVideo(videoId).catch(() => {});
    const restVideos = videos.filter((v) => v.id !== videoId);
    setVideos(restVideos);
    for (const pl of playlists) {
      if (pl.videoIds.includes(videoId)) {
        await persistPlaylist({
          ...pl,
          videoIds: pl.videoIds.filter((id) => id !== videoId),
        });
      }
    }
    if (activeVideoId === videoId) {
      const nextVid = restVideos[0] ?? null;
      setActiveVideoId(nextVid?.id ?? null);
      if (nextVid?.source === 'local') {
        setLocalObjectUrl(await dbGetVideoBlob(nextVid.id));
      } else {
        setLocalObjectUrl(null);
      }
    }
    showNotice('ok', 'Video dihapus dari database lokal.');
  };

  // Independent 3-range marker operations (allows dark gaps to skip Intro & repeated lyrics)
  const handleSetSectionEdge = useCallback(
    (section: PrimarySectionKey, edge: 'start' | 'end', timeSec: number) => {
      updateActiveVideo((v) => {
        const dur = Math.max(3, status.duration || v.durationSec || 240);
        const t = roundTenth(clamp(timeSec, 0, dur));
        const curr = { ...v.markers[section] };

        if (edge === 'start') {
          curr.startSec = Math.min(t, Math.max(0, dur - 0.5));
          if (curr.endSec < curr.startSec + 0.5) {
            curr.endSec = Math.min(dur, roundTenth(curr.startSec + 0.5));
          }
        } else {
          curr.endSec = Math.max(t, Math.min(dur, roundTenth(curr.startSec + 0.5)));
        }

        return {
          ...v,
          markers: { ...v.markers, [section]: curr },
          isMarked: true,
        };
      });
    },
    [status.duration, updateActiveVideo]
  );

  const handleStartGuided = useCallback(() => {
    setLoopReff(false);
    setGuidedStepIndex(0);
    showNotice(
      'ok',
      'Mode Tandai Cepat aktif: putar video dan tekan tombol Tandai (atau tombol M) 6 kali mengikuti lirik.'
    );
  }, [showNotice]);

  const handleAdvanceGuided = useCallback(() => {
    if (guidedStepIndex === null) return;
    const step = GUIDED_MARK_STEPS[guidedStepIndex];
    if (!step) {
      setGuidedStepIndex(null);
      return;
    }
    const nowSec = roundTenth(stageRef.current?.getCurrentTime() ?? status.currentTime);
    handleSetSectionEdge(step.section, step.edge, nowSec);

    if (guidedStepIndex >= GUIDED_MARK_STEPS.length - 1) {
      setGuidedStepIndex(null);
      showNotice(
        'ok',
        'Selesai! Rentang AWAL, REFF, dan AKHIR tersimpan tanpa pengulangan. Aktifkan Tanpa Ulang untuk lewati otomatis.'
      );
    } else {
      setGuidedStepIndex(guidedStepIndex + 1);
    }
  }, [guidedStepIndex, status.currentTime, handleSetSectionEdge, showNotice]);

  const handleCancelGuided = useCallback(() => {
    setGuidedStepIndex(null);
  }, []);

  const handleDurationDetected = useCallback(
    (videoId: string, durSec: number) => {
      const rounded = roundTenth(durSec);
      if (!Number.isFinite(rounded) || rounded <= 1) return;
      setVideos((prev) => {
        const target = prev.find((v) => v.id === videoId);
        if (!target || Math.abs((target.durationSec || 0) - rounded) < 0.8) return prev;
        const nextMarkers = target.isMarked
          ? {
              ...target.markers,
              akhir: {
                ...target.markers.akhir,
                startSec: Math.min(target.markers.akhir.startSec, Math.max(0, rounded - 1)),
                endSec: rounded,
              },
            }
          : buildDefaultMarkers(rounded);
        const updated = {
          ...target,
          durationSec: rounded,
          markers: nextMarkers,
          updatedAt: Date.now(),
        };
        void dbSaveVideo(updated).catch(() => {});
        return [updated, ...prev.filter((v) => v.id !== videoId)].sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
      });
    },
    []
  );

  const handleApplyAi = (snap: AiSuggestionSnapshot) => {
    updateActiveVideo((v) => ({
      ...v,
      aiSuggestion: snap,
      keySignature: snap.keySignature || v.keySignature,
      bpm: snap.bpmEstimate || v.bpm,
      crossfadeSec: snap.recommendedCrossfadeSec || v.crossfadeSec,
      fadeOutSec: snap.recommendedFadeOutSec || v.fadeOutSec,
      markers: snap.recommendedMarkers
        ? {
            awal: { ...snap.recommendedMarkers.awal },
            reff: { ...snap.recommendedMarkers.reff },
            akhir: { ...snap.recommendedMarkers.akhir },
          }
        : v.markers,
      isMarked: true,
    }));
    showNotice('ok', 'Google AI berhasil menandai AWAL, REFF, AKHIR & mengatur transisi halus.');
  };

  const jumpSmooth = useCallback((sec: number, label: string, keepLoop = false) => {
    if (!keepLoop) setLoopReff(false);
    stageRef.current?.smoothJump(sec, label);
  }, []);

  const stepPlaylist = useCallback(
    (dir: -1 | 1) => {
      if (playlistVideos.length === 0) return;
      const idx = playlistVideos.findIndex((v) => v.id === activeVideoId);
      const nextIdx = idx === -1 ? 0 : (idx + dir + playlistVideos.length) % playlistVideos.length;
      void handleSelectVideo(playlistVideos[nextIdx].id);
    },
    [playlistVideos, activeVideoId, handleSelectVideo]
  );

  // Backup JSON export/import
  const handleExportBackup = () => {
    const blob = buildBackupJsonBlob(videos, playlists);
    downloadBlob(blob, `gendev-karaoke-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showNotice('ok', 'Database video & playlist berhasil diekspor ke JSON.');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const parsed = await parseBackupJsonFile(file);
      for (const v of parsed.videos) await dbSaveVideo(v);
      for (const p of parsed.playlists) await dbSavePlaylist(p);
      const [allV, allP] = await Promise.all([dbListVideos(), dbListPlaylists()]);
      setVideos(allV);
      setPlaylists(allP.length > 0 ? allP : [makeDefaultPlaylist()]);
      if (!activeVideoId && allV[0]) setActiveVideoId(allV[0].id);
      showNotice('ok', `Backup dipulihkan: ${parsed.videos.length} video & ${parsed.playlists.length} playlist.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'File backup JSON tidak valid.');
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !activeVideo) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (status.playing) stageRef.current?.pause();
        else stageRef.current?.play();
      } else if (e.key === '1') {
        jumpSmooth(activeVideo.markers.awal.startSec, 'AWAL');
      } else if (e.key === '2') {
        jumpSmooth(activeVideo.markers.reff.startSec, 'REFF');
      } else if (e.key === '3') {
        jumpSmooth(activeVideo.markers.akhir.startSec, 'AKHIR');
      } else if (e.key.toLowerCase() === 'r') {
        setLoopReff((p) => {
          const next = !p;
          if (next) stageRef.current?.smoothJump(activeVideo.markers.reff.startSec, 'Ulang REFF');
          return next;
        });
      } else if (e.key.toLowerCase() === 'm') {
        if (guidedStepIndex === null) handleStartGuided();
        else handleAdvanceGuided();
      } else if (e.key.toLowerCase() === 'f') {
        stageRef.current?.fadeOut();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeVideo, status.playing, jumpSmooth, guidedStepIndex, handleStartGuided, handleAdvanceGuided]);

  return (
    <div className="flex min-h-screen flex-col bg-[#090B10] text-[#E6E8EF]">
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,.mp4,.webm,.mov,.mkv,.m4v"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleRelinkLocalFile(f);
          e.target.value = '';
        }}
      />

      {/* Sleek Minimal Header */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#090B10]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white">
              <Waves className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-bold tracking-tight text-white">
                Gendev Video Player
              </h1>
              <div className="text-[11px] text-slate-400">
                Smart Karaoke Player <span aria-hidden="true">·</span> v{__APP_VERSION__}
              </div>
            </div>
          </div>

          {/* Mobile 2-column switcher */}
          <div className="flex items-center rounded-lg bg-[#12151E] p-0.5 lg:hidden">
            <button
              type="button"
              onClick={() => setMobilePane('playlist')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                mobilePane === 'playlist' ? 'bg-violet-600 text-white' : 'text-slate-400'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" />
              Playlist
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('player')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                mobilePane === 'player' ? 'bg-violet-600 text-white' : 'text-slate-400'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              Player
            </button>
          </div>

          <div className="hidden text-[11px] text-slate-500 lg:block">
            Space Play/Pause <span aria-hidden="true">·</span> M Tandai Cepat <span aria-hidden="true">·</span> 1 Awal <span aria-hidden="true">·</span> 2 Reff <span aria-hidden="true">·</span> 3 Akhir <span aria-hidden="true">·</span> R Ulang Reff <span aria-hidden="true">·</span> F Fade Out
          </div>
        </div>
      </header>

      {/* Notice */}
      {notice && (
        <div className="mx-auto w-full max-w-[1440px] px-4 pt-3">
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

      {/* CLEAN 2-COLUMN LAYOUT */}
      <main className="mx-auto grid w-full max-w-[1440px] flex-1 gap-5 px-4 py-4 lg:grid-cols-[320px_1fr]">
        {/* COLUMN 1: PLAYLIST & LOCAL DATABASE */}
        <div className={`${mobilePane === 'playlist' ? 'block' : 'hidden'} lg:block lg:h-[calc(100vh-88px)]`}>
          <PlaylistColumn
            videos={videos}
            playlists={playlists}
            activePlaylistId={activePlaylist?.id ?? 'pl-default'}
            activeVideoId={activeVideoId}
            onSelectPlaylist={setActivePlaylistId}
            onCreatePlaylist={(name) => void handleCreatePlaylist(name)}
            onDeletePlaylist={(id) => void handleDeletePlaylist(id)}
            onSelectVideo={(id) => void handleSelectVideo(id)}
            onAddVideoToPlaylist={(id) => void handleAddToPlaylist(id)}
            onRemoveVideoFromPlaylist={(id) => void handleRemoveFromPlaylist(id)}
            onMoveInPlaylist={(idx, dir) => void handleMoveInPlaylist(idx, dir)}
            onDeleteVideoFromDb={(id) => void handleDeleteVideoFromDb(id)}
            onOpenAddModal={(tab) => setAddModal(tab)}
            onExportBackup={handleExportBackup}
            onImportBackup={(file) => void handleImportBackup(file)}
            onCreateDemoVideo={() => void handleCreateDemoVideo()}
            demoLoading={demoLoading}
          />
        </div>

        {/* COLUMN 2: MODERN VIDEO PLAYER + 3 AI MARKERS + CONTROLS */}
        <section className={`${mobilePane === 'player' ? 'flex' : 'hidden'} min-w-0 flex-col gap-4 lg:flex`}>
          {/* Cinematic Video Stage */}
          <VideoStage
            ref={stageRef}
            video={activeVideo}
            localUrl={localUrl}
            volume={volume}
            loopReff={loopReff}
            skipRepeats={skipRepeats && guidedStepIndex === null}
            loopTarget={null}
            onStatusChange={setStatus}
            onDurationDetected={handleDurationDetected}
            onEnded={() => {
              if (!loopReff && playlistVideos.length > 1) stepPlaylist(1);
            }}
          />

          {/* Active Video Title & Minimal Metadata */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold tracking-tight text-white">
                {activeVideo ? activeVideo.title : 'Pilih atau tambahkan video'}
              </h2>
              {activeVideo && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                  <span>{activeVideo.source === 'youtube' ? 'YouTube' : 'Video Lokal'}</span>
                  {activeVideo.artist && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{activeVideo.artist}</span>
                    </>
                  )}
                  {activeVideo.keySignature && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-violet-300">{activeVideo.keySignature}</span>
                    </>
                  )}
                  {activeVideo.bpm && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{activeVideo.bpm}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            {activeVideo?.source === 'local' && !localUrl && (
              <button
                type="button"
                onClick={() => relinkInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
              >
                <Upload className="h-3.5 w-3.5" />
                Tautkan File
              </button>
            )}
          </div>

          {/* Modern Chapter Scrubber + 3 Smart Marker Controls + Google AI */}
          {activeVideo && (
            <ModernMarkerBar
              video={activeVideo}
              playlistTitles={playlistVideos.map((v) => v.title)}
              currentTime={status.currentTime}
              duration={status.duration || activeVideo.durationSec || 0}
              loopReff={loopReff}
              skipRepeats={skipRepeats}
              guidedStepIndex={guidedStepIndex}
              onStartGuided={handleStartGuided}
              onAdvanceGuided={handleAdvanceGuided}
              onCancelGuided={handleCancelGuided}
              onSeek={(sec) => stageRef.current?.seek(sec)}
              onJumpSmooth={jumpSmooth}
              onToggleLoopReff={() => {
                setLoopReff((prev) => {
                  const next = !prev;
                  if (next) jumpSmooth(activeVideo.markers.reff.startSec, 'Ulang REFF', true);
                  return next;
                });
              }}
              onToggleSkipRepeats={() => setSkipRepeats((prev) => !prev)}
              onSetSectionEdge={handleSetSectionEdge}
              onApplyAi={handleApplyAi}
            />
          )}

          {/* Sleek Single-Row Transport Controls */}
          <div className="rounded-xl border border-white/10 bg-[#12151E] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={playlistVideos.length < 2}
                  onClick={() => stepPlaylist(-1)}
                  title="Video sebelumnya"
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-[#0B0D12] text-slate-200 hover:bg-white/10 disabled:opacity-35"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!activeVideo}
                  onClick={() =>
                    status.playing ? stageRef.current?.pause() : stageRef.current?.play()
                  }
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-5 text-xs font-bold text-[#090B10] transition hover:bg-slate-200 disabled:opacity-40"
                >
                  {status.playing ? (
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
                  disabled={!activeVideo}
                  onClick={() => {
                    setLoopReff(false);
                    stageRef.current?.stop();
                  }}
                  title="Stop & kembali ke awal"
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-[#0B0D12] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
                <button
                  type="button"
                  disabled={playlistVideos.length < 2}
                  onClick={() => stepPlaylist(1)}
                  title="Video berikutnya"
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-[#0B0D12] text-slate-200 hover:bg-white/10 disabled:opacity-35"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!activeVideo}
                  onClick={() => stageRef.current?.fadeOut()}
                  className="h-10 rounded-lg border border-amber-500/35 bg-amber-500/12 px-3.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-40"
                >
                  {status.isFadingOut ? 'Fading…' : 'Fade Out'}
                </button>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <Volume2 className="h-4 w-4 text-slate-400" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    aria-label="Volume"
                    className="console-slider w-24"
                  />
                </div>

                {activeVideo && (
                  <button
                    type="button"
                    onClick={() => setShowTransitionTune((v) => !v)}
                    title="Atur kehalusan transisi"
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
                      showTransitionTune
                        ? 'border-violet-400/60 bg-violet-500/20 text-white'
                        : 'border-white/10 bg-[#0B0D12] text-slate-300 hover:text-white'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Transisi</span>
                  </button>
                )}
              </div>
            </div>

            {activeVideo && showTransitionTune && (
              <div className="mt-3 grid grid-cols-1 gap-4 border-t border-white/10 pt-3 text-xs text-slate-400 sm:grid-cols-2">
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Crossfade Awal / Reff / Akhir</span>
                    <span className="font-mono text-white tabular-nums">
                      {activeVideo.crossfadeSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={3.0}
                    step={0.1}
                    value={activeVideo.crossfadeSec}
                    onChange={(e) =>
                      updateActiveVideo((v) => ({ ...v, crossfadeSec: Number(e.target.value) }))
                    }
                    className="console-slider w-full"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Durasi Fade Out</span>
                    <span className="font-mono text-white tabular-nums">
                      {activeVideo.fadeOutSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.0}
                    max={7.5}
                    step={0.5}
                    value={activeVideo.fadeOutSec}
                    onChange={(e) =>
                      updateActiveVideo((v) => ({ ...v, fadeOutSec: Number(e.target.value) }))
                    }
                    className="console-slider w-full"
                  />
                </label>
              </div>
            )}
          </div>
        </section>
      </main>

      {addModal && (
        <AddVideoModal
          initialTab={addModal}
          onClose={() => setAddModal(null)}
          onAddYouTube={(payload) => void handleAddYouTube(payload)}
          onAddLocalFile={(file, title, addToPl) => void handleAddLocalFile(file, title, addToPl)}
        />
      )}
    </div>
  );
}

export default App;
