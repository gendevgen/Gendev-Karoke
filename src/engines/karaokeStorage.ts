/**
 * IndexedDB storage for Gendev Karaoke Studio (tracks + local MP4/MP3 blobs).
 */

import { KaraokeTrack } from '../types/karaoke';

const DB_NAME = 'gendev-karaoke-studio-v1';
const DB_VERSION = 1;
const TRACKS_STORE = 'tracks';
const BLOBS_STORE = 'media_blobs';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Penyimpanan lokal browser tidak tersedia.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TRACKS_STORE)) {
        db.createObjectStore(TRACKS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(BLOBS_STORE)) {
        db.createObjectStore(BLOBS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka database lokal.'));
  });
}

export async function listTracks(): Promise<KaraokeTrack[]> {
  try {
    const db = await openDB();
    return await new Promise<KaraokeTrack[]>((resolve, reject) => {
      const tx = db.transaction(TRACKS_STORE, 'readonly');
      const req = tx.objectStore(TRACKS_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result as KaraokeTrack[]) ?? [];
        resolve(rows.sort((a, b) => b.updatedAt - a.updatedAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveTrack(track: KaraokeTrack): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TRACKS_STORE, 'readwrite');
    tx.objectStore(TRACKS_STORE).put(track);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan lagu.'));
  });
}

export async function deleteTrack(trackId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([TRACKS_STORE, BLOBS_STORE], 'readwrite');
    tx.objectStore(TRACKS_STORE).delete(trackId);
    tx.objectStore(BLOBS_STORE).delete(trackId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menghapus lagu.'));
  });
}

export async function saveMediaBlob(trackId: string, blob: Blob): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOBS_STORE, 'readwrite');
    tx.objectStore(BLOBS_STORE).put(blob, trackId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      if (tx.error && tx.error.name === 'QuotaExceededError') {
        reject(new Error('Ruang penyimpanan browser penuh. Hapus lagu lama terlebih dahulu.'));
        return;
      }
      reject(tx.error ?? new Error('Gagal menyimpan file media.'));
    };
  });
}

export async function getMediaBlob(trackId: string): Promise<Blob | null> {
  try {
    const db = await openDB();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(BLOBS_STORE, 'readonly');
      const req = tx.objectStore(BLOBS_STORE).get(trackId);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}
