import { useRef, useState } from 'react';
import {
  KaraokeMarkers,
  MARKER_META,
  MARKER_RANGE_KEYS,
  MarkerBoundKey,
  MarkerKey,
  clamp,
  formatTime,
} from '../types/karaoke';

type DragTarget = MarkerBoundKey | null;

interface WaveformTimelineProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  markers: KaraokeMarkers;
  activeMarker: MarkerKey | null;
  editable?: boolean;
  onSeek: (sec: number) => void;
  onChangeMarker: (target: MarkerBoundKey, sec: number) => void;
}

export function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  markers,
  activeMarker,
  editable = true,
  onSeek,
  onChangeMarker,
}: WaveformTimelineProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState<DragTarget>(null);

  const safeDur = Math.max(0.1, duration);

  const clientXToSec = (clientX: number): number => {
    const el = containerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return Math.round(ratio * safeDur * 10) / 10;
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.pin) return;
    onSeek(clientXToSec(e.clientX));
  };

  const startDrag = (target: MarkerBoundKey, e: React.PointerEvent) => {
    if (!editable) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(target);
  };

  const moveDrag = (target: MarkerBoundKey, e: React.PointerEvent) => {
    if (!editable || dragging !== target) return;
    onChangeMarker(target, clientXToSec(e.clientX));
  };

  const endDrag = () => {
    setDragging(null);
  };

  const pct = (sec: number) => clamp((sec / safeDur) * 100, 0, 100);
  const playheadPct = pct(currentTime);
  const endPct = pct(markers.endSec);

  return (
    <div className="space-y-1.5 select-none">
      {/* Range Summary Labels Row */}
      <div className="relative h-5 w-full overflow-hidden">
        {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
          const meta = MARKER_META[key];
          const range = MARKER_RANGE_KEYS[key];
          const s = markers[range.start];
          const e = markers[range.end];
          const midPct = clamp(((s + e) / 2 / safeDur) * 100, 0, 100);
          return (
            <div
              key={key}
              style={{ left: `clamp(48px, ${midPct}%, calc(100% - 48px))` }}
              className="absolute -translate-x-1/2 top-0 text-[10px] font-mono font-bold whitespace-nowrap pointer-events-none"
            >
              <span style={{ color: meta.hex }}>
                {meta.label}{' '}
                <span className="hidden sm:inline opacity-90">
                  {formatTime(s)}–{formatTime(e)}
                </span>
              </span>
            </div>
          );
        })}
      </div>

      {/* Main Waveform Scrubber */}
      <div
        ref={containerRef}
        onPointerDown={handleBarPointerDown}
        className="relative h-14 sm:h-16 w-full rounded-xl bg-[#0B0D12] border border-white/[0.1] overflow-visible cursor-pointer"
      >
        {/* 3 Colored Section Range Bands */}
        <div className="absolute inset-0 overflow-hidden rounded-xl pointer-events-none">
          {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
            const meta = MARKER_META[key];
            const range = MARKER_RANGE_KEYS[key];
            const leftPct = pct(markers[range.start]);
            const rightPct = pct(markers[range.end]);
            const widthPct = Math.max(0.4, rightPct - leftPct);
            const isActive = activeMarker === key;
            return (
              <div
                key={key}
                className="absolute inset-y-0 transition-opacity duration-150"
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  backgroundColor: meta.tintBg,
                  opacity: isActive ? 1 : 0.55,
                  borderTop: `2px solid ${meta.hex}`,
                }}
              />
            );
          })}
        </div>

        {/* Waveform Bars */}
        <div className="absolute inset-0 px-1 flex items-center gap-[2px] overflow-hidden rounded-xl pointer-events-none">
          {(peaks.length > 0 ? peaks : Array.from({ length: 120 }, () => 0.16)).map((val, i) => {
            const barRatio = i / Math.max(1, (peaks.length || 120) - 1);
            const passed = barRatio * 100 <= playheadPct;
            const pastEnd = barRatio * 100 > endPct;
            const activeHex = activeMarker ? MARKER_META[activeMarker].hex : '#8B5CF6';
            return (
              <div
                key={i}
                className="flex-1 rounded-full transition-colors duration-75"
                style={{
                  height: `${Math.round(val * 78)}%`,
                  backgroundColor: pastEnd
                    ? 'rgba(148, 163, 184, 0.14)'
                    : passed
                      ? activeHex
                      : 'rgba(226, 232, 240, 0.28)',
                }}
              />
            );
          })}
        </div>

        {/* Trimmed-out ending shade */}
        {endPct < 99.5 && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 bg-black/60 rounded-r-xl border-l border-dashed border-rose-400/50"
            style={{ left: `${endPct}%` }}
          />
        )}

        {/* Current Playhead */}
        <div
          className="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)] z-10"
          style={{ left: `${playheadPct}%` }}
        />

        {/* 6 Draggable Start/End Handles (3 Sections x Mulai/Akhir) */}
        {editable &&
          (['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
            const meta = MARKER_META[key];
            const range = MARKER_RANGE_KEYS[key];
            return (
              <div key={key}>
                {/* Start Handle (Circle) */}
                <div
                  data-pin={range.start}
                  onPointerDown={(e) => startDrag(range.start, e)}
                  onPointerMove={(e) => moveDrag(range.start, e)}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  style={{ left: `${pct(markers[range.start])}%` }}
                  title={`Geser MULAI ${meta.label} (${formatTime(markers[range.start])})`}
                  className="absolute -translate-x-1/2 -top-2 bottom-0 w-4 z-20 flex flex-col items-center cursor-ew-resize group"
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full border-2 border-[#0B0D12] shadow-md transition-transform group-hover:scale-125"
                    style={{ backgroundColor: meta.hex }}
                  />
                  <span className="w-[2px] flex-1" style={{ backgroundColor: meta.hex }} />
                </div>

                {/* End Handle (Square on bottom/top edge) */}
                <div
                  data-pin={range.end}
                  onPointerDown={(e) => startDrag(range.end, e)}
                  onPointerMove={(e) => moveDrag(range.end, e)}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  style={{ left: `${pct(markers[range.end])}%` }}
                  title={`Geser AKHIR ${meta.label} (${formatTime(markers[range.end])})`}
                  className="absolute -translate-x-1/2 top-0 -bottom-2 w-4 z-20 flex flex-col items-center cursor-ew-resize group"
                >
                  <span
                    className="w-[2px] flex-1 opacity-85"
                    style={{
                      backgroundImage: `repeating-linear-gradient(to bottom, ${meta.hex} 0 4px, transparent 4px 7px)`,
                    }}
                  />
                  <span
                    className="w-3 h-3 rounded-[3px] border-2 border-[#0B0D12] shadow-md transition-transform group-hover:scale-125"
                    style={{ backgroundColor: meta.hex }}
                  />
                </div>
              </div>
            );
          })}
      </div>

      {/* Bottom Scale & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
        <span>00:00</span>
        <span className="font-sans text-[10px] text-slate-400">
          {editable
            ? '● Pin atas = Mulai bagian · ■ Pin bawah = Akhir bagian'
            : `Batas akhir MP3: ${formatTime(markers.endSec)}`}
        </span>
        <span>{formatTime(safeDur)}</span>
      </div>
    </div>
  );
}
