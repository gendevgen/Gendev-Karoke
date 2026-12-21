import React, { useRef, useState } from 'react';
import {
  EXTRA_MARKER_META,
  KaraokeVideoItem,
  PRIMARY_SECTION_META,
  PrimarySectionKey,
  clamp,
  formatTime,
  roundTenth,
} from '../types/studio';

interface MarkerTimelineProps {
  video: KaraokeVideoItem | null;
  currentTime: number;
  duration: number;
  loopReff: boolean;
  onSeek: (sec: number) => void;
  onChangePrimaryBound: (section: PrimarySectionKey, field: 'startSec' | 'endSec', valueSec: number) => void;
}

type DragState =
  | { kind: 'seek' }
  | { kind: 'bound'; section: PrimarySectionKey; field: 'startSec' | 'endSec' };

export const MarkerTimeline: React.FC<MarkerTimelineProps> = ({
  video,
  currentTime,
  duration,
  loopReff,
  onSeek,
  onChangePrimaryBound,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const safeDur = Math.max(1, duration || video?.durationSec || 1);

  const clientXToSec = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return roundTenth(ratio * safeDur);
  };

  const applyDrag = (state: DragState, clientX: number) => {
    const sec = clientXToSec(clientX);
    if (state.kind === 'seek') {
      onSeek(sec);
      return;
    }
    onChangePrimaryBound(state.section, state.field, sec);
  };

  const onTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!video) return;
    const nextDrag: DragState = { kind: 'seek' };
    setDrag(nextDrag);
    e.currentTarget.setPointerCapture(e.pointerId);
    applyDrag(nextDrag, e.clientX);
  };

  const startBoundDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    section: PrimarySectionKey,
    field: 'startSec' | 'endSec'
  ) => {
    e.stopPropagation();
    const nextDrag: DragState = { kind: 'bound', section, field };
    setDrag(nextDrag);
    trackRef.current?.setPointerCapture(e.pointerId);
  };

  const onTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    applyDrag(drag, e.clientX);
  };

  const onTrackPointerUp = () => {
    setDrag(null);
  };

  const pct = (sec: number) => `${clamp((sec / safeDur) * 100, 0, 100)}%`;
  const widthPct = (start: number, end: number) =>
    `${clamp(((Math.max(start, end) - start) / safeDur) * 100, 0, 100)}%`;

  const keys: PrimarySectionKey[] = ['awal', 'reff', 'akhir'];

  return (
    <div className="select-none">
      <div
        ref={trackRef}
        onPointerDown={onTrackPointerDown}
        onPointerMove={onTrackPointerMove}
        onPointerUp={onTrackPointerUp}
        onPointerCancel={onTrackPointerUp}
        role="slider"
        aria-label="Timeline penanda lagu"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDur)}
        aria-valuenow={Math.round(currentTime)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(clamp(currentTime + 2, 0, safeDur));
          if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - 2, 0, safeDur));
        }}
        className="relative h-14 w-full cursor-pointer overflow-visible rounded-lg border border-white/10 bg-[#0E1118]"
      >
        {/* Subtle progress fill */}
        <div
          style={{ width: pct(currentTime) }}
          className="pointer-events-none absolute inset-y-0 left-0 rounded-l-lg bg-white/[0.04]"
        />

        {/* Primary AWAL / REFF / AKHIR draggable bands */}
        {video &&
          keys.map((key) => {
            const meta = PRIMARY_SECTION_META[key];
            const bound = video.markers[key];
            const isLooped = key === 'reff' && loopReff;
            return (
              <div
                key={key}
                style={{
                  left: pct(bound.startSec),
                  width: widthPct(bound.startSec, bound.endSec),
                  backgroundColor: meta.bgTint,
                  borderColor: isLooped ? '#C4B5FD' : meta.color,
                }}
                className={`absolute inset-y-1 rounded border ${
                  isLooped ? 'ring-1 ring-violet-300/60' : ''
                }`}
              >
                <span
                  style={{ color: meta.color }}
                  className="pointer-events-none block truncate px-2 pt-1 font-mono text-[10px] font-semibold tracking-wider"
                >
                  {meta.shortLabel}
                  {isLooped ? ' · LOOP' : ''}
                </span>
                <span className="pointer-events-none block truncate px-2 font-mono text-[10px] text-white/60 tabular-nums">
                  {formatTime(bound.startSec)}–{formatTime(bound.endSec)}
                </span>

                {/* Drag handle: start */}
                <button
                  type="button"
                  title={`Geser batas awal ${meta.label}`}
                  onPointerDown={(e) => startBoundDrag(e, key, 'startSec')}
                  style={{ backgroundColor: meta.color }}
                  className="absolute -left-1.5 top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#0B0D12] opacity-85 transition hover:scale-110 hover:opacity-100"
                />
                {/* Drag handle: end */}
                <button
                  type="button"
                  title={`Geser batas akhir ${meta.label}`}
                  onPointerDown={(e) => startBoundDrag(e, key, 'endSec')}
                  style={{ backgroundColor: meta.color }}
                  className="absolute -right-1.5 top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#0B0D12] opacity-85 transition hover:scale-110 hover:opacity-100"
                />
              </div>
            );
          })}

        {/* Extra markers subtle top indicators */}
        {video?.extraMarkers.map((m) => (
          <div
            key={m.id}
            title={`${m.label} (${formatTime(m.startSec)})`}
            style={{
              left: pct(m.startSec),
              backgroundColor: EXTRA_MARKER_META[m.kind].color,
            }}
            className="pointer-events-none absolute -top-1.5 h-2.5 w-2.5 -translate-x-1/2 rotate-45 rounded-[2px] border border-[#0B0D12]"
          />
        ))}

        {/* Master playhead */}
        <div
          style={{ left: pct(currentTime) }}
          className="pointer-events-none absolute -bottom-1 -top-1 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]"
        />
      </div>

      {/* Clean tabular time ruler */}
      <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
        <span>00:00</span>
        <span>{formatTime(safeDur * 0.25)}</span>
        <span>{formatTime(safeDur * 0.5)}</span>
        <span>{formatTime(safeDur * 0.75)}</span>
        <span>{formatTime(safeDur)}</span>
      </div>
    </div>
  );
};
