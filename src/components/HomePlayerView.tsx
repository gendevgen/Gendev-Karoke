import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Maximize2,
  Music,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import {
  KaraokeEngineSnapshot,
  KaraokeTrack,
  MARKER_META,
  MarkerKey,
  formatTime,
  getActiveLyricLineIndex,
  hasAnyLyrics,
} from '../types/karaoke';
import { WaveformTimeline } from './WaveformTimeline';

interface HomePlayerViewProps {
  tracks: KaraokeTrack[];
  activeTrack: KaraokeTrack | null;
  snap: KaraokeEngineSnapshot;
  notice: { kind: 'ok' | 'err'; text: string } | null;
  onDismissNotice: () => void;
  onAddMp3Click: () => void;
  onSelectTrack: (track: KaraokeTrack) => void;
  onMoveTrack: (trackId: string, dir: -1 | 1) => void;
  onDeleteTrack: (trackId: string) => void;
  onPlayPause: () => void;
  onStop: () => void;
  onFadeOut: () => void;
  onJumpMarker: (key: MarkerKey) => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onCrossfadeChange: (sec: number) => void;
  onFadeOutSecChange: (sec: number) => void;
  onOpenTools: () => void;
  onGenerateDemo: () => void;
  demoBusy: boolean;
}

export function HomePlayerView({
  tracks,
  activeTrack,
  snap,
  notice,
  onDismissNotice,
  onAddMp3Click,
  onSelectTrack,
  onMoveTrack,
  onDeleteTrack,
  onPlayPause,
  onStop,
  onFadeOut,
  onJumpMarker,
  onSeek,
  onVolumeChange,
  onCrossfadeChange,
  onFadeOutSecChange,
  onOpenTools,
  onGenerateDemo,
  demoBusy,
}: HomePlayerViewProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const lyricsStageRef = useRef<HTMLDivElement | null>(null);

  const displayedMarker: MarkerKey | null =
    (snap.isCrossfading && snap.crossfadeTarget) || snap.activeMarker;

  const nextMarkerKey: MarkerKey | null = (() => {
    if (!activeTrack) return null;
    if (displayedMarker === 'awal') return 'reff';
    if (displayedMarker === 'reff') return 'akhir';
    if (displayedMarker === 'akhir') return null;
    const t = snap.currentTime;
    if (t < activeTrack.markers.awal) return 'awal';
    if (t < activeTrack.markers.reff) return 'reff';
    if (t < activeTrack.markers.akhir) return 'akhir';
    return null;
  })();

  const activeLyricText = displayedMarker
    ? activeTrack?.lyrics?.[displayedMarker]?.trim() ?? ''
    : '';
  const syncedLines = activeTrack?.syncedLines ?? [];
  const hasSyncedLines = syncedLines.length > 0;
  const activeLineIdx = hasSyncedLines
    ? getActiveLyricLineIndex(syncedLines, snap.currentTime)
    : -1;
  const nextLyricText =
    nextMarkerKey && activeTrack?.lyrics?.[nextMarkerKey]?.trim()
      ? activeTrack.lyrics[nextMarkerKey].trim()
      : '';

  const toggleFullscreen = () => {
    const el = lyricsStageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else if (el.requestFullscreen) {
      void el.requestFullscreen();
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-[minmax(215px,22%)_minmax(0,1fr)_minmax(265px,31%)] bg-[#0B0D12]">
      {/* KOLOM 1: PLAYLIST MP3 */}
      <aside className="w-full min-w-0 max-h-[240px] lg:max-h-none flex flex-col min-h-0 bg-[#12151E] border-b lg:border-b-0 lg:border-r border-white/[0.08]">
        <div className="px-3.5 py-2.5 xl:py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-white truncate">Playlist</span>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {tracks.length}
            </span>
          </div>

          <button
            type="button"
            onClick={onAddMp3Click}
            className="h-8 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-[11px] font-semibold text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Tambahkan file MP3 yang sudah diseting"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah</span>
            <span className="hidden xl:inline">MP3</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {tracks.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-400 border border-dashed border-white/[0.1] rounded-xl space-y-1.5">
              <p>Playlist masih kosong.</p>
              <p className="text-slate-500 leading-relaxed">
                Klik <span className="text-slate-300 font-medium">Tambah</span> untuk memuat MP3, atau olah video dulu di <span className="text-slate-300 font-medium">Tools</span>.
              </p>
            </div>
          ) : (
            tracks.map((tr, idx) => {
              const active = tr.id === activeTrack?.id;
              const confirming = confirmDeleteId === tr.id;
              const gotLyrics = hasAnyLyrics(tr.lyrics);
              return (
                <div
                  key={tr.id}
                  className={`group rounded-lg border transition-colors ${
                    active
                      ? 'bg-violet-500/15 border-violet-500/45'
                      : 'border-transparent hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-start gap-1.5 px-2 py-2">
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 pt-0.5 w-4 shrink-0">
                      {idx + 1}
                    </span>

                    <button
                      type="button"
                      onClick={() => onSelectTrack(tr)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <Music
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-violet-300' : 'text-emerald-400/80'
                          }`}
                        />
                        <span
                          className={`text-xs font-semibold truncate ${
                            active ? 'text-white' : 'text-slate-200'
                          }`}
                        >
                          {tr.title}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[10px] xl:text-[11px] font-mono tabular-nums text-slate-400">
                        <span>{tr.isExportedMp3 ? 'MP3 HD' : tr.sourceType === 'video' ? 'MP4' : 'MP3'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(tr.duration)}</span>
                        {gotLyrics && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-emerald-300/90">Lirik</span>
                          </>
                        )}
                      </div>
                    </button>

                    {confirming ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteTrack(tr.id);
                          }}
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
                      <div className="flex items-center gap-0.5 opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveTrack(tr.id, -1)}
                          className="p-1 rounded text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          title="Naikkan urutan"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === tracks.length - 1}
                          onClick={() => onMoveTrack(tr.id, 1)}
                          className="p-1 rounded text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          title="Turunkan urutan"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(tr.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-400 cursor-pointer"
                          title="Hapus dari playlist"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* KOLOM 2: KONTROL UTAMA */}
      <section className="min-w-0 lg:min-h-0 lg:overflow-y-auto px-3 sm:px-4 xl:px-6 py-3 sm:py-4 xl:py-5 flex flex-col justify-center gap-3 xl:gap-4">
        {notice && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 shrink-0 ${
              notice.kind === 'ok'
                ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
                : 'bg-rose-500/12 border-rose-400/35 text-rose-200'
            }`}
          >
            <span className="min-w-0">{notice.text}</span>
            <button
              type="button"
              onClick={onDismissNotice}
              className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!activeTrack ? (
          <div className="my-auto max-w-md w-full mx-auto rounded-2xl border border-dashed border-white/[0.15] bg-[#12151E] p-6 sm:p-8 text-center space-y-4">
            <Music className="w-9 h-9 text-violet-300 mx-auto" />
            <div className="space-y-1.5">
              <h1 className="text-base sm:text-lg font-bold text-white">Siap Diputar di Ibadah</h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                Tambahkan file <span className="text-slate-200 font-medium">MP3 HD</span> yang sudah diberi penanda &amp; lirik ke kolom <span className="text-slate-200 font-medium">Playlist</span>, atau buka menu <span className="text-slate-200 font-medium">Tools</span> untuk mengolah video karaoke baru.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={demoBusy}
                onClick={onGenerateDemo}
                className="h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {demoBusy ? 'Menyiapkan Demo…' : 'Coba Lagu Demo'}
              </button>
              <button
                type="button"
                onClick={onAddMp3Click}
                className="h-10 px-4 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Tambah MP3
              </button>
              <button
                type="button"
                onClick={onOpenTools}
                className="h-10 px-4 rounded-lg bg-[#171B26] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                Buka Tools
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full max-w-[860px] mx-auto my-auto flex flex-col gap-3 xl:gap-4">
            {/* Song Title & Live Time Readout */}
            <div className="rounded-2xl bg-[#12151E] border border-white/[0.08] p-3.5 sm:p-4 xl:p-5 space-y-3 xl:space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      {activeTrack.hasEmbeddedMarkers
                        ? 'MP3 HD · Penanda Tertanam'
                        : activeTrack.sourceType === 'video'
                          ? 'Video Karaoke'
                          : 'Audio MP3'}
                    </span>
                    <span aria-hidden="true">·</span>
                    {snap.isFadingOut ? (
                      <span className="text-rose-300">Fade Out…</span>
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
                  <h1 className="mt-0.5 text-[clamp(1.1rem,1.8vw,1.55rem)] font-bold text-white truncate">
                    {activeTrack.title}
                  </h1>
                </div>

                <button
                  type="button"
                  onClick={onOpenTools}
                  className="h-8 px-2.5 rounded-lg bg-[#171B26] hover:bg-white/[0.09] border border-white/[0.1] text-[11px] font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Wrench className="w-3 h-3" />
                  Edit di Tools
                </button>
              </div>

              {/* Big Fluid Timecode + Live Signal Bar */}
              <div className="flex items-center justify-between gap-3">
                <div className="font-mono text-[clamp(1.6rem,2.9vw,2.45rem)] leading-none font-bold tabular-nums text-white tracking-tight">
                  {formatTime(snap.currentTime)}
                  <span className="text-slate-500 text-[clamp(0.95rem,1.5vw,1.35rem)] font-medium">
                    {' '}
                    / {formatTime(snap.duration || activeTrack.duration)}
                  </span>
                </div>

                <div className="w-20 sm:w-32 xl:w-40 h-2 rounded-full bg-[#0B0D12] border border-white/[0.08] overflow-hidden shrink-0">
                  <div
                    className={`h-full transition-[width] duration-75 ${
                      snap.level > 0.85 ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${snap.playing ? Math.round(snap.level * 100) : 0}%` }}
                  />
                </div>
              </div>

              {/* Main Transport Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!snap.loaded}
                    onClick={onPlayPause}
                    className={`h-10 sm:h-11 xl:h-12 px-4 sm:px-5 rounded-xl inline-flex items-center gap-2 text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-40 ${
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
                    onClick={onStop}
                    title="Stop"
                    className="h-10 w-10 sm:h-11 sm:w-11 xl:h-12 xl:w-12 rounded-xl bg-[#171B26] hover:bg-white/[0.1] border border-white/[0.1] inline-flex items-center justify-center text-slate-200 cursor-pointer disabled:opacity-40"
                  >
                    <Square className="w-4 h-4 fill-current" />
                  </button>

                  <button
                    type="button"
                    disabled={!snap.playing || snap.isFadingOut}
                    onClick={onFadeOut}
                    className="h-10 sm:h-11 xl:h-12 px-3 sm:px-4 rounded-xl bg-[#171B26] hover:bg-rose-500/20 border border-white/[0.1] hover:border-rose-400/50 text-[11px] sm:text-xs font-bold text-slate-200 hover:text-rose-200 whitespace-nowrap cursor-pointer disabled:opacity-35"
                  >
                    {snap.isFadingOut ? 'Fading…' : 'FADE OUT'}
                  </button>
                </div>

                {/* Master Volume */}
                <div className="flex items-center gap-2 w-24 sm:w-32">
                  <Volume2 className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={snap.volume}
                    onChange={(e) => onVolumeChange(Number(e.target.value))}
                    className="console-slider w-full cursor-pointer"
                    aria-label="Volume"
                  />
                </div>
              </div>
            </div>

            {/* 3 GIANT FLUID MARKER BUTTONS (AWAL · REFF · AKHIR) */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
                const meta = MARKER_META[key];
                const isActive = snap.playing && snap.activeMarker === key && !snap.isCrossfading;
                const isTarget = snap.isCrossfading && snap.crossfadeTarget === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!snap.loaded}
                    onClick={() => onJumpMarker(key)}
                    className={`h-[clamp(76px,12.5dvh,120px)] rounded-2xl border-2 px-2 sm:px-3 flex flex-col items-center justify-center gap-0.5 sm:gap-1 transition-all cursor-pointer disabled:opacity-40 select-none min-w-0 ${
                      isActive || isTarget ? meta.btnActive : meta.btnIdle
                    }`}
                  >
                    <span className="text-[clamp(1.05rem,1.9vw,1.6rem)] font-extrabold tracking-wide leading-none">
                      {meta.label}
                    </span>
                    <span className="font-mono text-[10px] sm:text-xs xl:text-[13px] font-semibold tabular-nums opacity-90 whitespace-nowrap">
                      <span className="sm:hidden">{formatTime(activeTrack.markers[key])}</span>
                      <span className="hidden sm:inline">
                        {formatTime(activeTrack.markers[key])}–
                        {formatTime(
                          key === 'awal'
                            ? activeTrack.markers.awalEnd
                            : key === 'reff'
                              ? activeTrack.markers.reffEnd
                              : activeTrack.markers.endSec
                        )}{' '}
                        · [{meta.shortcut}]
                      </span>
                    </span>
                    <span className="text-[10px] opacity-75 hidden xl:block truncate max-w-full">
                      {isTarget ? 'Pindah halus…' : meta.shortHint}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Waveform Progress Scrubber + Quick Smoothness Controls */}
            <div className="rounded-2xl bg-[#12151E] border border-white/[0.08] p-3.5 sm:p-4 space-y-3">
              <WaveformTimeline
                peaks={snap.peaks}
                duration={snap.duration || activeTrack.duration}
                currentTime={snap.currentTime}
                markers={activeTrack.markers}
                activeMarker={snap.activeMarker}
                editable={false}
                onSeek={onSeek}
                onChangeMarker={() => {
                  // Editing marker pins lives safely in Tools
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-2 border-t border-white/[0.06]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Kehalusan Pindah (Crossfade)</span>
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
                    onChange={(e) => onCrossfadeChange(Number(e.target.value))}
                    className="console-slider w-full cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Durasi Fade Out Akhir</span>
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
                    onChange={(e) => onFadeOutSecChange(Number(e.target.value))}
                    className="console-slider w-full cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* KOLOM 3: LIRIK OTOMATIS (TERTANAM DI MP3) */}
      <aside
        ref={lyricsStageRef}
        className="w-full min-w-0 min-h-[260px] lg:min-h-0 flex flex-col bg-[#080A0F] border-t lg:border-t-0 lg:border-l border-white/[0.08]"
      >
        <div className="px-3.5 py-2.5 xl:py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0 bg-[#12151E]/80">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor: displayedMarker ? MARKER_META[displayedMarker].hex : '#64748b',
              }}
            />
            <span className="text-sm font-semibold text-white truncate">
              Lirik · {activeTrack ? (displayedMarker ? MARKER_META[displayedMarker].label : 'Jeda Musik') : 'Siaga'}
            </span>
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Tampilkan Lirik Layar Penuh"
            className="h-8 px-2.5 rounded-lg bg-[#171B26] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Layar Penuh</span>
          </button>
        </div>

        {/* Active Lyrics Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-6 flex flex-col items-center justify-center text-center">
          {!activeTrack ? (
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              Pilih lagu MP3 dari Playlist untuk menampilkan lirik yang tertanam di dalamnya secara otomatis.
            </p>
          ) : hasSyncedLines ? (
            <div className="w-full space-y-2.5 my-auto">
              {displayedMarker && (
                <div
                  className={`text-[11px] font-bold uppercase tracking-widest mb-2 ${MARKER_META[displayedMarker].textColor}`}
                >
                  {MARKER_META[displayedMarker].label} · Lirik Tersinkronisasi
                </div>
              )}
              {syncedLines.map((line, i) => {
                const isActiveLine = i === activeLineIdx;
                const isPast = activeLineIdx >= 0 && i < activeLineIdx;
                const distance = activeLineIdx >= 0 ? Math.abs(i - activeLineIdx) : 99;
                if (syncedLines.length > 7 && activeLineIdx >= 0 && distance > 3) {
                  return null;
                }
                return (
                  <button
                    key={`${line.timeSec}-${i}`}
                    type="button"
                    onClick={() => onSeek(line.timeSec)}
                    title={`Loncat ke ${formatTime(line.timeSec)}`}
                    className={`w-full block text-center transition-all duration-200 cursor-pointer rounded-lg px-2 py-1 ${
                      isActiveLine
                        ? 'text-[clamp(1.2rem,2.1vw,1.85rem)] font-extrabold text-white bg-white/[0.06]'
                        : isPast
                          ? 'text-sm sm:text-base font-medium text-slate-500 hover:text-slate-300'
                          : 'text-sm sm:text-base font-semibold text-slate-300/80 hover:text-white'
                    }`}
                  >
                    <span className="leading-snug">{line.text}</span>
                    {isActiveLine && (
                      <span className="block font-mono text-[10px] text-violet-300/90 mt-0.5 tabular-nums">
                        {formatTime(line.timeSec)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : !displayedMarker ? (
            <div className="space-y-2 max-w-xs">
              <div className="text-sm font-semibold text-slate-300">
                Intro / Jeda Musik
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Menunggu waktu masuk bagian berikutnya sesuai penanda menit:detik lagu.
              </p>
            </div>
          ) : activeLyricText ? (
            <div className="space-y-3 xl:space-y-4 w-full">
              <div
                className={`text-xs font-bold uppercase tracking-widest ${MARKER_META[displayedMarker].textColor}`}
              >
                {MARKER_META[displayedMarker].label} · {formatTime(activeTrack.markers[displayedMarker])}–
                {formatTime(
                  displayedMarker === 'awal'
                    ? activeTrack.markers.awalEnd
                    : displayedMarker === 'reff'
                      ? activeTrack.markers.reffEnd
                      : activeTrack.markers.endSec
                )}
              </div>
              <p className="text-[clamp(1.2rem,2vw,1.85rem)] font-bold text-white leading-snug whitespace-pre-line break-words">
                {activeLyricText}
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-w-xs">
              <div className="text-sm font-semibold text-slate-300">
                Belum ada lirik bagian {MARKER_META[displayedMarker].label}
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Tambahkan lirik AWAL, REFF, dan AKHIR di menu <span className="text-slate-300 font-medium">Tools</span> lalu simpan/export ulang MP3 HD.
              </p>
            </div>
          )}
        </div>

        {/* Subtle Next Section Preview */}
        {activeTrack && nextMarkerKey && nextLyricText && (
          <div className="shrink-0 px-4 py-3 xl:py-4 border-t border-white/[0.08] bg-[#12151E]/60 text-center space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Berikutnya: {MARKER_META[nextMarkerKey].label} ({formatTime(activeTrack.markers[nextMarkerKey])})
            </div>
            <p className="text-xs text-slate-400 line-clamp-2 whitespace-pre-line">
              {nextLyricText.split('\n')[0]}
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
