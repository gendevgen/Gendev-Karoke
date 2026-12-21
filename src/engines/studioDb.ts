/**
 * Local IndexedDB database for Gendev Karaoke Studio.
 * Stores all marked videos (YouTube & downloaded local files), local video blobs,
 * and worship playlists so everything is saved offline and reusable anytime.
 */

import {
  KaraokeVideoItem,
  PlaylistRecord,
  StudioBackupPayload,
} from '../types/studio';

const DB_NAME = 'gendev-karaoke-studio-v3';
const DB_VERSION = 1;
const STORE_VIDEOS = 'videos';
const STORE_BLOBS = 'media_blobs';
const STORE_PLAYLISTS = 'playlists';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Database lokal (IndexedDB) tidak didukung di perangkat ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_VIDEOS)) {
        db.createObjectStore(STORE_VIDEOS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka database lokal.'));
  });
}

export async function dbListVideos(): Promise<KaraokeVideoItem[]> {
  try {
    const db = await openDb();
    return await new Promise<KaraokeVideoItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_VIDEOS, 'readonly');
      const req = tx.objectStore(STORE_VIDEOS).getAll();
      req.onsuccess = () => {
        const list = (req.result as KaraokeVideoItem[]) ?? [];
        resolve(list.sort((a, b) => b.updatedAt - a.updatedAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function dbSaveVideo(video: KaraokeVideoItem): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_VIDEOS, 'readwrite');
    tx.objectStore(STORE_VIDEOS).put(video);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan video ke database lokal.'));
  });
}

export async function dbDeleteVideo(videoId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_VIDEOS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_VIDEOS).delete(videoId);
    tx.objectStore(STORE_BLOBS).delete(videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menghapus video dari database lokal.'));
  });
}

export async function dbSaveVideoBlob(videoId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).put(blob, videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      if (tx.error?.name === 'QuotaExceededError') {
        reject(
          new Error(
            'Penyimpanan browser penuh. Data penanda tetap disimpan, tapi file video perlu dipilih ulang lain kali.'
          )
        );
        return;
      }
      reject(tx.error ?? new Error('Gagal menyimpan file video lokal.'));
    };
  });
}

export async function dbGetVideoBlob(videoId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(videoId);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function dbListPlaylists(): Promise<PlaylistRecord[]> {
  try {
    const db = await openDb();
    return await new Promise<PlaylistRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readonly');
      const req = tx.objectStore(STORE_PLAYLISTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as PlaylistRecord[]) ?? [];
        resolve(list.sort((a, b) => a.createdAt - b.createdAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function dbSavePlaylist(playlist: PlaylistRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
    tx.objectStore(STORE_PLAYLISTS).put(playlist);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan playlist.'));
  });
}

export async function dbDeletePlaylist(playlistId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
    tx.objectStore(STORE_PLAYLISTS).delete(playlistId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menghapus playlist.'));
  });
}

export function buildBackupJsonBlob(
  videos: KaraokeVideoItem[],
  playlists: PlaylistRecord[]
): Blob {
  const payload: StudioBackupPayload = {
    format: 'gendev-karaoke-studio-backup',
    version: 3,
    exportedAt: new Date().toISOString(),
    videos,
    playlists,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export async function parseBackupJsonFile(
  file: File
): Promise<{ videos: KaraokeVideoItem[]; playlists: PlaylistRecord[] }> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<StudioBackupPayload>;
  if (
    parsed.format !== 'gendev-karaoke-studio-backup' ||
    !Array.isArray(parsed.videos) ||
    !Array.isArray(parsed.playlists)
  ) {
    throw new Error('File backup JSON tidak sesuai format Gendev Karaoke Studio.');
  }
  return {
    videos: parsed.videos,
    playlists: parsed.playlists,
  };
}
