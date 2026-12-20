import React, { useMemo, useRef } from 'react';
import {
  LoopConfig,
  SECTION_KIND_META,
  SongSectionMarker,
  clamp,
  formatTime,
} from '../types/smartKaraoke';

interface SmartTimelineWaveformProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  markers: SongSectionMarker[];
  loop: LoopConfig | null;
  onSeek: (sec: number) => void;
}

export const SmartTimelineWaveform: React.FC<SmartTimelineWaveformProps> = ({
  peaks,
  duration,
  currentTime,
  markers,
  loop,
  onSeek,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const safeDur = Math.max(0.1, duration || 1);
  const bars = useMemo(() => {
    if (peaks.length > 0) return peaks;
    return Array.from({ length: 120 }, () => 0.14);
  }, [peaks]);

  const pct = (sec: number) => `${clamp((sec / safeDur) * 100, 0, 100)}%`;

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    onSeek(ratio * duration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const playheadPct = clamp((currentTime / safeDur) * 100, 0, 100);
  const loopEnabled = Boolean(loop?.enabled && loop.endSec > loop.startSec + 0.3);

  return (
    <div className="select-none">
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="slider"
        aria-label="Timeline Audio"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(clamp(currentTime + 2, 0, duration));
          if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - 2, 0, duration));
        }}
        className="relative h-24 w-full cursor-pointer overflow-hidden rounded-lg border border-white/10 bg-[#0E1118]"
      >
        {/* Colored section marker bands */}
        {markers.map((m) => {
          const meta = SECTION_KIND_META[m.kind];
          const start = clamp(m.startSec, 0, safeDur);
          const end = m.endSec > m.startSec ? clamp(m.endSec, start + 0.4, safeDur) : Math.min(safeDur, start + 4);
          return (
            <div
              key={m.id}
              style={{
                left: pct(start),
                width: `${clamp(((end - start) / safeDur) * 100, 0.8, 100)}%`,
                backgroundColor: meta.tint,
                borderLeft: `2px solid ${meta.color}`,
              }}
              className="pointer-events-none absolute inset-y-0"
            >
              <span
                style={{ color: meta.color }}
                className="block truncate px-1.5 pt-1 font-mono text-[10px] font-semibold uppercase tracking-wide"
              >
                {m.label}
              </span>
            </div>
          );
        })}

        {/* Active loop range highlight */}
        {loopEnabled && loop && (
          <div
            style={{
              left: pct(loop.startSec),
              width: `${clamp(((loop.endSec - loop.startSec) / safeDur) * 100, 0.8, 100)}%`,
            }}
            className="pointer-events-none absolute inset-y-0 border-x-2 border-violet-400/90 bg-violet-500/12"
          >
            <span className="absolute bottom-1 left-1.5 rounded bg-violet-600/80 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-white">
              LOOP: {loop.label}
            </span>
          </div>
        )}

        {/* Audio waveform bars */}
        <div className="pointer-events-none absolute inset-x-0 bottom-2 top-6 flex items-center gap-[2px] px-1">
          {bars.map((amp, idx) => {
            const barPct = (idx / Math.max(1, bars.length - 1)) * 100;
            const passed = barPct <= playheadPct;
            return (
              <div
                key={idx}
                style={{ height: `${Math.max(8, Math.round(amp * 100))}%` }}
                className={`flex-1 rounded-full transition-colors duration-75 ${
                  passed ? 'bg-violet-400' : 'bg-white/22'
                }`}
              />
            );
          })}
        </div>

        {/* Master clock playhead */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]"
        >
          <div className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-white" />
        </div>
      </div>

      {/* Time ticks */}
      <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
        <span>00:00</span>
        <span>{formatTime(duration * 0.25)}</span>
        <span>{formatTime(duration * 0.5)}</span>
        <span>{formatTime(duration * 0.75)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
};
