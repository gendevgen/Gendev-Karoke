/**
 * IndexedDB storage for Gendev Smart Karaoke projects + media blobs,
 * plus JSON backup export & restore so songs reopen instantly without re-running OCR.
 */

import { SmartKaraokeProject } from '../types/smartKaraoke';

const DB_NAME = 'gendev-smart-karaoke-v2';
const DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const BLOBS_STORE = 'media_blobs';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Penyimpanan lokal tidak tersedia pada browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(BLOBS_STORE)) {
        db.createObjectStore(BLOBS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka database proyek lokal.'));
  });
}

export async function listProjects(): Promise<SmartKaraokeProject[]> {
  try {
    const db = await openDB();
    return await new Promise<SmartKaraokeProject[]>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(PROJECTS_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result as SmartKaraokeProject[]) ?? [];
        resolve(rows.sort((a, b) => b.updatedAt - a.updatedAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveProject(project: SmartKaraokeProject): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readwrite');
    tx.objectStore(PROJECTS_STORE).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan proyek lagu.'));
  });
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PROJECTS_STORE, BLOBS_STORE], 'readwrite');
    tx.objectStore(PROJECTS_STORE).delete(projectId);
    tx.objectStore(BLOBS_STORE).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Gagal menghapus proyek lagu.'));
  });
}

export async function saveProjectBlob(projectId: string, blob: Blob): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOBS_STORE, 'readwrite');
    tx.objectStore(BLOBS_STORE).put(blob, projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      if (tx.error && tx.error.name === 'QuotaExceededError') {
        reject(new Error('Ruang penyimpanan penuh. Hapus proyek lama terlebih dahulu.'));
        return;
      }
      reject(tx.error ?? new Error('Gagal menyimpan file media lokal.'));
    };
  });
}

export async function getProjectBlob(projectId: string): Promise<Blob | null> {
  try {
    const db = await openDB();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(BLOBS_STORE, 'readonly');
      const req = tx.objectStore(BLOBS_STORE).get(projectId);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export function exportProjectToJson(project: SmartKaraokeProject): Blob {
  // Strip bulky base64 thumbnails? Keep them compact optionally — full backup includes everything!
  const payload = {
    format: 'gendev-smart-karaoke-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    project,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export async function parseProjectBackupJson(file: File): Promise<SmartKaraokeProject> {
  const text = await file.text();
  const parsed = JSON.parse(text) as {
    format?: string;
    project?: Partial<SmartKaraokeProject>;
  };
  const proj = parsed.format === 'gendev-smart-karaoke-backup' && parsed.project
    ? parsed.project
    : (parsed as unknown as Partial<SmartKaraokeProject>);

  if (!proj || typeof proj.title !== 'string' || !Array.isArray(proj.ocrEntries)) {
    throw new Error('File JSON backup tidak sesuai format Gendev Smart Karaoke.');
  }

  return {
    id: proj.id || `proj-${Date.now().toString(36)}`,
    title: proj.title,
    meta: proj.meta ?? {
      fileName: `${proj.title}.mp4`,
      fileSize: 0,
      duration: 60,
      width: 0,
      height: 0,
      fpsEstimate: 0,
      hasAudio: true,
      sampleRate: 44100,
      channels: 2,
      sourceType: 'video',
    },
    ocrEntries: proj.ocrEntries,
    markers: Array.isArray(proj.markers) ? proj.markers : [],
    recommendations: Array.isArray(proj.recommendations) ? proj.recommendations : [],
    loop: proj.loop ?? null,
    projector: proj.projector ?? {
      theme: 'worship_dark',
      fontSizePx: 54,
      showSectionLabel: true,
      showNextLine: true,
      textAlign: 'center',
      blackout: false,
    },
    crossfadeSec: typeof proj.crossfadeSec === 'number' ? proj.crossfadeSec : 0.9,
    fadeOutSec: typeof proj.fadeOutSec === 'number' ? proj.fadeOutSec : 3.5,
    ocrCompletedAt: proj.ocrCompletedAt,
    ocrEngineUsed: proj.ocrEngineUsed,
    createdAt: proj.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}
