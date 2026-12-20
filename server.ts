import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

type FrameInput = {
  timeSec: number;
  dataBase64: string;
};

type EnergyInput = {
  timeSec: number;
  level: number;
};

type GroundingSource = {
  url: string;
  title?: string;
};

type SyncedLineOutput = {
  timeSec: number;
  text: string;
};

type AlignRequestBody = {
  title?: string;
  durationSec?: number;
  audioBase64?: string;
  audioMimeType?: string;
  existingLyrics?: {
    awal?: string;
    reff?: string;
    akhir?: string;
  };
  energyCurve?: EnergyInput[];
  frames?: FrameInput[];
  useSearchGrounding?: boolean;
};

function formatMmSs(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 10) / 10;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '20mb' }));

async function fetchSongStructureGrounding(title: string): Promise<{
  summary: string;
  sources: GroundingSource[];
}> {
  const cleanTitle = title.replace(/\([^)]*\)|\[[^\]]*\]|karaoke|minus\s*one|hd|lirik|lyric|instrumental/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanTitle || cleanTitle.length < 3) {
    return { summary: '', sources: [] };
  }

  try {
    const searchRes = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Cari informasi singkat tentang struktur lagu "${cleanTitle}" (apakah lagu rohani/ibadah, urutan bagian seperti Intro, Bait/Verse, Reff/Chorus, Bridge, Ending, dan tema umumnya). Jangan salin lirik penuh berhak cipta—cukup ringkasan struktur bagian dan petunjuk transisi musik dalam 3-4 kalimat singkat berbahasa Indonesia.`,
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const sources: GroundingSource[] = [];
    const seen = new Set<string>();
    for (const step of searchRes.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                seen.add(ann.url);
                sources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }

    return {
      summary: searchRes.output_text?.trim() ?? '',
      sources: sources.slice(0, 5),
    };
  } catch {
    return { summary: '', sources: [] };
  }
}

app.post('/api/ai/align-markers', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error:
          'Layanan AI Google belum tersedia (GEMINI_API_KEY belum terpasang di Settings > Secrets).',
      });
      return;
    }

    const body = (req.body || {}) as AlignRequestBody;
    const durationSec = Number(body.durationSec);
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 1800) {
      res.status(400).json({ error: 'Durasi audio tidak valid (maksimal 30 menit).' });
      return;
    }

    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const audioMimeType =
      typeof body.audioMimeType === 'string' && body.audioMimeType.startsWith('audio/')
        ? body.audioMimeType
        : 'audio/mpeg';

    if (!audioBase64) {
      res.status(400).json({ error: 'Data audio dari video/MP3 wajib dikirim untuk dianalisis.' });
      return;
    }
    if (audioBase64.length > 12_000_000) {
      res.status(413).json({ error: 'Ukuran cuplikan audio terlalu besar untuk dianalisis.' });
      return;
    }

    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : 'Lagu Karaoke';
    const existingAwal = body.existingLyrics?.awal?.trim() ?? '';
    const existingReff = body.existingLyrics?.reff?.trim() ?? '';
    const existingAkhir = body.existingLyrics?.akhir?.trim() ?? '';
    const hasExisting = Boolean(existingAwal || existingReff || existingAkhir);

    const safeFrames = Array.isArray(body.frames)
      ? body.frames
          .filter(
            (f): f is FrameInput =>
              Boolean(f) &&
              typeof f.timeSec === 'number' &&
              Number.isFinite(f.timeSec) &&
              typeof f.dataBase64 === 'string' &&
              f.dataBase64.length > 0 &&
              f.dataBase64.length < 450_000
          )
          .slice(0, 14)
      : [];

    const safeEnergy = Array.isArray(body.energyCurve)
      ? body.energyCurve
          .filter(
            (e): e is EnergyInput =>
              Boolean(e) &&
              typeof e.timeSec === 'number' &&
              typeof e.level === 'number' &&
              Number.isFinite(e.timeSec) &&
              Number.isFinite(e.level)
          )
          .slice(0, 64)
      : [];

    // Step A: Optional Google Search Grounding for song structure context
    const grounding = body.useSearchGrounding
      ? await fetchSongStructureGrounding(title)
      : { summary: '', sources: [] };

    const energySummary =
      safeEnergy.length > 0
        ? safeEnergy.map((e) => `${formatMmSs(e.timeSec)}:${Math.round(e.level)}`).join(', ')
        : '';

    const promptLines = [
      `Analisis karaoke lagu "${title}" (total durasi: ${durationSec.toFixed(1)} detik / ${formatMmSs(durationSec)}).`,
      'Catatan penting: audio karaoke sering berupa minus-one (tanpa vokal), jadi WAJIB padukan (1) gambar Smart Scene-Change frame layar video jika tersedia, (2) kurva energi instrumen RMS (0-100), dan (3) konteks struktur lagu.',
      '',
      'Tentukan 6 batas waktu menit:detik (satuan detik desimal):',
      '1. awalStart: detik mulai lirik/bagian AWAL (Bait / Verse pertama, melewati intro instrumen kosong jika terlihat di frame/energi).',
      '2. awalEnd: detik berakhirnya bagian AWAL.',
      '3. reffStart: detik mulai bagian REFF (Chorus / puncak energi).',
      '4. reffEnd: detik berakhirnya bagian REFF utama.',
      '5. akhirStart: detik mulai bagian AKHIR (Outro / penutup).',
      `6. akhirEnd: detik berakhirnya lagu / batas akhir potong MP3 (<= ${durationSec.toFixed(1)}).`,
      '',
      'Selain 6 batas di atas, kembalikan pula:',
      '- lyricsAwal, lyricsReff, lyricsAkhir: lirik ringkas masing-masing bagian (pertahankan lirik pengguna jika sudah diisi; jika belum diisi, baca langsung teks lirik yang terlihat di cuplikan layar video!).',
      '- syncedLines: daftar lirik per baris berurutan [{ timeSec, text }] sesuai waktu tampil tiap baris teks di cuplikan layar video atau estimasi tempo bagian lagu agar bisa di-highlight otomatis saat MP3 diputar.',
      '- notes: penjelasan singkat 1-2 kalimat bahasa Indonesia tentang perubahan energi dan lirik yang terdeteksi.',
      '',
      'Urutan wajib: awalStart < awalEnd <= reffStart < reffEnd <= akhirStart < akhirEnd.',
    ];

    if (energySummary) {
      promptLines.push('', `Kurva energi musik RMS per waktu (0=pelan, 100=puncak/full band):\n${energySummary}`);
    }
    if (grounding.summary) {
      promptLines.push('', `Konteks struktur dari pencarian web:\n${grounding.summary}`);
    }
    if (hasExisting) {
      promptLines.push(
        '',
        `[Lirik AWAL dari pengguna]:\n${existingAwal || '(kosong)'}`,
        `[Lirik REFF dari pengguna]:\n${existingReff || '(kosong)'}`,
        `[Lirik AKHIR dari pengguna]:\n${existingAkhir || '(kosong)'}`
      );
    }

    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'audio'; mime_type: string; data: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [
      {
        type: 'audio',
        mime_type: audioMimeType,
        data: audioBase64,
      },
    ];

    if (safeFrames.length > 0) {
      inputBlocks.push({
        type: 'text',
        text: `Hasil Smart Scene-Change Scan (${safeFrames.length} frame saat teks layar video berubah):`,
      });
      for (const frame of safeFrames) {
        inputBlocks.push({
          type: 'text',
          text: `[Frame ${formatMmSs(frame.timeSec)} = ${frame.timeSec.toFixed(1)}s]`,
        });
        inputBlocks.push({
          type: 'image',
          mime_type: 'image/jpeg',
          data: frame.dataBase64,
        });
      }
    }

    inputBlocks.push({
      type: 'text',
      text: promptLines.join('\n'),
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Anda adalah ahli sinkronisasi karaoke video & audio profesional berbahasa Indonesia. Baca teks lirik pada frame layar video secara teliti beserta timestamp-nya, padukan dengan kurva energi musik RMS, dan kembalikan hanya JSON valid sesuai schema.',
      input: inputBlocks,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            awalStart: { type: 'number', description: 'Detik mulai bagian AWAL' },
            awalEnd: { type: 'number', description: 'Detik akhir bagian AWAL' },
            reffStart: { type: 'number', description: 'Detik mulai bagian REFF' },
            reffEnd: { type: 'number', description: 'Detik akhir bagian REFF' },
            akhirStart: { type: 'number', description: 'Detik mulai bagian AKHIR' },
            akhirEnd: { type: 'number', description: 'Detik akhir bagian AKHIR / batas akhir MP3' },
            lyricsAwal: { type: 'string', description: 'Teks lirik bagian AWAL' },
            lyricsReff: { type: 'string', description: 'Teks lirik bagian REFF' },
            lyricsAkhir: { type: 'string', description: 'Teks lirik bagian AKHIR' },
            syncedLines: {
              type: 'array',
              description: 'Daftar baris lirik berurutan dengan waktu tampil dalam detik',
              items: {
                type: 'object',
                properties: {
                  timeSec: { type: 'number', description: 'Detik muncul baris lirik' },
                  text: { type: 'string', description: 'Teks satu baris lirik' },
                },
                required: ['timeSec', 'text'],
              },
            },
            notes: { type: 'string', description: 'Penjelasan singkat hasil analisis bahasa Indonesia' },
          },
          required: [
            'awalStart',
            'awalEnd',
            'reffStart',
            'reffEnd',
            'akhirStart',
            'akhirEnd',
            'lyricsAwal',
            'lyricsReff',
            'lyricsAkhir',
            'syncedLines',
            'notes',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Respons AI kosong. Coba ulangi beberapa saat lagi.' });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({ error: 'Format jawaban AI tidak terbaca. Coba ulangi analisis.' });
      return;
    }

    const awalStart = clampNum(parsed.awalStart, 0, Math.max(0, durationSec - 1), 0);
    const awalEnd = clampNum(
      parsed.awalEnd,
      Math.min(durationSec, awalStart + 0.5),
      durationSec,
      Math.min(durationSec, durationSec * 0.34)
    );
    const reffStart = clampNum(
      parsed.reffStart,
      Math.min(durationSec, Math.max(awalEnd, awalStart + 0.5)),
      Math.max(0, durationSec - 0.5),
      Math.min(durationSec, awalEnd)
    );
    const reffEnd = clampNum(
      parsed.reffEnd,
      Math.min(durationSec, reffStart + 0.5),
      durationSec,
      Math.min(durationSec, durationSec * 0.84)
    );
    const akhirStart = clampNum(
      parsed.akhirStart,
      Math.min(durationSec, Math.max(reffEnd, reffStart + 0.5)),
      Math.max(0, durationSec - 0.2),
      Math.min(durationSec, reffEnd)
    );
    const akhirEnd = clampNum(
      parsed.akhirEnd,
      Math.min(durationSec, akhirStart + 0.5),
      durationSec,
      durationSec
    );

    const syncedLines: SyncedLineOutput[] = Array.isArray(parsed.syncedLines)
      ? parsed.syncedLines
          .filter(
            (l): l is { timeSec?: unknown; text?: unknown } =>
              Boolean(l) && typeof l === 'object'
          )
          .map((l) => ({
            timeSec: clampNum(l.timeSec, 0, durationSec, 0),
            text: typeof l.text === 'string' ? l.text.trim() : '',
          }))
          .filter((l) => l.text.length > 0)
          .sort((a, b) => a.timeSec - b.timeSec)
          .slice(0, 80)
      : [];

    res.json({
      markers: {
        awal: awalStart,
        awalEnd,
        reff: reffStart,
        reffEnd,
        akhir: akhirStart,
        endSec: akhirEnd,
      },
      lyrics: {
        awal: typeof parsed.lyricsAwal === 'string' ? parsed.lyricsAwal.trim() : existingAwal,
        reff: typeof parsed.lyricsReff === 'string' ? parsed.lyricsReff.trim() : existingReff,
        akhir: typeof parsed.lyricsAkhir === 'string' ? parsed.lyricsAkhir.trim() : existingAkhir,
      },
      syncedLines,
      notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
      sources: grounding.sources,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan saat memanggil AI Google.';
    const statusMatch = message.match(/\b(400|403|404|429|500|503)\b/);
    const statusCode = statusMatch ? Number(statusMatch[1]) : 500;
    let userMsg = message;
    if (statusCode === 403 || message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      userMsg = 'Kunci API Gemini belum valid atau tidak aktif. Periksa panel Settings > Secrets.';
    } else if (statusCode === 429 || message.includes('RESOURCE_EXHAUSTED')) {
      userMsg = 'Kuota AI Google sedang penuh (429). Coba lagi sebentar atau periksa Settings > Secrets.';
    }
    res.status(statusCode).json({ error: userMsg });
  }
});

app.post('/api/ai/ocr-frames', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error:
          'OCR Google AI belum tersedia (GEMINI_API_KEY belum terpasang di Settings > Secrets). Gunakan mode Offline Tesseract.js.',
      });
      return;
    }

    const body = (req.body || {}) as { frames?: FrameInput[] };
    const safeFrames = Array.isArray(body.frames)
      ? body.frames
          .filter(
            (f): f is FrameInput =>
              Boolean(f) &&
              typeof f.timeSec === 'number' &&
              Number.isFinite(f.timeSec) &&
              typeof f.dataBase64 === 'string' &&
              f.dataBase64.length > 0 &&
              f.dataBase64.length < 900_000
          )
          .slice(0, 8)
      : [];

    if (safeFrames.length === 0) {
      res.status(400).json({ error: 'Tidak ada frame valid yang dikirim untuk OCR.' });
      return;
    }

    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [
      {
        type: 'text',
        text: [
          `Anda menerima ${safeFrames.length} frame berurutan dari video karaoke MP4 (indeks frame 0 sampai ${safeFrames.length - 1}).`,
          'Bacalah SELURUH teks yang terlihat di SETIAP AREA frame (jangan hanya lirik; baca juga judul, pencipta, nama penyanyi, penanda bagian seperti INTRO/VERSE/REFF/BRIDGE/ENDING, instruksi, watermark, dll). Jangan membuang teks yang kurang jelas.',
          'Kelompokkan tiap baris teks ke salah satu category: "lirik", "judul", "penyanyi", "penanda_bagian", "instruksi", "lainnya".',
          'Berikan bounding box perkiraan ter-normalisasi 0..1 ({ x, y, w, h }) dan nilai confidence 0..100.',
        ].join('\n'),
      },
    ];

    safeFrames.forEach((frame, idx) => {
      inputBlocks.push({
        type: 'text',
        text: `[frameIndex=${idx}, time=${formatMmSs(frame.timeSec)}]`,
      });
      inputBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data: frame.dataBase64,
      });
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Anda adalah mesin OCR presisi tinggi untuk video karaoke Bahasa Indonesia & Inggris. Kembalikan hanya JSON valid sesuai schema tanpa membuang teks non-lirik.',
      input: inputBlocks,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  frameIndex: { type: 'integer' },
                  text: { type: 'string' },
                  category: {
                    type: 'string',
                    enum: ['lirik', 'judul', 'penyanyi', 'penanda_bagian', 'instruksi', 'lainnya'],
                  },
                  confidence: { type: 'number' },
                  bbox: {
                    type: 'object',
                    properties: {
                      x: { type: 'number' },
                      y: { type: 'number' },
                      w: { type: 'number' },
                      h: { type: 'number' },
                    },
                    required: ['x', 'y', 'w', 'h'],
                  },
                },
                required: ['frameIndex', 'text', 'category', 'confidence', 'bbox'],
              },
            },
          },
          required: ['items'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Respons OCR Google AI kosong.' });
      return;
    }

    const parsed = JSON.parse(rawText) as { items?: unknown[] };
    res.json({ items: Array.isArray(parsed.items) ? parsed.items : [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan OCR Google AI.';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Gendev Karaoke server running on http://localhost:${PORT}`);
  });
}

void startServer();
