import { useRef, useState } from 'react';
import { KaraokeMarkers, MARKER_META, MarkerKey, clamp, formatTime } from '../types/karaoke';

type DragTarget = MarkerKey | 'endSec' | null;

interface WaveformTimelineProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  markers: KaraokeMarkers;
  activeMarker: MarkerKey | null;
  onSeek: (sec: number) => void;
  onChangeMarker: (target: MarkerKey | 'endSec', sec: number) => void;
}

export function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  markers,
  activeMarker,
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

  const startDrag = (target: MarkerKey | 'endSec', e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(target);
  };

  const moveDrag = (target: MarkerKey | 'endSec', e: React.PointerEvent) => {
    if (dragging !== target) return;
    const sec = clientXToSec(e.clientX);
    onChangeMarker(target, sec);
  };

  const endDrag = () => {
    setDragging(null);
  };

  const pct = (sec: number) => `${clamp((sec / safeDur) * 100, 0, 100)}%`;

  const playheadPct = clamp((currentTime / safeDur) * 100, 0, 100);
  const endPct = clamp((markers.endSec / safeDur) * 100, 0, 100);

  return (
    <div className="space-y-1.5 select-none">
      {/* Pin Labels Row */}
      <div className="relative h-5 w-full overflow-hidden">
        {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
          const meta = MARKER_META[key];
          const rawPct = clamp((markers[key] / safeDur) * 100, 0, 100);
          return (
            <div
              key={key}
              style={{ left: `clamp(36px, ${rawPct}%, calc(100% - 36px))` }}
              className="absolute -translate-x-1/2 top-0 text-[10px] font-mono font-bold whitespace-nowrap pointer-events-none"
            >
              <span style={{ color: meta.hex }}>
                {meta.label} <span className="hidden sm:inline">{formatTime(markers[key])}</span>
              </span>
            </div>
          );
        })}
      </div>

      {/* Main Waveform Scrubber */}
      <div
        ref={containerRef}
        onPointerDown={handleBarPointerDown}
        className="relative h-12 sm:h-14 xl:h-16 w-full rounded-xl bg-[#0B0D12] border border-white/[0.1] overflow-visible cursor-pointer"
      >
        {/* Waveform Bars */}
        <div className="absolute inset-0 px-1 flex items-center gap-[2px] overflow-hidden rounded-xl">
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
                  height: `${Math.round(val * 82)}%`,
                  backgroundColor: pastEnd
                    ? 'rgba(148, 163, 184, 0.14)'
                    : passed
                      ? activeHex
                      : 'rgba(226, 232, 240, 0.24)',
                }}
              />
            );
          })}
        </div>

        {/* Trimmed-out ending shade (everything after endSec is trimmed on MP3 export) */}
        {endPct < 99.5 && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 bg-black/55 rounded-r-xl border-l border-dashed border-rose-400/50"
            style={{ left: `${endPct}%` }}
          />
        )}

        {/* Current Playhead */}
        <div
          className="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)] z-10"
          style={{ left: `${playheadPct}%` }}
        />

        {/* Draggable Marker Pins (AWAL, REFF, AKHIR) */}
        {(['awal', 'reff', 'akhir'] as MarkerKey[]).map((key) => {
          const meta = MARKER_META[key];
          return (
            <div
              key={key}
              data-pin={key}
              onPointerDown={(e) => startDrag(key, e)}
              onPointerMove={(e) => moveDrag(key, e)}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              style={{ left: pct(markers[key]) }}
              title={`Geser penanda ${meta.label}`}
              className="absolute -translate-x-1/2 -top-1.5 -bottom-1.5 w-4 z-20 flex flex-col items-center cursor-ew-resize group"
            >
              <span
                className="w-3.5 h-3.5 rounded-full border-2 border-[#0B0D12] shadow-md transition-transform group-hover:scale-125"
                style={{ backgroundColor: meta.hex }}
              />
              <span
                className="w-[2px] flex-1"
                style={{ backgroundColor: meta.hex }}
              />
            </div>
          );
        })}

        {/* Draggable End/Fade-Out Cutoff Handle */}
        <div
          data-pin="endSec"
          onPointerDown={(e) => startDrag('endSec', e)}
          onPointerMove={(e) => moveDrag('endSec', e)}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={{ left: pct(markers.endSec) }}
          title={`Geser batas akhir potong MP3 (${formatTime(markers.endSec)})`}
          className="absolute -translate-x-1/2 -top-1 -bottom-1 w-3 z-20 flex flex-col items-center cursor-ew-resize group"
        >
          <span className="w-2.5 h-2.5 rounded-sm bg-slate-200 border border-[#0B0D12] group-hover:scale-125 transition-transform" />
          <span className="w-[1.5px] flex-1 bg-slate-200/80" />
        </div>
      </div>

      {/* Subtle Bottom Scale */}
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
        <span>00:00</span>
        <span>
          Batas akhir MP3: <span className="text-slate-300">{formatTime(markers.endSec)}</span>
        </span>
        <span>{formatTime(safeDur)}</span>
      </div>
    </div>
  );
}
