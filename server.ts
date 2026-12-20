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
  frames?: FrameInput[];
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
app.use(express.json({ limit: '16mb' }));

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
              f.dataBase64.length < 400_000
          )
          .slice(0, 10)
      : [];

    const promptLines = [
      `Analisis audio lagu karaoke berikut (judul: "${title}", total durasi: ${durationSec.toFixed(1)} detik / ${formatMmSs(durationSec)}).`,
      'Tugasmu adalah menentukan 6 batas waktu menit:detik (dalam satuan detik desimal, mis. 18.5) yang paling akurat untuk aplikasi karaoke ibadah:',
      '1. awalStart: detik ketika lirik / nyanyian bagian AWAL (Bait / Verse pertama) benar-benar mulai dinyanyikan (setelah intro musik jika ada).',
      '2. awalEnd: detik ketika bagian AWAL selesai sebelum masuk Reff/Chorus.',
      '3. reffStart: detik ketika bagian REFF (Chorus / puncak lagu) mulai dinyanyikan.',
      '4. reffEnd: detik ketika bagian REFF utama berakhir.',
      '5. akhirStart: detik ketika bagian AKHIR (Ending / Outro / pengulangan penutup) mulai.',
      `6. akhirEnd: detik ketika lagu benar-benar selesai / mulai fade out akhir (tidak boleh melebihi ${durationSec.toFixed(1)}).`,
      '',
      'Aturan penting:',
      '- Semua nilai harus berada di antara 0 dan total durasi.',
      '- Pastikan urutan logis: awalStart < awalEnd <= reffStart < reffEnd <= akhirStart < akhirEnd.',
      safeFrames.length > 0
        ? '- Gunakan gambar cuplikan layar video karaoke yang dilampirkan beserta label waktunya untuk membaca teks lirik di layar dan memastikan perpindahan bagian lebih akurat.'
        : '- Dengarkan perubahan aransemen musik, energi instrumen, drum/strings, dan vokal untuk menentukan pergantian AWAL, REFF, dan AKHIR.',
      hasExisting
        ? '- Pengguna sudah menuliskan sebagian/seluruh lirik di bawah. Pertahankan teks lirik pengguna dan sesuaikan penempatannya ke bagian AWAL, REFF, dan AKHIR secara tepat:'
        : '- Jika lirik terdengar atau terlihat di cuplikan layar video, tuliskan lirik ringkas yang akurat untuk masing-masing bagian AWAL, REFF, dan AKHIR (jika instrumental murni tanpa teks terlihat, biarkan string kosong atau tulis petunjuk singkat seperti "(Instrumental)").',
    ];

    if (hasExisting) {
      promptLines.push(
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
        text: 'Cuplikan frame video karaoke beserta waktu tampilnya:',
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
        'Anda adalah ahli sinkronisasi audio dan lirik karaoke profesional berbahasa Indonesia. Kembalikan hanya JSON valid sesuai schema yang diminta. Berikan estimasi detik seakurat mungkin berdasarkan audio dan cuplikan layar video.',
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
            lyricsAwal: { type: 'string', description: 'Lirik bagian AWAL sesuai audio/video' },
            lyricsReff: { type: 'string', description: 'Lirik bagian REFF sesuai audio/video' },
            lyricsAkhir: { type: 'string', description: 'Lirik bagian AKHIR sesuai audio/video' },
            notes: { type: 'string', description: 'Penjelasan singkat 1 kalimat bahasa Indonesia hasil deteksi' },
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
      notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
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
