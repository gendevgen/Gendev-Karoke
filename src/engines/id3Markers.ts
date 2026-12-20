/**
 * Pure TypeScript ID3v2.3 writer & ID3v2.3/2.4 reader for embedding
 * AWAL, REFF, AKHIR, crossfade, and fade-out markers directly inside exported MP3 HD files.
 */

import { EmbeddedMarkerPayload, SyncedLyricLine, parseLrcToSyncedLines, serializeSyncedLinesToLrc } from '../types/karaoke';

const MARKER_DESC = 'GENDEV_MARKERS';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function toSyncsafe(size: number): Uint8Array {
  return new Uint8Array([
    (size >> 21) & 0x7f,
    (size >> 14) & 0x7f,
    (size >> 7) & 0x7f,
    size & 0x7f,
  ]);
}

function fromSyncsafe(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function uint32BE(n: number): Uint8Array {
  return new Uint8Array([
    (n >> 24) & 0xff,
    (n >> 16) & 0xff,
    (n >> 8) & 0xff,
    n & 0xff,
  ]);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function makeTextFrame(frameId: string, value: string): Uint8Array {
  const idBytes = textEncoder.encode(frameId);
  const valBytes = textEncoder.encode(value);
  // Encoding 0x03 = UTF-8 (widely supported in browsers, VLC, Windows, macOS)
  const payloadLen = 1 + valBytes.length;
  const out = new Uint8Array(10 + payloadLen);
  out.set(idBytes, 0);
  out.set(uint32BE(payloadLen), 4);
  out[8] = 0;
  out[9] = 0;
  out[10] = 0x03;
  out.set(valBytes, 11);
  return out;
}

function makeTxxxFrame(description: string, value: string): Uint8Array {
  const idBytes = textEncoder.encode('TXXX');
  const descBytes = textEncoder.encode(description);
  const valBytes = textEncoder.encode(value);
  // 1 byte encoding (0x03 UTF-8) + description + null separator + value
  const payloadLen = 1 + descBytes.length + 1 + valBytes.length;
  const out = new Uint8Array(10 + payloadLen);
  out.set(idBytes, 0);
  out.set(uint32BE(payloadLen), 4);
  out[8] = 0;
  out[9] = 0;
  out[10] = 0x03;
  out.set(descBytes, 11);
  out[11 + descBytes.length] = 0x00;
  out.set(valBytes, 12 + descBytes.length);
  return out;
}

function makeUsltFrame(lyricsText: string): Uint8Array {
  const idBytes = textEncoder.encode('USLT');
  const langBytes = textEncoder.encode('ind'); // ISO-639-2 Indonesian
  const valBytes = textEncoder.encode(lyricsText);
  // 1 byte encoding (0x03 UTF-8) + 3 bytes language + 1 byte empty description null + text
  const payloadLen = 1 + 3 + 1 + valBytes.length;
  const out = new Uint8Array(10 + payloadLen);
  out.set(idBytes, 0);
  out.set(uint32BE(payloadLen), 4);
  out[8] = 0;
  out[9] = 0;
  out[10] = 0x03;
  out.set(langBytes, 11);
  out[14] = 0x00;
  out.set(valBytes, 15);
  return out;
}

function formatUsltLyrics(markers: EmbeddedMarkerPayload): string {
  const blocks: string[] = [];
  const l = markers.lyrics;
  if (l) {
    if (l.awal.trim()) blocks.push(`[AWAL]\n${l.awal.trim()}`);
    if (l.reff.trim()) blocks.push(`[REFF]\n${l.reff.trim()}`);
    if (l.akhir.trim()) blocks.push(`[AKHIR]\n${l.akhir.trim()}`);
  }
  const lrc = serializeSyncedLinesToLrc(markers.syncedLines);
  if (lrc) {
    blocks.push(`[LRC]\n${lrc}`);
  }
  return blocks.join('\n\n');
}

function parseUsltSections(text: string): {
  lyrics?: EmbeddedMarkerPayload['lyrics'];
  syncedLines?: SyncedLyricLine[];
} {
  const clean = text.trim();
  if (!clean) return {};
  const lrcMatch = clean.match(/\[LRC\]\s*([\s\S]*?)$/i);
  const syncedLines = lrcMatch?.[1] ? parseLrcToSyncedLines(lrcMatch[1]) : undefined;
  const mainBody = lrcMatch ? clean.slice(0, lrcMatch.index).trim() : clean;

  const awalMatch = mainBody.match(/\[AWAL\]\s*([\s\S]*?)(?=\[(?:REFF|AKHIR)\]|$)/i);
  const reffMatch = mainBody.match(/\[REFF\]\s*([\s\S]*?)(?=\[(?:AWAL|AKHIR)\]|$)/i);
  const akhirMatch = mainBody.match(/\[AKHIR\]\s*([\s\S]*?)(?=\[(?:AWAL|REFF)\]|$)/i);

  if (awalMatch || reffMatch || akhirMatch) {
    return {
      lyrics: {
        awal: awalMatch?.[1]?.trim() ?? '',
        reff: reffMatch?.[1]?.trim() ?? '',
        akhir: akhirMatch?.[1]?.trim() ?? '',
      },
      syncedLines: syncedLines && syncedLines.length > 0 ? syncedLines : undefined,
    };
  }
  const fallbackLines = parseLrcToSyncedLines(mainBody);
  if (fallbackLines.length > 0) {
    return { syncedLines: fallbackLines };
  }
  return { lyrics: mainBody ? { awal: mainBody, reff: '', akhir: '' } : undefined };
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function writeId3v23Tag(title: string, markers: EmbeddedMarkerPayload): Uint8Array {
  const frameList: Uint8Array[] = [
    makeTextFrame('TIT2', title),
    makeTextFrame('TPE1', 'Gendev Karaoke'),
    makeTxxxFrame(MARKER_DESC, JSON.stringify(markers)),
  ];

  const usltText = formatUsltLyrics(markers);
  if (usltText) {
    frameList.push(makeUsltFrame(usltText));
  }

  const frames = concatBytes(frameList);

  const header = new Uint8Array(10);
  header[0] = 0x49; // 'I'
  header[1] = 0x44; // 'D'
  header[2] = 0x33; // '3'
  header[3] = 0x03; // version 2.3 (UTF-8 payload cleanly read by our parser & modern players)
  header[4] = 0x00;
  header[5] = 0x00;
  header.set(toSyncsafe(frames.length), 6);

  return concatBytes([header, frames]);
}

function decodeTextWithEncoding(encoding: number, bytes: Uint8Array): string {
  if (encoding === 0x03) {
    return textDecoder.decode(bytes);
  }
  if (encoding === 0x01 || encoding === 0x02) {
    try {
      const dec = new TextDecoder(encoding === 0x02 ? 'utf-16be' : 'utf-16');
      return dec.decode(bytes);
    } catch {
      return textDecoder.decode(bytes);
    }
  }
  try {
    return new TextDecoder('iso-8859-1').decode(bytes);
  } catch {
    return textDecoder.decode(bytes);
  }
}

export function readEmbeddedMarkers(
  buffer: ArrayBuffer
): {
  title?: string;
  markers?: EmbeddedMarkerPayload;
  lyrics?: EmbeddedMarkerPayload['lyrics'];
  syncedLines?: SyncedLyricLine[];
} | null {
  try {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 10) return null;
    if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;

    const majorVer = bytes[3];
    const tagSize = fromSyncsafe(bytes, 6);
    const limit = Math.min(bytes.length, 10 + tagSize);

    let offset = 10;
    let title: string | undefined;
    let markers: EmbeddedMarkerPayload | undefined;
    let usltLyrics: EmbeddedMarkerPayload['lyrics'] | undefined;
    let usltSyncedLines: SyncedLyricLine[] | undefined;

    while (offset + 10 <= limit) {
      const id = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );
      if (!/^[A-Z0-9]{4}$/.test(id)) break;

      const frameSize =
        majorVer === 4 ? fromSyncsafe(bytes, offset + 4) : readUint32BE(bytes, offset + 4);
      if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

      const payload = bytes.subarray(offset + 10, offset + 10 + frameSize);

      if (id === 'TIT2' && payload.length > 1) {
        const enc = payload[0];
        title = decodeTextWithEncoding(enc, payload.subarray(1)).replace(/\0+$/, '').trim();
      } else if (id === 'USLT' && payload.length > 5) {
        const enc = payload[0];
        const rest = payload.subarray(4); // skip encoding + 3-byte lang
        const isUtf16 = enc === 0x01 || enc === 0x02;
        let sepIdx = -1;
        if (isUtf16) {
          for (let i = 0; i + 1 < rest.length; i += 2) {
            if (rest[i] === 0 && rest[i + 1] === 0) {
              sepIdx = i;
              break;
            }
          }
        } else {
          sepIdx = rest.indexOf(0);
        }
        const textStart = sepIdx >= 0 ? sepIdx + (isUtf16 ? 2 : 1) : 0;
        const decodedText = decodeTextWithEncoding(enc, rest.subarray(textStart))
          .replace(/\0+$/, '')
          .trim();
        const parsedUslt = parseUsltSections(decodedText);
        usltLyrics = parsedUslt.lyrics;
        usltSyncedLines = parsedUslt.syncedLines;
      } else if (id === 'TXXX' && payload.length > 2) {
        const enc = payload[0];
        const rest = payload.subarray(1);
        const isUtf16 = enc === 0x01 || enc === 0x02;
        let sepIdx = -1;

        if (isUtf16) {
          for (let i = 0; i + 1 < rest.length; i += 2) {
            if (rest[i] === 0 && rest[i + 1] === 0) {
              sepIdx = i;
              break;
            }
          }
        } else {
          sepIdx = rest.indexOf(0);
        }

        if (sepIdx >= 0) {
          const desc = decodeTextWithEncoding(enc, rest.subarray(0, sepIdx)).trim();
          const valStart = sepIdx + (isUtf16 ? 2 : 1);
          const val = decodeTextWithEncoding(enc, rest.subarray(valStart))
            .replace(/\0+$/, '')
            .trim();

          if (desc === MARKER_DESC) {
            const parsed = JSON.parse(val) as Partial<EmbeddedMarkerPayload>;
            if (
              typeof parsed.awal === 'number' &&
              typeof parsed.reff === 'number' &&
              typeof parsed.akhir === 'number'
            ) {
              const parsedLyrics =
                parsed.lyrics &&
                typeof parsed.lyrics === 'object' &&
                (typeof parsed.lyrics.awal === 'string' ||
                  typeof parsed.lyrics.reff === 'string' ||
                  typeof parsed.lyrics.akhir === 'string')
                  ? {
                      awal: String(parsed.lyrics.awal ?? ''),
                      reff: String(parsed.lyrics.reff ?? ''),
                      akhir: String(parsed.lyrics.akhir ?? ''),
                    }
                  : undefined;

              const parsedSynced = Array.isArray(parsed.syncedLines)
                ? parsed.syncedLines
                    .filter(
                      (l): l is SyncedLyricLine =>
                        Boolean(l) &&
                        typeof l.timeSec === 'number' &&
                        Number.isFinite(l.timeSec) &&
                        typeof l.text === 'string' &&
                        Boolean(l.text.trim())
                    )
                    .map((l) => ({ timeSec: Math.max(0, l.timeSec), text: l.text.trim() }))
                    .sort((a, b) => a.timeSec - b.timeSec)
                : undefined;

              const awalVal = Math.max(0, parsed.awal);
              const reffVal = Math.max(0, parsed.reff);
              const akhirVal = Math.max(0, parsed.akhir);
              const endVal =
                typeof parsed.endSec === 'number' ? Math.max(1, parsed.endSec) : akhirVal + 8;
              markers = {
                v: parsed.v === 3 ? 3 : parsed.v === 2 ? 2 : 1,
                title: typeof parsed.title === 'string' ? parsed.title : title || 'Lagu Karaoke',
                awal: awalVal,
                awalEnd:
                  typeof parsed.awalEnd === 'number'
                    ? Math.max(awalVal, parsed.awalEnd)
                    : reffVal,
                reff: reffVal,
                reffEnd:
                  typeof parsed.reffEnd === 'number'
                    ? Math.max(reffVal, parsed.reffEnd)
                    : akhirVal,
                akhir: akhirVal,
                endSec: endVal,
                crossfadeSec:
                  typeof parsed.crossfadeSec === 'number'
                    ? Math.max(0.4, Math.min(3.5, parsed.crossfadeSec))
                    : 1.2,
                fadeOutSec:
                  typeof parsed.fadeOutSec === 'number'
                    ? Math.max(1.0, Math.min(8.0, parsed.fadeOutSec))
                    : 3.5,
                lyrics: parsedLyrics,
                syncedLines: parsedSynced && parsedSynced.length > 0 ? parsedSynced : undefined,
              };
            }
          }
        }
      }

      offset += 10 + frameSize;
    }

    const finalLyrics = markers?.lyrics ?? usltLyrics;
    const finalSynced = markers?.syncedLines ?? usltSyncedLines;
    if (markers && !markers.lyrics && usltLyrics) {
      markers.lyrics = usltLyrics;
    }
    if (markers && !markers.syncedLines && usltSyncedLines) {
      markers.syncedLines = usltSyncedLines;
    }

    if (!title && !markers && !finalLyrics && !finalSynced) return null;
    return { title, markers, lyrics: finalLyrics, syncedLines: finalSynced };
  } catch {
    return null;
  }
}
