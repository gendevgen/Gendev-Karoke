import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Merge,
  Play,
  Plus,
  ScanText,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  OCR_CATEGORY_LABELS,
  OcrCategory,
  OcrEntry,
  clamp,
  formatTimePrecise,
  parseTime,
  roundTenth,
  uid,
} from '../types/smartKaraoke';
import { OcrProgress } from '../engines/ocrPipeline';

interface OcrTimelineEditorProps {
  entries: OcrEntry[];
  duration: number;
  currentTime: number;
  hasVideo: boolean;
  ocrRunning: boolean;
  ocrProgress: OcrProgress | null;
  ocrError: string | null;
  ocrEngine: 'tesseract' | 'gemini';
  lightweightCpu: boolean;
  onChangeEngine: (engine: 'tesseract' | 'gemini') => void;
  onToggleLightweightCpu: (val: boolean) => void;
  onStartOcr: () => void;
  onCancelOcr: () => void;
  onUpdateEntries: (entries: OcrEntry[]) => void;
  onSeek: (sec: number) => void;
  onRebuildRecommendations: () => void;
}

const ALL_CATEGORIES: OcrCategory[] = [
  'lirik',
  'judul',
  'penyanyi',
  'penanda_bagian',
  'instruksi',
  'lainnya',
];

export const OcrTimelineEditor: React.FC<OcrTimelineEditorProps> = ({
  entries,
  duration,
  currentTime,
  hasVideo,
  ocrRunning,
  ocrProgress,
  ocrError,
  ocrEngine,
  lightweightCpu,
  onChangeEngine,
  onToggleLightweightCpu,
  onStartOcr,
  onCancelOcr,
  onUpdateEntries,
  onSeek,
  onRebuildRecommendations,
}) => {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<OcrCategory | 'all'>('all');
  const [onlyLowConf, setOnlyLowConf] = useState(false);
  const [onlyApproved, setOnlyApproved] = useState(false);
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});

  const sortedEntries = useMemo(
    () => [...entries].sort((a, b) => a.startSec - b.startSec),
    [entries]
  );

  const counts = useMemo(() => {
    const low = entries.filter((e) => e.confidence < 65).length;
    const approved = entries.filter((e) => e.approvedAsLyric).length;
    return { total: entries.length, low, approved };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedEntries.filter((e) => {
      if (catFilter !== 'all' && e.category !== catFilter) return false;
      if (onlyLowConf && e.confidence >= 65) return false;
      if (onlyApproved && !e.approvedAsLyric) return false;
      if (q && !e.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sortedEntries, search, catFilter, onlyLowConf, onlyApproved]);

  const patchEntry = (id: string, patch: Partial<OcrEntry>) => {
    onUpdateEntries(entries.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const deleteEntry = (id: string) => {
    onUpdateEntries(entries.filter((e) => e.id !== id));
  };

  const addManualEntry = () => {
    const start = roundTenth(clamp(currentTime, 0, Math.max(0, duration - 0.5)));
    const end = roundTenth(Math.min(duration || start + 4, start + 3.5));
    const entry: OcrEntry = {
      id: uid('ocr'),
      text: 'Tulis baris lirik di sini',
      startSec: start,
      endSec: end,
      bbox: { x: 0.1, y: 0.35, w: 0.8, h: 0.2 },
      confidence: 100,
      category: 'lirik',
      approvedAsLyric: true,
      engine: 'manual',
      needsReview: false,
    };
    onUpdateEntries([...entries, entry].sort((a, b) => a.startSec - b.startSec));
  };

  const mergeWithNext = (id: string) => {
    const idx = sortedEntries.findIndex((e) => e.id === id);
    if (idx < 0 || idx >= sortedEntries.length - 1) return;
    const cur = sortedEntries[idx];
    const next = sortedEntries[idx + 1];
    const merged: OcrEntry = {
      ...cur,
      text: `${cur.text.trim()} ${next.text.trim()}`.trim(),
      endSec: Math.max(cur.endSec, next.endSec),
      confidence: Math.min(cur.confidence, next.confidence),
      approvedAsLyric: cur.approvedAsLyric || next.approvedAsLyric,
      needsReview: cur.needsReview || next.needsReview,
    };
    const nextList = sortedEntries
      .filter((e) => e.id !== cur.id && e.id !== next.id)
      .concat(merged)
      .sort((a, b) => a.startSec - b.startSec);
    onUpdateEntries(nextList);
  };

  const splitEntry = (id: string) => {
    const target = sortedEntries.find((e) => e.id === id);
    if (!target) return;
    const words = target.text.trim().split(/\s+/);
    let leftText = target.text.trim();
    let rightText = target.text.trim();
    if (words.length >= 2) {
      const mid = Math.ceil(words.length / 2);
      leftText = words.slice(0, mid).join(' ');
      rightText = words.slice(mid).join(' ');
    }
    const midSec = roundTenth((target.startSec + target.endSec) / 2);
    const left: OcrEntry = { ...target, text: leftText, endSec: Math.max(target.startSec + 0.4, midSec) };
    const right: OcrEntry = {
      ...target,
      id: uid('ocr'),
      text: rightText,
      startSec: Math.min(target.endSec - 0.3, midSec),
    };
    const nextList = sortedEntries
      .filter((e) => e.id !== id)
      .concat(left, right)
      .sort((a, b) => a.startSec - b.startSec);
    onUpdateEntries(nextList);
  };

  const commitTime = (id: string, field: 'startSec' | 'endSec', raw: string) => {
    const draftKey = `${id}:${field}`;
    const parsed = parseTime(raw);
    setTimeDrafts((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    if (parsed === null) return;
    const target = entries.find((e) => e.id === id);
    if (!target) return;
    const clamped = roundTenth(clamp(parsed, 0, Math.max(0.5, duration || parsed + 1)));
    if (field === 'startSec') {
      patchEntry(id, {
        startSec: clamped,
        endSec: Math.max(target.endSec, roundTenth(clamped + 0.5)),
      });
    } else {
      patchEntry(id, {
        endSec: Math.max(roundTenth(target.startSec + 0.3), clamped),
      });
    }
  };

  const approveAllLyrics = () => {
    onUpdateEntries(
      entries.map((e) => (e.category === 'lirik' ? { ...e, approvedAsLyric: true } : e))
    );
  };

  return (
    <div className="space-y-4">
      {/* Control panel: OCR engine + Run full video OCR */}
      <div className="rounded-xl border border-white/10 bg-[#12151E] p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <ScanText className="h-4 w-4 text-violet-400" />
              Full Video OCR &amp; Editor Timeline
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Seluruh area frame dipindai adaptif dan semua teks tetap tersimpan. Hanya baris yang dicentang{' '}
              <span className="font-medium text-emerald-300">Lirik Proyektor</span> yang tampil di layar jemaat.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Engine switch */}
            <div className="inline-flex rounded-lg border border-white/10 bg-[#0E1118] p-0.5">
              <button
                type="button"
                disabled={ocrRunning}
                onClick={() => onChangeEngine('tesseract')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  ocrEngine === 'tesseract'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                Offline Tesseract.js (ind)
              </button>
              <button
                type="button"
                disabled={ocrRunning}
                onClick={() => onChangeEngine('gemini')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  ocrEngine === 'gemini'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Google AI Vision
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={lightweightCpu}
                disabled={ocrRunning}
                onChange={(e) => onToggleLightweightCpu(e.target.checked)}
                className="accent-violet-500"
              />
              Hemat CPU/RAM
            </label>

            {ocrRunning ? (
              <button
                type="button"
                onClick={onCancelOcr}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Batal OCR
              </button>
            ) : (
              <button
                type="button"
                disabled={!hasVideo}
                onClick={onStartOcr}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ScanText className="h-3.5 w-3.5" />
                Mulai Full Video OCR
              </button>
            )}
          </div>
        </div>

        {/* Real progress bar */}
        {(ocrRunning || ocrProgress) && (
          <div className="mt-3 rounded-lg border border-white/10 bg-[#0E1118] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-200">{ocrProgress?.message || 'Menyiapkan pemindaian frame…'}</span>
              <span className="font-mono font-semibold text-violet-300 tabular-nums">
                {ocrProgress?.percent ?? 0}%
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                style={{ width: `${clamp(ocrProgress?.percent ?? 0, 0, 100)}%` }}
                className="h-full rounded-full bg-violet-500 transition-all duration-200"
              />
            </div>
          </div>
        )}

        {ocrError && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{ocrError}</span>
          </div>
        )}
      </div>

      {/* Filters & actions */}
      <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#12151E] p-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari teks OCR…"
              className="w-44 rounded-lg border border-white/10 bg-[#0E1118] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
            />
          </div>

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as OcrCategory | 'all')}
            className="rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
          >
            <option value="all">Semua kategori ({counts.total})</option>
            {ALL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {OCR_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setOnlyLowConf((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              onlyLowConf
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                : 'border-white/10 bg-[#0E1118] text-slate-300 hover:text-white'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Confidence &lt;65% ({counts.low})
          </button>

          <button
            type="button"
            onClick={() => setOnlyApproved((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              onlyApproved
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                : 'border-white/10 bg-[#0E1118] text-slate-300 hover:text-white'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Disetujui ({counts.approved})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={approveAllLyrics}
            disabled={entries.length === 0}
            className="rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-slate-200 hover:border-emerald-400/40 hover:text-emerald-200 disabled:opacity-40"
          >
            Setujui Semua Lirik
          </button>
          <button
            type="button"
            onClick={onRebuildRecommendations}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-slate-200 hover:border-violet-400/40 hover:text-violet-200 disabled:opacity-40"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Perbarui Saran Bagian
          </button>
          <button
            type="button"
            onClick={addManualEntry}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Baris Manual
          </button>
        </div>
      </div>

      {/* OCR rows */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#12151E]/60 px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-300">
            {entries.length === 0
              ? 'Belum ada hasil OCR pada proyek ini.'
              : 'Tidak ada baris yang cocok dengan filter aktif.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {hasVideo
              ? 'Klik "Mulai Full Video OCR" untuk mengekstrak seluruh teks dari video, atau tambah baris manual.'
              : 'Buka video karaoke MP4/WebM terlebih dahulu, atau gunakan tombol "Tambah Baris Manual".'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((entry, idx) => {
            const isNow = currentTime >= entry.startSec - 0.1 && currentTime <= entry.endSec + 0.15;
            const lowConf = entry.confidence < 65;
            const startKey = `${entry.id}:startSec`;
            const endKey = `${entry.id}:endSec`;

            return (
              <div
                key={entry.id}
                className={`rounded-xl border p-3 transition ${
                  isNow
                    ? 'border-violet-500/70 bg-violet-500/[0.08]'
                    : lowConf
                      ? 'border-amber-500/35 bg-[#12151E]'
                      : 'border-white/10 bg-[#12151E]'
                }`}
              >
                <div className="flex flex-col gap-3 lg:flex-row">
                  {/* Reference frame thumbnail with bbox overlay */}
                  <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0B0D12]">
                    {entry.frameDataUrl ? (
                      <>
                        <img
                          src={entry.frameDataUrl}
                          alt={`Frame ${formatTimePrecise(entry.startSec)}`}
                          className="h-full w-full object-cover"
                        />
                        <div
                          style={{
                            left: `${entry.bbox.x * 100}%`,
                            top: `${entry.bbox.y * 100}%`,
                            width: `${entry.bbox.w * 100}%`,
                            height: `${entry.bbox.h * 100}%`,
                          }}
                          className="pointer-events-none absolute border border-emerald-400 bg-emerald-400/15"
                        />
                      </>
                    ) : (
                      <div className="flex h-full items-center justify-center text-[11px] text-slate-500">
                        {entry.engine === 'manual' ? 'Manual' : 'Tanpa frame'}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onSeek(entry.startSec)}
                      title="Loncat audio ke baris ini"
                      className="absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded bg-black/75 text-white hover:bg-violet-600"
                    >
                      <Play className="h-3 w-3 fill-current" />
                    </button>
                  </div>

                  {/* Main controls */}
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-col gap-2 md:flex-row md:items-center">
                      <input
                        type="text"
                        value={entry.text}
                        onChange={(e) => patchEntry(entry.id, { text: e.target.value, needsReview: false })}
                        className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0E1118] px-3 py-1.5 text-sm font-medium text-white focus:border-violet-500 focus:outline-none"
                      />

                      <select
                        value={entry.category}
                        onChange={(e) => {
                          const category = e.target.value as OcrCategory;
                          patchEntry(entry.id, {
                            category,
                            approvedAsLyric: category === 'lirik' ? entry.approvedAsLyric : false,
                          });
                        }}
                        className="rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
                      >
                        {ALL_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {OCR_CATEGORY_LABELS[c]}
                          </option>
                        ))}
                      </select>

                      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#0E1118] px-2.5 py-1.5 text-xs font-medium text-slate-200">
                        <input
                          type="checkbox"
                          checked={entry.approvedAsLyric}
                          onChange={(e) =>
                            patchEntry(entry.id, {
                              approvedAsLyric: e.target.checked,
                              category: e.target.checked ? 'lirik' : entry.category,
                            })
                          }
                          className="accent-emerald-500"
                        />
                        <span className={entry.approvedAsLyric ? 'text-emerald-300' : 'text-slate-400'}>
                          Lirik Proyektor
                        </span>
                      </label>
                    </div>

                    {/* Timestamps + confidence + row tools */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0E1118] px-1.5 py-1">
                          <span className="text-[10px] uppercase text-slate-500">Mulai</span>
                          <input
                            type="text"
                            value={timeDrafts[startKey] ?? formatTimePrecise(entry.startSec)}
                            onChange={(e) =>
                              setTimeDrafts((prev) => ({ ...prev, [startKey]: e.target.value }))
                            }
                            onBlur={(e) => commitTime(entry.id, 'startSec', e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitTime(entry.id, 'startSec', e.currentTarget.value);
                            }}
                            className="w-16 bg-transparent font-mono text-xs text-white tabular-nums focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              patchEntry(entry.id, {
                                startSec: roundTenth(currentTime),
                                endSec: Math.max(entry.endSec, roundTenth(currentTime + 0.6)),
                              })
                            }
                            className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-violet-600"
                          >
                            Set
                          </button>
                        </div>

                        <div className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0E1118] px-1.5 py-1">
                          <span className="text-[10px] uppercase text-slate-500">Akhir</span>
                          <input
                            type="text"
                            value={timeDrafts[endKey] ?? formatTimePrecise(entry.endSec)}
                            onChange={(e) =>
                              setTimeDrafts((prev) => ({ ...prev, [endKey]: e.target.value }))
                            }
                            onBlur={(e) => commitTime(entry.id, 'endSec', e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitTime(entry.id, 'endSec', e.currentTarget.value);
                            }}
                            className="w-16 bg-transparent font-mono text-xs text-white tabular-nums focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              patchEntry(entry.id, {
                                endSec: Math.max(roundTenth(entry.startSec + 0.3), roundTenth(currentTime)),
                              })
                            }
                            className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-violet-600"
                          >
                            Set
                          </button>
                        </div>

                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                            lowConf
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-white/5 text-slate-400'
                          }`}
                        >
                          {lowConf && <AlertTriangle className="h-3 w-3" />}
                          {entry.confidence}% · {entry.engine}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSeek(entry.startSec)}
                          className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white"
                        >
                          Loncat Audio
                        </button>
                        <button
                          type="button"
                          onClick={() => splitEntry(entry.id)}
                          title="Pisah baris menjadi dua"
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white"
                        >
                          <Scissors className="h-3 w-3" />
                          Pisah
                        </button>
                        <button
                          type="button"
                          disabled={idx >= filtered.length - 1}
                          onClick={() => mergeWithNext(entry.id)}
                          title="Gabung dengan baris berikutnya"
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-35"
                        >
                          <Merge className="h-3 w-3" />
                          Gabung
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteEntry(entry.id)}
                          title="Hapus baris"
                          className="rounded-md border border-white/10 p-1 text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
