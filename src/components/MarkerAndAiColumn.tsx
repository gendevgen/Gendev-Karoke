import React, { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Play,
  Plus,
  Repeat,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AiSuggestionSnapshot,
  EXTRA_MARKER_META,
  ExtraMarker,
  ExtraMarkerKind,
  GroundingSource,
  KaraokeVideoItem,
  PRIMARY_SECTION_META,
  PrimarySectionKey,
  clamp,
  formatTimePrecise,
  parseTimeInput,
  roundTenth,
  uid,
} from '../types/studio';

interface MarkerAndAiColumnProps {
  video: KaraokeVideoItem | null;
  playlistTitles: string[];
  currentTime: number;
  duration: number;
  loopReff: boolean;
  onToggleLoopReff: () => void;
  onJumpTo: (sec: number, label: string) => void;
  onUpdatePrimaryMarker: (
    section: PrimarySectionKey,
    patch: { startSec?: number; endSec?: number; note?: string }
  ) => void;
  onUpdateExtraMarkers: (markers: ExtraMarker[]) => void;
  onSaveMarkedStatus: () => void;
  onApplyAiSuggestion: (suggestion: AiSuggestionSnapshot, applyMarkers: boolean, applyTransitions: boolean) => void;
  onStoreAiSnapshot: (snapshot: AiSuggestionSnapshot) => void;
  onUpdateMeta: (patch: { keySignature?: string; bpm?: string; artist?: string }) => void;
}

const PRIMARY_KEYS: PrimarySectionKey[] = ['awal', 'reff', 'akhir'];
const EXTRA_KINDS: ExtraMarkerKind[] = [
  'intro',
  'verse1',
  'verse2',
  'pre_reff',
  'bridge',
  'interlude',
  'reff_2',
  'coda',
  'custom',
];

export const MarkerAndAiColumn: React.FC<MarkerAndAiColumnProps> = ({
  video,
  playlistTitles,
  currentTime,
  duration,
  loopReff,
  onToggleLoopReff,
  onJumpTo,
  onUpdatePrimaryMarker,
  onUpdateExtraMarkers,
  onSaveMarkedStatus,
  onApplyAiSuggestion,
  onStoreAiSnapshot,
  onUpdateMeta,
}) => {
  const [tab, setTab] = useState<'markers' | 'ai'>('markers');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [extraKind, setExtraKind] = useState<ExtraMarkerKind>('bridge');
  const [extraLabel, setExtraLabel] = useState('');

  // Google AI state
  const [useSearch, setUseSearch] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [brainstormLoading, setBrainstormLoading] = useState(false);
  const [brainstormAnswer, setBrainstormAnswer] = useState<{
    text: string;
    sources: GroundingSource[];
  } | null>(null);

  const safeDur = Math.max(1, duration || video?.durationSec || 240);

  const commitTime = (
    key: PrimarySectionKey,
    field: 'startSec' | 'endSec',
    raw: string
  ) => {
    const draftKey = `${key}:${field}`;
    const parsed = parseTimeInput(raw);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    if (parsed === null) return;
    onUpdatePrimaryMarker(key, { [field]: roundTenth(clamp(parsed, 0, safeDur)) });
  };

  const nudge = (key: PrimarySectionKey, field: 'startSec' | 'endSec', delta: number) => {
    if (!video) return;
    const cur = video.markers[key][field];
    onUpdatePrimaryMarker(key, { [field]: roundTenth(clamp(cur + delta, 0, safeDur)) });
  };

  const addExtraMarker = () => {
    if (!video) return;
    const startSec = roundTenth(clamp(currentTime, 0, Math.max(0, safeDur - 0.5)));
    const endSec = roundTenth(Math.min(safeDur, startSec + 15));
    const marker: ExtraMarker = {
      id: uid('ex'),
      kind: extraKind,
      label: extraLabel.trim() || EXTRA_MARKER_META[extraKind].shortLabel,
      startSec,
      endSec,
      note: '',
      showButton: true,
    };
    onUpdateExtraMarkers(
      [...video.extraMarkers, marker].sort((a, b) => a.startSec - b.startSec)
    );
    setExtraLabel('');
  };

  const runGoogleAiSuggest = async () => {
    if (!video) return;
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
            awal: { startSec: video.markers.awal.startSec, endSec: video.markers.awal.endSec },
            reff: { startSec: video.markers.reff.startSec, endSec: video.markers.reff.endSec },
            akhir: { startSec: video.markers.akhir.startSec, endSec: video.markers.akhir.endSec },
          },
          useSearchGrounding: useSearch,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as AiSuggestionSnapshot & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Gagal menganalisis lagu (${res.status}).`);
      }
      onStoreAiSnapshot(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal menghubungi Google AI.');
    } finally {
      setAiLoading(false);
    }
  };

  const runBrainstorm = async (promptOverride?: string) => {
    const q = (promptOverride ?? question).trim();
    if (!q) return;
    setBrainstormLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/brainstorm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          activeTitle: video?.title,
          activeKey: video?.keySignature,
          playlistTitles,
          useSearchGrounding: useSearch,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        answer?: string;
        sources?: GroundingSource[];
        error?: string;
      };
      if (!res.ok || !data.answer) {
        throw new Error(data.error || `Gagal meminta ide Google AI (${res.status}).`);
      }
      setBrainstormAnswer({ text: data.answer, sources: data.sources ?? [] });
      if (!promptOverride) setQuestion('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal menghubungi Google AI.');
    } finally {
      setBrainstormLoading(false);
    }
  };

  return (
    <aside className="flex h-full flex-col rounded-xl border border-white/10 bg-[#12151E]">
      {/* Tab switcher */}
      <div className="border-b border-white/10 p-3.5">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0B0D12] p-1">
          <button
            type="button"
            onClick={() => setTab('markers')}
            className={`rounded-md py-1.5 text-xs font-semibold transition ${
              tab === 'markers'
                ? 'bg-[#1F2433] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Penanda Manual
          </button>
          <button
            type="button"
            onClick={() => setTab('ai')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition ${
              tab === 'ai'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Google AI
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {!video ? (
          <p className="py-10 text-center text-xs text-slate-500">
            Pilih video terlebih dahulu untuk mengatur penanda AWAL, REFF, AKHIR atau meminta saran Google AI.
          </p>
        ) : tab === 'markers' ? (
          <div className="space-y-4">
            {/* Compact key / BPM metadata */}
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={video.keySignature ?? ''}
                onChange={(e) => onUpdateMeta({ keySignature: e.target.value })}
                placeholder="Nada dasar (mis. G)"
                className="rounded-lg border border-white/10 bg-[#0B0D12] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
              <input
                type="text"
                value={video.bpm ?? ''}
                onChange={(e) => onUpdateMeta({ bpm: e.target.value })}
                placeholder="Tempo (mis. 72 BPM)"
                className="rounded-lg border border-white/10 bg-[#0B0D12] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>

            {/* Primary AWAL / REFF / AKHIR precise controls */}
            {PRIMARY_KEYS.map((key) => {
              const meta = PRIMARY_SECTION_META[key];
              const bound = video.markers[key];
              const startKey = `${key}:startSec`;
              const endKey = `${key}:endSec`;

              return (
                <div
                  key={key}
                  className={`rounded-lg border ${meta.borderClass} bg-[#0B0D12]/80 p-3`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ color: meta.color }}
                      className="text-xs font-bold tracking-wider"
                    >
                      {meta.label}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {key === 'reff' && (
                        <button
                          type="button"
                          onClick={onToggleLoopReff}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition ${
                            loopReff
                              ? 'bg-violet-600 text-white'
                              : 'bg-white/10 text-slate-300 hover:bg-white/15'
                          }`}
                        >
                          <Repeat className="h-3 w-3" />
                          Loop
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onJumpTo(bound.startSec, meta.label)}
                        className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        Tes
                      </button>
                    </div>
                  </div>

                  {/* Start & End time inputs with Set + fine nudge */}
                  {(['startSec', 'endSec'] as const).map((field) => {
                    const isStart = field === 'startSec';
                    const dk = isStart ? startKey : endKey;
                    return (
                      <div key={field} className="mt-2 space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="w-10 text-[10px] uppercase text-slate-500">
                            {isStart ? 'Mulai' : 'Akhir'}
                          </span>
                          <input
                            type="text"
                            value={drafts[dk] ?? formatTimePrecise(bound[field])}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [dk]: e.target.value }))
                            }
                            onBlur={(e) => commitTime(key, field, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitTime(key, field, e.currentTarget.value);
                            }}
                            className="w-20 rounded border border-white/12 bg-[#12151E] px-2 py-1 text-center font-mono text-xs text-white tabular-nums focus:border-violet-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePrimaryMarker(key, { [field]: roundTenth(currentTime) })
                            }
                            className="rounded bg-white/10 px-2 py-1 text-[10px] font-semibold text-slate-100 hover:bg-violet-600"
                          >
                            Set
                          </button>
                        </div>
                        <div className="flex items-center justify-end gap-1">
                          {[-1, -0.1, 0.1, 1].map((delta) => (
                            <button
                              key={delta}
                              type="button"
                              onClick={() => nudge(key, field, delta)}
                              className="rounded border border-white/8 bg-[#12151E] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums hover:border-white/20 hover:text-white"
                            >
                              {delta > 0 ? `+${delta}s` : `${delta}s`}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  {/* Short lyric/cue note */}
                  <input
                    type="text"
                    value={bound.note}
                    onChange={(e) => onUpdatePrimaryMarker(key, { note: e.target.value })}
                    placeholder={`Catatan / baris lirik ${meta.label.toLowerCase()}…`}
                    className="mt-2.5 w-full rounded border border-white/10 bg-[#12151E] px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-violet-500 focus:outline-none"
                  />
                </div>
              );
            })}

            {/* Save marked button */}
            <button
              type="button"
              onClick={onSaveMarkedStatus}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <CheckCircle2 className="h-4 w-4" />
              {video.isMarked ? 'Perbarui & Simpan Penanda' : 'Tandai Selesai & Simpan ke DB'}
            </button>

            {/* Extra custom markers (Bait 2, Bridge, Interlude, etc.) */}
            <div className="border-t border-white/10 pt-3.5">
              <div className="mb-2 text-xs font-semibold text-slate-200">
                Penanda Tambahan (Bridge / Bait 2 / Kustom)
              </div>
              <div className="flex flex-wrap gap-1.5">
                <select
                  value={extraKind}
                  onChange={(e) => setExtraKind(e.target.value as ExtraMarkerKind)}
                  className="rounded-lg border border-white/10 bg-[#0B0D12] px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
                >
                  {EXTRA_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {EXTRA_MARKER_META[k].label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={extraLabel}
                  onChange={(e) => setExtraLabel(e.target.value)}
                  placeholder="Label"
                  className="min-w-[80px] flex-1 rounded-lg border border-white/10 bg-[#0B0D12] px-2 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={addExtraMarker}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-600"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Set
                </button>
              </div>

              {video.extraMarkers.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  {video.extraMarkers.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#0B0D12]/80 px-2.5 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpTo(m.startSec, m.label)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div
                          style={{ color: EXTRA_MARKER_META[m.kind].color }}
                          className="truncate font-semibold"
                        >
                          {m.label}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                          {formatTimePrecise(m.startSec)}
                        </div>
                      </button>
                      <label className="flex cursor-pointer items-center gap-1 text-[10px] text-slate-400">
                        <input
                          type="checkbox"
                          checked={m.showButton}
                          onChange={(e) =>
                            onUpdateExtraMarkers(
                              video.extraMarkers.map((x) =>
                                x.id === m.id ? { ...x, showButton: e.target.checked } : x
                              )
                            )
                          }
                          className="accent-violet-500"
                        />
                        Tombol
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateExtraMarkers(video.extraMarkers.filter((x) => x.id !== m.id))
                        }
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* GOOGLE AI TAB */
          <div className="space-y-4">
            <div className="rounded-lg border border-violet-500/30 bg-[#0B0D12] p-3">
              <div className="text-xs font-semibold text-white">
                Saran Cerdas Google AI
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Analisa lagu <span className="text-slate-200">&ldquo;{video.title}&rdquo;</span> untuk mendapat perkiraan nada dasar, tempo, durasi crossfade paling halus, tips WL, ide lagu sambungan, dan estimasi batas AWAL/REFF/AKHIR.
              </p>

              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={useSearch}
                  onChange={(e) => setUseSearch(e.target.checked)}
                  className="accent-violet-500"
                />
                Perkaya dengan Google Search
              </label>

              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void runGoogleAiSuggest()}
                className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {aiLoading ? 'Menganalisis lagu…' : 'Analisa & Saran Penanda AI'}
              </button>
            </div>

            {aiError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {aiError}
              </div>
            )}

            {/* Saved AI suggestion result */}
            {video.aiSuggestion && (
              <div className="space-y-3 rounded-lg border border-white/10 bg-[#0B0D12]/80 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-violet-200">
                  <span className="font-semibold">{video.aiSuggestion.keySignature}</span>
                  <span aria-hidden="true">·</span>
                  <span>{video.aiSuggestion.bpmEstimate}</span>
                  <span aria-hidden="true">·</span>
                  <span>{video.aiSuggestion.mood}</span>
                </div>

                <p className="leading-relaxed text-slate-300">{video.aiSuggestion.summary}</p>

                {video.aiSuggestion.wlTips.length > 0 && (
                  <div>
                    <div className="mb-1 font-semibold text-slate-200">Tips Transisi &amp; WL</div>
                    <ul className="space-y-1 text-[11px] text-slate-400">
                      {video.aiSuggestion.wlTips.map((tip, i) => (
                        <li key={i}>• {tip}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {video.aiSuggestion.medleyIdeas.length > 0 && (
                  <div>
                    <div className="mb-1 font-semibold text-slate-200">Ide Lagu Sambungan (Medley)</div>
                    <ul className="space-y-1 text-[11px] text-slate-400">
                      {video.aiSuggestion.medleyIdeas.map((m, i) => (
                        <li key={i}>• {m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-col gap-1.5 pt-1">
                  {video.aiSuggestion.recommendedMarkers && (
                    <button
                      type="button"
                      onClick={() => onApplyAiSuggestion(video.aiSuggestion!, true, true)}
                      className="rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Terapkan Penanda &amp; Transisi
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onApplyAiSuggestion(video.aiSuggestion!, false, true)}
                    className="rounded-lg border border-white/12 bg-[#181C28] py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                  >
                    Hanya Terapkan Transisi ({video.aiSuggestion.recommendedCrossfadeSec}s / {video.aiSuggestion.recommendedFadeOutSec}s)
                  </button>
                </div>

                {video.aiSuggestion.sources.length > 0 && (
                  <div className="border-t border-white/10 pt-2">
                    <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">
                      Sumber Web
                    </div>
                    <div className="space-y-1">
                      {video.aiSuggestion.sources.map((s) => (
                        <a
                          key={s.url}
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 truncate text-[11px] text-sky-300 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">{s.title}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quick interactive brainstorm */}
            <div className="border-t border-white/10 pt-3.5">
              <div className="mb-2 text-xs font-semibold text-slate-200">
                Tanya Ide Penyempurnaan
              </div>

              <div className="mb-2 flex flex-wrap gap-1.5">
                {[
                  'Saran waktu terbaik ulang Reff',
                  'Urutan playlist ibadah yang mengalir',
                  'Ide transisi halus ke lagu berikut',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={brainstormLoading}
                    onClick={() => void runBrainstorm(preset)}
                    className="rounded-md border border-white/10 bg-[#0B0D12] px-2 py-1 text-[10px] text-slate-300 hover:border-violet-400/50 hover:text-white disabled:opacity-40"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runBrainstorm();
                  }}
                  placeholder="Tanya ide ke Google AI…"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0D12] px-2.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={brainstormLoading || !question.trim()}
                  onClick={() => void runBrainstorm()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>

              {brainstormLoading && (
                <p className="mt-2 text-[11px] text-slate-400">Menyusun jawaban…</p>
              )}

              {brainstormAnswer && !brainstormLoading && (
                <div className="mt-2.5 rounded-lg border border-white/10 bg-[#0B0D12]/80 p-3 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                  {brainstormAnswer.text}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
