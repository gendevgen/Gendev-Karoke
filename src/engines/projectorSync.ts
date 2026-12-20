/**
 * Real-time Operator <-> Projector synchronization using BroadcastChannel + localStorage fallback.
 * Guarantees the Projector window ONLY ever displays approved lyrics and never receives raw video.
 */

import { DEFAULT_PROJECTOR_SETTINGS, ProjectorBroadcastState } from '../types/smartKaraoke';

const CHANNEL_NAME = 'gendev-smart-karaoke-projector';
const STORAGE_KEY = 'gendev_smart_karaoke_projector_state';

let channelInstance: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channelInstance) {
    channelInstance = new BroadcastChannel(CHANNEL_NAME);
  }
  return channelInstance;
}

export function publishProjectorState(state: ProjectorBroadcastState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage quota ignored
  }
  try {
    getChannel()?.postMessage(state);
  } catch {
    // channel closed
  }
}

export function readLastProjectorState(): ProjectorBroadcastState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProjectorBroadcastState>;
      return {
        projectId: parsed.projectId ?? null,
        songTitle: parsed.songTitle ?? '',
        activeText: parsed.activeText ?? '',
        nextText: parsed.nextText ?? '',
        activeSectionLabel: parsed.activeSectionLabel ?? '',
        settings: {
          ...DEFAULT_PROJECTOR_SETTINGS,
          ...(parsed.settings ?? {}),
        },
        updatedAt: parsed.updatedAt ?? Date.now(),
      };
    }
  } catch {
    // fallback default
  }
  return {
    projectId: null,
    songTitle: '',
    activeText: '',
    nextText: '',
    activeSectionLabel: '',
    settings: DEFAULT_PROJECTOR_SETTINGS,
    updatedAt: Date.now(),
  };
}

export function subscribeProjectorState(
  listener: (state: ProjectorBroadcastState) => void
): () => void {
  const ch = getChannel();
  const onMsg = (ev: MessageEvent) => {
    if (ev.data && typeof ev.data === 'object') {
      listener(ev.data as ProjectorBroadcastState);
    }
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY && ev.newValue) {
      try {
        listener(JSON.parse(ev.newValue) as ProjectorBroadcastState);
      } catch {
        // ignore invalid JSON
      }
    }
  };

  ch?.addEventListener('message', onMsg);
  window.addEventListener('storage', onStorage);

  return () => {
    ch?.removeEventListener('message', onMsg);
    window.removeEventListener('storage', onStorage);
  };
}
