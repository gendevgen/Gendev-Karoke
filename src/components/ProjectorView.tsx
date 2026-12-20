import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  ExternalLink,
  EyeOff,
  Maximize2,
  Minimize2,
  MonitorPlay,
} from 'lucide-react';
import {
  PROJECTOR_THEMES,
  ProjectorBroadcastState,
  ProjectorSettings,
  ProjectorThemeId,
} from '../types/smartKaraoke';
import { readLastProjectorState, subscribeProjectorState } from '../engines/projectorSync';

interface ProjectorViewProps {
  /** Standalone window mode (opened via #projector on Windows second monitor) */
  standalone?: boolean;
  /** Controlled state when rendered inside the Operator app tab */
  state?: ProjectorBroadcastState;
  onUpdateSettings?: (patch: Partial<ProjectorSettings>) => void;
}

const THEME_IDS: ProjectorThemeId[] = ['worship_dark', 'midnight_blue', 'warm_gold', 'pure_black'];

export const ProjectorView: React.FC<ProjectorViewProps> = ({
  standalone = false,
  state: controlledState,
  onUpdateSettings,
}) => {
  const [liveState, setLiveState] = useState<ProjectorBroadcastState>(() => readLastProjectorState());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!standalone) return;
    setLiveState(readLastProjectorState());
    return subscribeProjectorState((next) => setLiveState(next));
  }, [standalone]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const current = standalone ? liveState : (controlledState ?? liveState);
  const settings = current.settings;
  const theme = PROJECTOR_THEMES[settings.theme] ?? PROJECTOR_THEMES.worship_dark;

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stageRef.current) {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // fullscreen blocked by browser policy
    }
  };

  // Pure standalone projector stage (zero operator clutter, zero video, zero non-lyric OCR)
  const stageNode = (
    <div
      ref={stageRef}
      style={{ background: settings.blackout ? '#000000' : theme.bg }}
      className={`group relative flex flex-col justify-center overflow-hidden transition-colors duration-300 ${
        standalone
          ? 'min-h-screen w-full px-10 py-14 sm:px-16'
          : 'min-h-[420px] w-full rounded-xl border border-white/10 px-8 py-12 sm:px-14'
      }`}
    >
      {/* Subtle hover-only fullscreen trigger on standalone monitor */}
      {standalone && (
        <button
          type="button"
          onClick={toggleFullscreen}
          className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/50 px-3 py-1.5 text-xs text-white/80 opacity-0 backdrop-blur transition hover:bg-black/80 group-hover:opacity-100"
        >
          {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
        </button>
      )}

      {settings.blackout ? null : (
        <div
          className={`mx-auto w-full max-w-5xl ${
            settings.textAlign === 'center' ? 'text-center' : 'text-left'
          }`}
        >
          {settings.showSectionLabel && current.activeSectionLabel && (
            <div
              style={{ color: theme.accent }}
              className="mb-5 font-mono text-sm font-semibold uppercase tracking-[0.22em]"
            >
              {current.activeSectionLabel}
            </div>
          )}

          {current.activeText ? (
            <p
              style={{
                color: theme.text,
                fontSize: `clamp(24px, ${Math.round(settings.fontSizePx * 0.9)}px, ${settings.fontSizePx}px)`,
                lineHeight: 1.24,
              }}
              className="font-semibold tracking-tight drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)] transition-all duration-150"
            >
              {current.activeText}
            </p>
          ) : (
            <div className="py-6">
              <p
                style={{ color: theme.muted }}
                className="text-lg font-medium tracking-wide opacity-65"
              >
                {current.songTitle || 'Gendev Worshipme'}
              </p>
            </div>
          )}

          {settings.showNextLine && current.nextText && current.activeText && (
            <p
              style={{
                color: theme.muted,
                fontSize: `clamp(16px, ${Math.round(settings.fontSizePx * 0.44)}px, 28px)`,
              }}
              className="mt-7 font-medium opacity-55 transition-all duration-150"
            >
              {current.nextText}
            </p>
          )}
        </div>
      )}

      {/* Subtle brand watermark only when idle & not blacked out */}
      {!settings.blackout && (
        <div className="pointer-events-none absolute bottom-4 right-6 font-mono text-[10px] uppercase tracking-[0.2em] text-white/20">
          Gendev Worshipme
        </div>
      )}
    </div>
  );

  if (standalone) {
    return stageNode;
  }

  return (
    <div className="space-y-4">
      {/* Projector control bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#12151E] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <MonitorPlay className="h-4 w-4 text-violet-400" />
            Layar Proyektor (Hanya Lirik Disetujui)
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Video asli dan teks OCR non-lirik tidak pernah dikirim ke layar proyektor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="#projector"
            target="gendev_projector"
            rel="noopener"
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Buka Jendela Layar 2
          </a>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            Fullscreen
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings?.({ blackout: !settings.blackout })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              settings.blackout
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                : 'border-white/10 bg-[#0E1118] text-slate-200 hover:bg-white/10'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            {settings.blackout ? 'Tampilkan Kembali' : 'Layar Kosong'}
          </button>
        </div>
      </div>

      {/* Appearance settings */}
      <div className="grid gap-3 rounded-xl border border-white/10 bg-[#12151E] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Tema Gendev Worshipme
          </label>
          <select
            value={settings.theme}
            onChange={(e) => onUpdateSettings?.({ theme: e.target.value as ProjectorThemeId })}
            className="w-full rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
          >
            {THEME_IDS.map((id) => (
              <option key={id} value={id}>
                {PROJECTOR_THEMES[id].label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-slate-400">
            <span>Ukuran Font</span>
            <span className="font-mono text-slate-200 tabular-nums">{settings.fontSizePx}px</span>
          </label>
          <input
            type="range"
            min={32}
            max={96}
            value={settings.fontSizePx}
            onChange={(e) => onUpdateSettings?.({ fontSizePx: Number(e.target.value) })}
            className="console-slider mt-2 w-full"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Perataan Teks
          </label>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateSettings?.({ textAlign: 'center' })}
              className={`flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-xs ${
                settings.textAlign === 'center'
                  ? 'border-violet-500/60 bg-violet-500/20 text-white'
                  : 'border-white/10 bg-[#0E1118] text-slate-300'
              }`}
            >
              <AlignCenter className="h-3.5 w-3.5" />
              Tengah
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings?.({ textAlign: 'left' })}
              className={`flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-xs ${
                settings.textAlign === 'left'
                  ? 'border-violet-500/60 bg-violet-500/20 text-white'
                  : 'border-white/10 bg-[#0E1118] text-slate-300'
              }`}
            >
              <AlignLeft className="h-3.5 w-3.5" />
              Kiri
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-center gap-2 text-xs text-slate-200">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.showSectionLabel}
              onChange={(e) => onUpdateSettings?.({ showSectionLabel: e.target.checked })}
              className="accent-violet-500"
            />
            Tampilkan label bagian (REFF/VERSE)
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.showNextLine}
              onChange={(e) => onUpdateSettings?.({ showNextLine: e.target.checked })}
              className="accent-violet-500"
            />
            Tampilkan pratinjau baris berikutnya
          </label>
        </div>
      </div>

      {/* Live stage preview */}
      {stageNode}
    </div>
  );
};
