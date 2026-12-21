import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FastForward,
  Flag,
  Repeat,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AiSuggestionSnapshot,
  GroundingSource,
  KaraokeVideoItem,
  PRIMARY_SECTION_META,
  PrimarySectionKey,
  clamp,
  formatTime,
  roundTenth,
} from '../types/studio';

export interface GuidedStep {
  section: PrimarySectionKey;
  edge: 'start' | 'end';
  label: string;
  color: string;
}

export const GUIDED_MARK_STEPS: GuidedStep[] = [
  { section: 'awal', edge: 'start', label: 'Klik saat lirik AWAL mulai', color: '#10B981' },
  { section: 'awal', edge: 'end', label: 'Klik saat lirik AWAL selesai', color: '#10B981' },
  { section: 'reff', edge: 'start', label: 'Klik saat lirik REFF mulai', color: '#8B5CF6' },
  { section: 'reff', edge: 'end', label: 'Klik saat lirik REFF selesai', color: '#8B5CF6' },
  { section: 'akhir', edge: 'start', label: 'Klik saat lirik AKHIR mulai', color: '#F43F5E' },
  { section: 'akhir', edge: 'end', label: 'Klik saat lirik AKHIR selesai', color: '#F43F5E' },
];

interface ModernMarkerBarProps {
  video: KaraokeVideoItem;
  playlistTitles: string[];
  currentTime: number;
  duration: number;
  loopReff: boolean;
  skipRepeats: boolean;
  guidedStepIndex: number | null;
  onStartGuided: () => void;
  onAdvanceGuided: () => void;
  onCancelGuided: () => void;
  onSeek: (sec: number) => void;
  onJumpSmooth: (sec: number, label: string, keepLoop?: boolean) => void;
  onToggleLoopReff: () => void;
  onToggleSkipRepeats: () => void;
  onSetSectionEdge: (section: PrimarySectionKey, edge: 'start' | 'end', timeSec: number) => void;
  onApplyAi: (snapshot: AiSuggestionSnapshot) => void;
}

export const ModernMarkerBar: React.FC<ModernMarkerBarProps> = ({
  video,
  playlistTitles,
  currentTime,
  duration,
  loopReff,
  skipRepeats,
  guidedStepIndex,
  onStartGuided,
  onAdvanceGuided,
  onCancelGuided,
  onSeek,
  onJumpSmooth,
  onToggleLoopReff,
  onToggleSkipRepeats,
  onSetSectionEdge,
  onApplyAi,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<
    | { kind: 'seek' }
    | { kind: 'edge'; section: PrimarySectionKey; edge: 'start' | 'end' }
    | null
  >(null);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; sources: GroundingSource[] } | null>(null);

  const safeDur = Math.max(1, duration || video.durationSec || 240);
  const { awal, reff, akhir } = video.markers;

  const pct = (sec: number) => clamp((sec / safeDur) * 100, 0, 100);
  const widthPct = (s: number, e: number) =>
    clamp(((Math.max(s, e) - s) / safeDur) * 100, 0, 100);

  const xToSec = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return roundTenth(clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1) * safeDur);
  };

  const handleTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const sec = xToSec(e.clientX);
    setDragState({ kind: 'seek' });
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(sec);
  };

  const startEdgeDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    section: PrimarySectionKey,
    edge: 'start' | 'end'
  ) => {
    e.stopPropagation();
    setDragState({ kind: 'edge', section, edge });
    trackRef.current?.setPointerCapture(e.pointerId);
  };

  const handleTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sec = xToSec(e.clientX);
    setHoverSec(sec);
    if (!dragState) return;
    if (dragState.kind === 'seek') {
      onSeek(sec);
    } else {
      onSetSectionEdge(dragState.section, dragState.edge, sec);
    }
  };

  const handleTrackUp = () => setDragState(null);

  const activeSectionKey: PrimarySectionKey | null =
    currentTime >= awal.startSec - 0.1 && currentTime <= awal.endSec + 0.1
      ? 'awal'
      : currentTime >= reff.startSec - 0.1 && currentTime <= reff.endSec + 0.1
        ? 'reff'
        : currentTime >= akhir.startSec - 0.1 && currentTime <= akhir.endSec + 0.1
          ? 'akhir'
          : null;

  const hasSkippedIntro = awal.startSec > 1;
  const hasSkippedMid1 = reff.startSec > awal.endSec + 1.5;
  const hasSkippedMid2 = akhir.startSec > reff.endSec + 1.5;
  const hasSkippedTail = safeDur > akhir.endSec + 1.5;

  const runSmartAiMark = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/suggest-song', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: video.title,
          artist: video.artist,
          youtubeUrl: video.youtubeUrl,
          durationSec: safeDur,
          currentMarkers: {
            awal: { startSec: awal.startSec, endSec: awal.endSec },
            reff: { startSec: reff.startSec, endSec: reff.endSec },
            akhir: { startSec: akhir.startSec, endSec: akhir.endSec },
          },
          useSearchGrounding: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as AiSuggestionSnapshot & { error?: string };
      if (!res.ok) throw new Error(data.error || `Gagal menghubungi Google AI (${res.status}).`);
      onApplyAi(data);
      setAiPanelOpen(true);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal menganalisis dengan Google AI.');
      setAiPanelOpen(true);
    } finally {
      setAiLoading(false);
    }
  };

  const askAi = async () => {
    const q = question.trim();
    if (!q) return;
    setAsking(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/brainstorm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          activeTitle: video.title,
          activeKey: video.keySignature,
          playlistTitles,
          useSearchGrounding: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        answer?: string;
        sources?: GroundingSource[];
        error?: string;
      };
      if (!res.ok || !data.answer) throw new Error(data.error || 'Respons Google AI kosong.');
      setAnswer({ text: data.answer, sources: data.sources ?? [] });
      setQuestion('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal meminta saran AI.');
    } finally {
      setAsking(false);
    }
  };

  const sections: PrimarySectionKey[] = ['awal', 'reff', 'akhir'];
  const currentStep = guidedStepIndex !== null ? GUIDED_MARK_STEPS[guidedStepIndex] : null;
  const playPct = pct(currentTime);

  return (
    <div className="space-y-3.5">
      {/* 1. GUIDED 1-TAP MARKING BANNER (Active while operator taps through song) */}
      {currentStep ? (
        <div
          style={{ borderColor: `${currentStep.color}88` }}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[#141826] px-4 py-2.5"
        >
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Tandai Cepat · Langkah {guidedStepIndex! + 1} dari 6 (atau tekan M)
            </div>
            <div style={{ color: currentStep.color }} className="text-sm font-bold">
              {currentStep.label}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onAdvanceGuided}
              style={{ backgroundColor: currentStep.color }}
              className="inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-bold text-[#090B10] transition hover:brightness-110"
            >
              <Flag className="h-3.5 w-3.5" />
              Tandai di {formatTime(currentTime)}
            </button>
            <button
              type="button"
              onClick={onCancelGuided}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:bg-white/10 hover:text-white"
              title="Batal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* 2. MODERN INDEPENDENT 3-RANGE TIMELINE (Shows skipped Intro / repeated lyrics as dark gaps) */}
      <div className="space-y-1.5">
        <div
          ref={trackRef}
          onPointerDown={handleTrackDown}
          onPointerMove={handleTrackMove}
          onPointerUp={handleTrackUp}
          onPointerCancel={handleTrackUp}
          onPointerLeave={() => setHoverSec(null)}
          role="slider"
          aria-label="Timeline penanda AWAL, REFF, AKHIR"
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDur)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') onSeek(clamp(currentTime + 3, 0, safeDur));
            if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - 3, 0, safeDur));
          }}
          className="relative h-8 w-full cursor-pointer select-none rounded-lg bg-[#0E1118] ring-1 ring-white/10"
        >
          {/* Independent range blocks: dark background between them = skipped intro / repeated lyrics */}
          {sections.map((key) => {
            const meta = PRIMARY_SECTION_META[key];
            const b = video.markers[key];
            const isCurrent = activeSectionKey === key;
            return (
              <div
                key={key}
                style={{
                  left: `${pct(b.startSec)}%`,
                  width: `${Math.max(1.5, widthPct(b.startSec, b.endSec))}%`,
                  backgroundColor: isCurrent ? `${meta.color}66` : `${meta.color}38`,
                  borderColor: isCurrent ? meta.color : `${meta.color}99`,
                }}
                className="absolute inset-y-1 rounded border transition-colors"
              >
                <span className="pointer-events-none block truncate px-2 text-[10px] font-bold leading-6 tracking-wider text-white/95">
                  {meta.label}
                </span>

                {/* Independent Left Edge Handle (Mulai) */}
                <button
                  type="button"
                  title={`Geser titik mulai ${meta.label}`}
                  onPointerDown={(e) => startEdgeDrag(e, key, 'start')}
                  style={{ backgroundColor: meta.color }}
                  className="absolute -left-1 top-1/2 z-10 h-6 w-2 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#0B0D12] transition hover:scale-125"
                />

                {/* Independent Right Edge Handle (Selesai) */}
                <button
                  type="button"
                  title={`Geser titik selesai ${meta.label}`}
                  onPointerDown={(e) => startEdgeDrag(e, key, 'end')}
                  style={{ backgroundColor: meta.color }}
                  className="absolute -right-1 top-1/2 z-10 h-6 w-2 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#0B0D12] transition hover:scale-125"
                />
              </div>
            );
          })}

          {/* Playhead line */}
          <div
            style={{ left: `${playPct}%` }}
            className="pointer-events-none absolute -bottom-1 -top-1 z-20 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
          />

          {/* Hover timestamp */}
          {hoverSec !== null && !dragState && (
            <div
              style={{ left: `${pct(hoverSec)}%` }}
              className="pointer-events-none absolute -top-7 z-30 -translate-x-1/2 rounded bg-[#1A1F2E] px-1.5 py-0.5 font-mono text-[10px] text-white shadow tabular-nums"
            >
              {formatTime(hoverSec)}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span>{formatTime(currentTime)}</span>
          <span className="font-sans text-[11px] text-slate-500">
            {skipRepeats && (hasSkippedIntro || hasSkippedMid1 || hasSkippedMid2 || hasSkippedTail)
              ? 'Bagian gelap dilewati otomatis (tanpa pengulangan)'
              : 'Geser tepi kiri/kanan tiap warna untuk membatasi awal & akhir lirik'}
          </span>
          <span>{formatTime(safeDur)}</span>
        </div>
      </div>

      {/* 3. THREE MODERN INDEPENDENT MARKER CARDS (Jump + Mulai/Selesai Quick Pin) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {sections.map((key) => {
          const meta = PRIMARY_SECTION_META[key];
          const b = video.markers[key];
          const isCurrent = activeSectionKey === key;

          return (
            <div
              key={key}
              className={`rounded-xl border transition ${
                isCurrent
                  ? key === 'awal'
                    ? 'border-emerald-400/75 bg-emerald-500/18'
                    : key === 'reff'
                      ? 'border-violet-400/80 bg-violet-600/24'
                      : 'border-rose-400/75 bg-rose-500/18'
                  : 'border-white/10 bg-[#12151E] hover:border-white/20'
              }`}
            >
              {/* Main click = Smooth jump to section start */}
              <button
                type="button"
                onClick={() => onJumpSmooth(b.startSec, meta.label)}
                className="flex w-full items-center justify-between px-3.5 pt-3 pb-2 text-left"
              >
                <span className="flex items-center gap-2">
                  <span style={{ backgroundColor: meta.color }} className="h-2.5 w-2.5 rounded-full" />
                  <span className="text-sm font-bold tracking-wide text-white">{meta.label}</span>
                </span>
                <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                  {formatTime(b.startSec)} – {formatTime(b.endSec)}
                </span>
              </button>

              {/* Two effortless pin buttons: Mulai & Selesai at current video second */}
              <div className="grid grid-cols-2 border-t border-white/8 text-[11px]">
                <button
                  type="button"
                  title={`Tandai lirik ${meta.label} MULAI di detik ${formatTime(currentTime)}`}
                  onClick={() => onSetSectionEdge(key, 'start', roundTenth(currentTime))}
                  className="py-1.5 font-medium text-slate-300 transition hover:bg-white/10 hover:text-white rounded-bl-xl"
                >
                  Set Mulai
                </button>
                <button
                  type="button"
                  title={`Tandai lirik ${meta.label} SELESAI di detik ${formatTime(currentTime)}`}
                  onClick={() => onSetSectionEdge(key, 'end', roundTenth(currentTime))}
                  className="border-l border-white/8 py-1.5 font-medium text-slate-300 transition hover:bg-white/10 hover:text-white rounded-br-xl"
                >
                  Set Selesai
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. SMART ACTION ROW: Tandai Cepat · Tanpa Ulang · Ulang Reff · Tandai AI */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          type="button"
          onClick={guidedStepIndex !== null ? onAdvanceGuided : onStartGuided}
          className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
            guidedStepIndex !== null
              ? 'border-emerald-400/70 bg-emerald-600 text-white'
              : 'border-white/12 bg-[#12151E] text-slate-100 hover:bg-white/10'
          }`}
        >
          <Flag className="h-3.5 w-3.5" />
          <span>{guidedStepIndex !== null ? `Langkah ${guidedStepIndex + 1}/6` : 'Tandai Cepat'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleSkipRepeats}
          title="Otomatis lewati intro & lirik pengulangan di antara AWAL, REFF, dan AKHIR"
          className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
            skipRepeats
              ? 'border-emerald-500/55 bg-emerald-500/18 text-emerald-100'
              : 'border-white/10 bg-[#12151E] text-slate-400 hover:text-white'
          }`}
        >
          <FastForward className="h-3.5 w-3.5" />
          <span>{skipRepeats ? 'Tanpa Ulang: On' : 'Tanpa Ulang: Off'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleLoopReff}
          className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
            loopReff
              ? 'border-violet-300 bg-violet-600 text-white'
              : 'border-white/10 bg-[#12151E] text-slate-200 hover:border-violet-400/50 hover:text-white'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" />
          <span>{loopReff ? 'Stop Loop Reff' : 'Ulang Reff'}</span>
        </button>

        <button
          type="button"
          disabled={aiLoading}
          onClick={() => void runSmartAiMark()}
          className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-violet-500/50 bg-gradient-to-r from-violet-600/40 to-indigo-600/30 px-3 text-xs font-semibold text-white transition hover:from-violet-600/55 hover:to-indigo-600/45 disabled:opacity-55"
        >
          <Sparkles className="h-3.5 w-3.5 text-violet-200" />
          <span>{aiLoading ? 'Analisis AI…' : 'Tandai AI'}</span>
        </button>
      </div>

      {/* 5. COLLAPSIBLE GOOGLE AI INSIGHT BAR */}
      {(video.aiSuggestion || aiError || aiPanelOpen) && (
        <div className="rounded-xl border border-white/10 bg-[#12151E]">
          <button
            type="button"
            onClick={() => setAiPanelOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
          >
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400" />
              <span className="font-semibold text-white">Asisten Google AI</span>
              {video.aiSuggestion && (
                <span className="truncate text-slate-400">
                  {video.aiSuggestion.keySignature} <span aria-hidden="true">·</span> {video.aiSuggestion.bpmEstimate} <span aria-hidden="true">·</span> {video.aiSuggestion.mood}
                </span>
              )}
            </div>
            {aiPanelOpen ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            )}
          </button>

          {aiPanelOpen && (
            <div className="space-y-3 border-t border-white/10 px-4 py-3.5 text-xs">
              {aiError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
                  {aiError}
                </div>
              )}

              {video.aiSuggestion && (
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="leading-relaxed text-slate-200">{video.aiSuggestion.summary}</p>
                    {video.aiSuggestion.wlTips.length > 0 && (
                      <ul className="space-y-1 pt-1 text-[11px] text-slate-400">
                        {video.aiSuggestion.wlTips.map((tip, i) => (
                          <li key={i}>• {tip}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-2">
                    {video.aiSuggestion.medleyIdeas.length > 0 && (
                      <div>
                        <div className="mb-1 text-[11px] font-semibold text-slate-300">
                          Saran Lagu Sambungan (Medley)
                        </div>
                        <div className="space-y-1 text-[11px] text-slate-400">
                          {video.aiSuggestion.medleyIdeas.map((m, i) => (
                            <div key={i}>• {m}</div>
                          ))}
                        </div>
                      </div>
                    )}
                    {video.aiSuggestion.sources.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                        {video.aiSuggestion.sources.slice(0, 3).map((s) => (
                          <a
                            key={s.url}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span className="max-w-[180px] truncate">{s.title}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 border-t border-white/10 pt-3">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void askAi();
                  }}
                  placeholder="Tanya ide ke Google AI…"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0D12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={asking || !question.trim()}
                  onClick={() => void askAi()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  {asking ? '…' : 'Kirim'}
                </button>
              </div>

              {answer && (
                <div className="rounded-lg border border-white/8 bg-[#0B0D12] px-3 py-2.5 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                  {answer.text}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
