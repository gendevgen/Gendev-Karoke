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

type GroundingSource = {
  title: string;
  url: string;
};

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '4mb' }));

function clampSec(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 10) / 10;
}

function collectSourcesFromInteraction(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): GroundingSource[] {
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
              seen.add(ann.url);
              out.push({
                title: ann.title || ann.url,
                url: ann.url,
              });
            }
          }
        }
      }
    }
  }
  return out.slice(0, 6);
}

/**
 * Fetches official YouTube video metadata via oEmbed (no API key or CORS issues).
 */
app.get('/api/youtube/info', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl || !/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(rawUrl)) {
    res.status(400).json({ error: 'URL YouTube tidak valid.' });
    return;
  }

  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`;
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
    if (!response.ok) {
      res.status(404).json({ error: 'Info video YouTube tidak ditemukan atau dibatasi.' });
      return;
    }
    const data = (await response.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    res.json({
      title: data.title ?? '',
      author: data.author_name ?? '',
      thumbnailUrl: data.thumbnail_url ?? '',
    });
  } catch {
    res.status(502).json({ error: 'Gagal menghubungi layanan info YouTube.' });
  }
});

/**
 * Google AI Song Structure & Transition Advisor (gemini-helium + Google Search Grounding).
 * Recommends AWAL/REFF/AKHIR marker positions, key signature, BPM, smooth crossfade/fade-out
 * timings, WL worship flow tips, and medley transition ideas.
 */
app.post('/api/ai/suggest-song', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Kecerdasan Google belum aktif (GEMINI_API_KEY belum terpasang di Settings > Secrets).',
      });
      return;
    }

    const body = (req.body || {}) as {
      title?: string;
      artist?: string;
      youtubeUrl?: string;
      durationSec?: number;
      currentMarkers?: {
        awal?: { startSec: number; endSec: number };
        reff?: { startSec: number; endSec: number };
        akhir?: { startSec: number; endSec: number };
      };
      useSearchGrounding?: boolean;
    };

    const title = String(body.title || '').trim().slice(0, 140);
    if (!title) {
      res.status(400).json({ error: 'Judul video wajib diisi agar Google AI dapat menganalisis.' });
      return;
    }
    const durationSec = Number(body.durationSec) > 10 ? Number(body.durationSec) : 240;
    const artist = String(body.artist || '').trim().slice(0, 80);

    // Optional Google Search Grounding for song info, key, BPM, and arrangement notes
    let searchSummary = '';
    let sources: GroundingSource[] = [];
    if (body.useSearchGrounding !== false) {
      try {
        const cleanQuery = title
          .replace(/\([^)]*\)|\[[^\]]*\]|karaoke|minus\s*one|lirik|lyric|instrumental|hd|official/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const searchRes = await ai.interactions.create({
          model: 'gemini-helium',
          input: `Cari informasi struktur lagu, perkiraan nada dasar (key), tempo (BPM), dan nuansa musik untuk lagu "${cleanQuery}" ${artist ? `oleh ${artist}` : ''}. Jangan menyalin lirik penuh berhak cipta. Ringkas dalam 3-4 kalimat bahasa Indonesia.`,
          tools: [{ type: 'google_search' }],
          store: false,
        });
        searchSummary = searchRes.output_text?.trim() ?? '';
        sources = collectSourcesFromInteraction(searchRes);
      } catch {
        // proceed without web grounding if unavailable
      }
    }

    const prompt = [
      `Kamu adalah Music Director & Worship Leader senior untuk aplikasi karaoke/iriringan panggung berbahasa Indonesia.`,
      `Analisis lagu: "${title}"${artist ? ` (${artist})` : ''}`,
      `Durasi video: ${durationSec.toFixed(1)} detik.`,
      body.youtubeUrl ? `Sumber: YouTube (${body.youtubeUrl})` : 'Sumber: File video download lokal',
      body.currentMarkers
        ? `Penanda manual saat ini: AWAL ${body.currentMarkers.awal?.startSec ?? 0}s-${body.currentMarkers.awal?.endSec ?? 0}s, REFF ${body.currentMarkers.reff?.startSec ?? 0}s-${body.currentMarkers.reff?.endSec ?? 0}s, AKHIR ${body.currentMarkers.akhir?.startSec ?? 0}s-${body.currentMarkers.akhir?.endSec ?? durationSec}s.`
        : '',
      searchSummary ? `Referensi pencarian web:\n${searchSummary}` : '',
      '',
      'Berikan saran lengkap dalam JSON valid sesuai schema:',
      `- keySignature: perkiraan nada dasar yang umum (mis. "G Major", "C Major", atau "Sesuaikan vokal").`,
      `- bpmEstimate: perkiraan tempo (mis. "72 BPM (Pelan)" atau "128 BPM (Semangat)").`,
      `- mood: suasana singkat 2-4 kata.`,
      `- summary: ringkasan singkat 2 kalimat tentang struktur dan karakter lagu.`,
      `- wlTips: 3-4 tips praktis untuk operator/WL (kapan tahan/ulang Reff, cara masuk transisi halus).`,
      `- medleyIdeas: 2-3 saran judul lagu sambungan (medley) yang cocok nada & suasananya.`,
      `- recommendedCrossfadeSec: angka 0.5 sampai 2.5 untuk durasi crossfade paling halus.`,
      `- recommendedFadeOutSec: angka 1.5 sampai 6.0 untuk durasi fade out akhir yang lembut.`,
      `- recommendedMarkers: estimasi 6 batas waktu (detik, 0 <= awalStart < awalEnd <= reffStart < reffEnd <= akhirStart < akhirEnd <= ${durationSec.toFixed(1)}) dengan catatan cue singkat 4-8 kata untuk setiap bagian (JANGAN menyalin lirik penuh berhak cipta).`,
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Kembalikan hanya JSON valid berbahasa Indonesia yang ramah, ringkas, dan praktis untuk operator karaoke ibadah & hiburan.',
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            keySignature: { type: 'string' },
            bpmEstimate: { type: 'string' },
            mood: { type: 'string' },
            summary: { type: 'string' },
            wlTips: { type: 'array', items: { type: 'string' } },
            medleyIdeas: { type: 'array', items: { type: 'string' } },
            recommendedCrossfadeSec: { type: 'number' },
            recommendedFadeOutSec: { type: 'number' },
            recommendedMarkers: {
              type: 'object',
              properties: {
                awalStart: { type: 'number' },
                awalEnd: { type: 'number' },
                awalNote: { type: 'string' },
                reffStart: { type: 'number' },
                reffEnd: { type: 'number' },
                reffNote: { type: 'string' },
                akhirStart: { type: 'number' },
                akhirEnd: { type: 'number' },
                akhirNote: { type: 'string' },
              },
              required: [
                'awalStart',
                'awalEnd',
                'awalNote',
                'reffStart',
                'reffEnd',
                'reffNote',
                'akhirStart',
                'akhirEnd',
                'akhirNote',
              ],
            },
          },
          required: [
            'keySignature',
            'bpmEstimate',
            'mood',
            'summary',
            'wlTips',
            'medleyIdeas',
            'recommendedCrossfadeSec',
            'recommendedFadeOutSec',
            'recommendedMarkers',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Respons Google AI kosong.' });
      return;
    }

    const p = JSON.parse(raw) as {
      keySignature?: string;
      bpmEstimate?: string;
      mood?: string;
      summary?: string;
      wlTips?: string[];
      medleyIdeas?: string[];
      recommendedCrossfadeSec?: number;
      recommendedFadeOutSec?: number;
      recommendedMarkers?: {
        awalStart?: number;
        awalEnd?: number;
        awalNote?: string;
        reffStart?: number;
        reffEnd?: number;
        reffNote?: string;
        akhirStart?: number;
        akhirEnd?: number;
        akhirNote?: string;
      };
    };

    const rm = p.recommendedMarkers ?? {};
    const awalStart = clampSec(rm.awalStart, 0, Math.max(0, durationSec - 2), 0);
    const awalEnd = clampSec(rm.awalEnd, awalStart + 1, durationSec, Math.round(durationSec * 0.34));
    const reffStart = clampSec(rm.reffStart, awalEnd, Math.max(0, durationSec - 1), awalEnd);
    const reffEnd = clampSec(rm.reffEnd, reffStart + 1, durationSec, Math.round(durationSec * 0.78));
    const akhirStart = clampSec(rm.akhirStart, reffEnd, Math.max(0, durationSec - 0.5), reffEnd);
    const akhirEnd = clampSec(rm.akhirEnd, akhirStart + 0.5, durationSec, durationSec);

    res.json({
      keySignature: String(p.keySignature || 'Sesuaikan'),
      bpmEstimate: String(p.bpmEstimate || 'Sedang'),
      mood: String(p.mood || 'Hangat'),
      summary: String(p.summary || ''),
      wlTips: Array.isArray(p.wlTips) ? p.wlTips.slice(0, 5).map(String) : [],
      medleyIdeas: Array.isArray(p.medleyIdeas) ? p.medleyIdeas.slice(0, 4).map(String) : [],
      recommendedCrossfadeSec: clampSec(p.recommendedCrossfadeSec, 0.4, 3.0, 1.2),
      recommendedFadeOutSec: clampSec(p.recommendedFadeOutSec, 1.0, 7.0, 3.5),
      recommendedMarkers: {
        awal: { startSec: awalStart, endSec: awalEnd, note: String(rm.awalNote || 'Masuk bait awal') },
        reff: { startSec: reffStart, endSec: reffEnd, note: String(rm.reffNote || 'Puncak reff / ulangi bila perlu') },
        akhir: { startSec: akhirStart, endSec: akhirEnd, note: String(rm.akhirNote || 'Penutup halus / fade out') },
      },
      sources,
      updatedAt: Date.now(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi Google AI.';
    res.status(500).json({ error: msg });
  }
});

/**
 * Interactive Google AI brainstorm assistant for Worship flow, playlist ordering,
 * smooth transitions, and karaoke YouTube search keyword ideas.
 */
app.post('/api/ai/brainstorm', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Kecerdasan Google belum aktif (GEMINI_API_KEY belum terpasang di Settings > Secrets).',
      });
      return;
    }

    const body = (req.body || {}) as {
      question?: string;
      activeTitle?: string;
      activeKey?: string;
      playlistTitles?: string[];
      useSearchGrounding?: boolean;
    };

    const question = String(body.question || '').trim().slice(0, 500);
    if (!question) {
      res.status(400).json({ error: 'Tuliskan pertanyaan atau ide yang ingin dicari.' });
      return;
    }

    const contextLines = [
      body.activeTitle ? `Video aktif: "${body.activeTitle}"${body.activeKey ? ` (nada dasar: ${body.activeKey})` : ''}` : '',
      Array.isArray(body.playlistTitles) && body.playlistTitles.length > 0
        ? `Playlist saat ini: ${body.playlistTitles.slice(0, 12).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Kamu adalah asisten kreatif karaoke & musik ibadah berbahasa Indonesia. Jawab ringkas, terstruktur, praktis, tanpa basa-basi panjang dan tanpa menyalin lirik penuh berhak cipta.',
      input: `${contextLines ? `${contextLines}\n\n` : ''}Pertanyaan operator: ${question}`,
      tools: body.useSearchGrounding ? [{ type: 'google_search' }] : undefined,
      store: false,
    });

    const answer = interaction.output_text?.trim();
    if (!answer) {
      res.status(502).json({ error: 'Respons Google AI kosong.' });
      return;
    }

    res.json({
      answer,
      sources: collectSourcesFromInteraction(interaction),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi Google AI.';
    res.status(500).json({ error: msg });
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
    console.log(`Gendev Karaoke Studio server running on http://localhost:${PORT}`);
  });
}

void startServer();
