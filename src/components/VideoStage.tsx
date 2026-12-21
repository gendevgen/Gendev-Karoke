import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Film, Youtube } from 'lucide-react';
import { KaraokeVideoItem, PlayerStatus, clamp } from '../types/studio';
import {
  YTPlayerInstance,
  describeYouTubeError,
  loadYouTubeIframeApi,
} from '../engines/youtubeLoader';

export interface VideoStageHandle {
  play: () => void;
  pause: () => void;
  stop: () => void;
  seek: (sec: number) => void;
  smoothJump: (sec: number, label: string) => void;
  fadeOut: () => void;
  getCurrentTime: () => number;
}

interface VideoStageProps {
  video: KaraokeVideoItem | null;
  localUrl: string | null;
  volume: number; // 0..1
  loopReff: boolean;
  skipRepeats?: boolean;
  loopTarget: { label: string; startSec: number; endSec: number } | null;
  onStatusChange: (status: PlayerStatus) => void;
  onDurationDetected: (videoId: string, durationSec: number) => void;
  onEnded: () => void;
}

export const VideoStage = forwardRef<VideoStageHandle, VideoStageProps>(
  (
    {
      video,
      localUrl,
      volume,
      loopReff,
      skipRepeats = false,
      loopTarget,
      onStatusChange,
      onDurationDetected,
      onEnded,
    },
    ref
  ) => {
    // Dual-deck local video refs
    const deckARef = useRef<HTMLVideoElement | null>(null);
    const deckBRef = useRef<HTMLVideoElement | null>(null);
    const activeDeckRef = useRef<'A' | 'B'>('A');
    const [deckOpacity, setDeckOpacity] = useState<{ A: number; B: number }>({ A: 1, B: 0 });
    const [transitionLabel, setTransitionLabel] = useState<string | null>(null);
    const [isFadingOut, setIsFadingOut] = useState(false);
    const [ytError, setYtError] = useState<string | null>(null);

    // YouTube IFrame refs
    const ytHostRef = useRef<HTMLDivElement | null>(null);
    const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
    const ytReadyRef = useRef(false);
    const ytPlayingRef = useRef(false);

    // Refs for mutable animation states (avoid stale closures in rAF)
    const volumeRef = useRef(volume);
    const videoRef = useRef(video);
    const loopReffRef = useRef(loopReff);
    const skipRepeatsRef = useRef(skipRepeats);
    const loopTargetRef = useRef(loopTarget);
    const transitionRafRef = useRef<number | null>(null);
    const fadeRafRef = useRef<number | null>(null);
    const lastLoopTriggerRef = useRef(0);
    const isTransitioningRef = useRef(false);
    const isFadingOutRef = useRef(false);
    const statusCallbackRef = useRef(onStatusChange);
    const durCallbackRef = useRef(onDurationDetected);
    const endedCallbackRef = useRef(onEnded);

    useEffect(() => { volumeRef.current = volume; }, [volume]);
    useEffect(() => { videoRef.current = video; }, [video]);
    useEffect(() => { loopReffRef.current = loopReff; }, [loopReff]);
    useEffect(() => { skipRepeatsRef.current = skipRepeats; }, [skipRepeats]);
    useEffect(() => { loopTargetRef.current = loopTarget; }, [loopTarget]);
    useEffect(() => { statusCallbackRef.current = onStatusChange; }, [onStatusChange]);
    useEffect(() => { durCallbackRef.current = onDurationDetected; }, [onDurationDetected]);
    useEffect(() => { endedCallbackRef.current = onEnded; }, [onEnded]);

    const cancelRamps = useCallback(() => {
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }
      if (fadeRafRef.current !== null) {
        cancelAnimationFrame(fadeRafRef.current);
        fadeRafRef.current = null;
      }
      isTransitioningRef.current = false;
      isFadingOutRef.current = false;
      setTransitionLabel(null);
      setIsFadingOut(false);
    }, []);

    const getLocalDecks = () => ({
      active: activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current,
      standby: activeDeckRef.current === 'A' ? deckBRef.current : deckARef.current,
      activeKey: activeDeckRef.current,
      standbyKey: activeDeckRef.current === 'A' ? ('B' as const) : ('A' as const),
    });

    // Apply live volume changes immediately when not mid-fade
    useEffect(() => {
      if (isTransitioningRef.current || isFadingOutRef.current) return;
      if (video?.source === 'local') {
        const { active } = getLocalDecks();
        if (active) active.volume = clamp(volume, 0, 1);
      } else if (video?.source === 'youtube' && ytReadyRef.current) {
        try {
          ytPlayerRef.current?.setVolume(Math.round(clamp(volume, 0, 1) * 100));
        } catch {
          // ignore
        }
      }
    }, [volume, video?.source]);

    // Reset local decks when source URL changes
    useEffect(() => {
      cancelRamps();
      activeDeckRef.current = 'A';
      setDeckOpacity({ A: 1, B: 0 });
      setYtError(null);
      if (deckARef.current) {
        deckARef.current.volume = clamp(volumeRef.current, 0, 1);
        deckARef.current.currentTime = 0;
      }
      if (deckBRef.current) {
        deckBRef.current.pause();
        deckBRef.current.volume = 0;
        deckBRef.current.currentTime = 0;
      }
    }, [localUrl, video?.id, cancelRamps]);

    // Mount / update YouTube IFrame Player when active video is YouTube
    const activeYoutubeId = video?.source === 'youtube' ? video.youtubeId : undefined;
    useEffect(() => {
      if (!activeYoutubeId) {
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // ignore
          }
          ytPlayerRef.current = null;
        }
        ytReadyRef.current = false;
        ytPlayingRef.current = false;
        return;
      }

      let disposed = false;
      setYtError(null);

      // If player already exists and ready, swap video smoothly
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.cueVideoById(activeYoutubeId, 0);
          ytPlayerRef.current.setVolume(Math.round(clamp(volumeRef.current, 0, 1) * 100));
          return;
        } catch {
          // recreate below
        }
      }

      void loadYouTubeIframeApi()
        .then((YT) => {
          if (disposed || !ytHostRef.current) return;
          ytHostRef.current.innerHTML = '';
          const targetDiv = document.createElement('div');
          ytHostRef.current.appendChild(targetDiv);

          ytPlayerRef.current = new YT.Player(targetDiv, {
            videoId: activeYoutubeId,
            width: '100%',
            height: '100%',
            playerVars: {
              rel: 0,
              modestbranding: 1,
              playsinline: 1,
              enablejsapi: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: (ev) => {
                if (disposed) return;
                ytReadyRef.current = true;
                ev.target.setVolume(Math.round(clamp(volumeRef.current, 0, 1) * 100));
                const d = ev.target.getDuration();
                const vidId = videoRef.current?.id;
                if (vidId && Number.isFinite(d) && d > 1) durCallbackRef.current(vidId, d);
              },
              onStateChange: (ev) => {
                if (disposed) return;
                ytPlayingRef.current = ev.data === YT.PlayerState.PLAYING;
                const d = ev.target.getDuration();
                const vidId = videoRef.current?.id;
                if (vidId && Number.isFinite(d) && d > 1) durCallbackRef.current(vidId, d);
                if (ev.data === YT.PlayerState.ENDED) {
                  endedCallbackRef.current();
                }
              },
              onError: (ev) => {
                if (disposed) return;
                setYtError(describeYouTubeError(ev.data));
              },
            },
          });
        })
        .catch((err) => {
          if (!disposed) {
            setYtError(err instanceof Error ? err.message : 'Gagal memuat YouTube Player.');
          }
        });

      return () => {
        disposed = true;
      };
    }, [activeYoutubeId]);

    // Cleanup YouTube on unmount
    useEffect(() => {
      return () => {
        cancelRamps();
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // ignore
          }
          ytPlayerRef.current = null;
        }
      };
    }, [cancelRamps]);

    const getCurrentTime = useCallback((): number => {
      const v = videoRef.current;
      if (!v) return 0;
      if (v.source === 'local') {
        const { active } = getLocalDecks();
        return active?.currentTime ?? 0;
      }
      if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
        try {
          return ytPlayerRef.current.getCurrentTime() || 0;
        } catch {
          return 0;
        }
      }
      return 0;
    }, []);

    // Core smooth transition implementation
    const smoothJump = useCallback(
      (targetSec: number, label: string) => {
        const v = videoRef.current;
        if (!v) return;
        cancelRamps();

        const durSec = clamp(v.crossfadeSec || 1.2, 0.3, 3.5);
        const masterVol = clamp(volumeRef.current, 0, 1);

        // --- LOCAL VIDEO: True Dual-Deck Equal-Power Crossfade + Opacity Dissolve ---
        if (v.source === 'local' && localUrl) {
          const { active, standby, activeKey, standbyKey } = getLocalDecks();
          if (!active || !standby) return;

          const maxTime = Number.isFinite(active.duration) && active.duration > 0 ? active.duration - 0.1 : targetSec;
          const safeTarget = clamp(targetSec, 0, Math.max(0, maxTime));

          // If currently paused, just seek directly and start smoothly with quick fade-in
          if (active.paused) {
            active.currentTime = safeTarget;
            active.volume = 0.001;
            void active.play().catch(() => {});
            isTransitioningRef.current = true;
            setTransitionLabel(label);
            const start = performance.now();
            const fadeInMs = 350;
            const step = (now: number) => {
              const t = clamp((now - start) / fadeInMs, 0, 1);
              active.volume = masterVol * Math.sin(t * (Math.PI / 2));
              if (t < 1) {
                transitionRafRef.current = requestAnimationFrame(step);
              } else {
                active.volume = masterVol;
                isTransitioningRef.current = false;
                setTransitionLabel(null);
              }
            };
            transitionRafRef.current = requestAnimationFrame(step);
            return;
          }

          // Crossfade active -> standby deck!
          standby.currentTime = safeTarget;
          standby.volume = 0.001;
          void standby.play().catch(() => {});

          isTransitioningRef.current = true;
          setTransitionLabel(label);
          const startAt = performance.now();
          const fadeMs = durSec * 1000;

          const tick = (now: number) => {
            const p = clamp((now - startAt) / fadeMs, 0, 1);
            const gainOut = Math.cos(p * (Math.PI / 2));
            const gainIn = Math.sin(p * (Math.PI / 2));

            active.volume = clamp(masterVol * gainOut, 0, 1);
            standby.volume = clamp(masterVol * gainIn, 0, 1);
            setDeckOpacity({
              [activeKey]: 1 - p,
              [standbyKey]: p,
            } as { A: number; B: number });

            if (p < 1) {
              transitionRafRef.current = requestAnimationFrame(tick);
            } else {
              active.pause();
              active.volume = 0;
              standby.volume = masterVol;
              activeDeckRef.current = standbyKey;
              setDeckOpacity({
                [standbyKey]: 1,
                [activeKey]: 0,
              } as { A: number; B: number });
              isTransitioningRef.current = false;
              setTransitionLabel(null);
              transitionRafRef.current = null;
            }
          };
          transitionRafRef.current = requestAnimationFrame(tick);
          return;
        }

        // --- YOUTUBE VIDEO: Smooth Cosine Volume Duck -> Seek -> Equal-Power Ramp-In ---
        if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          const yt = ytPlayerRef.current;
          const totalMs = clamp(durSec * 1000, 450, 2600);
          const downMs = totalMs * 0.42;
          const upMs = totalMs * 0.58;
          const startVol = ytPlayingRef.current ? Math.round(masterVol * 100) : 0;
          const targetVol = Math.round(masterVol * 100);
          const startAt = performance.now();
          let hasSeeked = false;

          isTransitioningRef.current = true;
          setTransitionLabel(label);

          const stepYt = (now: number) => {
            const elapsed = now - startAt;
            if (elapsed < downMs) {
              const p = clamp(elapsed / Math.max(1, downMs), 0, 1);
              const vol = Math.round(startVol * Math.cos(p * (Math.PI / 2)));
              try {
                yt.setVolume(vol);
              } catch {
                // ignore
              }
              transitionRafRef.current = requestAnimationFrame(stepYt);
              return;
            }
            if (!hasSeeked) {
              hasSeeked = true;
              try {
                yt.seekTo(Math.max(0, targetSec), true);
                yt.playVideo();
              } catch {
                // ignore
              }
            }
            const upElapsed = elapsed - downMs;
            const p = clamp(upElapsed / Math.max(1, upMs), 0, 1);
            const vol = Math.round(targetVol * Math.sin(p * (Math.PI / 2)));
            try {
              yt.setVolume(vol);
            } catch {
              // ignore
            }
            if (p < 1) {
              transitionRafRef.current = requestAnimationFrame(stepYt);
            } else {
              try {
                yt.setVolume(targetVol);
              } catch {
                // ignore
              }
              isTransitioningRef.current = false;
              setTransitionLabel(null);
              transitionRafRef.current = null;
            }
          };

          transitionRafRef.current = requestAnimationFrame(stepYt);
        }
      },
      [cancelRamps, localUrl]
    );

    const fadeOut = useCallback(() => {
      const v = videoRef.current;
      if (!v) return;
      cancelRamps();
      const durMs = clamp((v.fadeOutSec || 3.5) * 1000, 800, 8000);
      const masterVol = clamp(volumeRef.current, 0, 1);
      const startAt = performance.now();
      isFadingOutRef.current = true;
      setIsFadingOut(true);

      const stepFade = (now: number) => {
        const p = clamp((now - startAt) / durMs, 0, 1);
        const factor = Math.cos(p * (Math.PI / 2));

        if (v.source === 'local') {
          const { active } = getLocalDecks();
          if (active) active.volume = clamp(masterVol * factor, 0, 1);
        } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          try {
            ytPlayerRef.current.setVolume(Math.round(masterVol * factor * 100));
          } catch {
            // ignore
          }
        }

        if (p < 1) {
          fadeRafRef.current = requestAnimationFrame(stepFade);
        } else {
          if (v.source === 'local') {
            const { active } = getLocalDecks();
            if (active) {
              active.pause();
              active.volume = masterVol;
            }
          } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
            try {
              ytPlayerRef.current.pauseVideo();
              ytPlayerRef.current.setVolume(Math.round(masterVol * 100));
            } catch {
              // ignore
            }
          }
          isFadingOutRef.current = false;
          setIsFadingOut(false);
          fadeRafRef.current = null;
        }
      };

      fadeRafRef.current = requestAnimationFrame(stepFade);
    }, [cancelRamps]);

    // Expose imperative controls to App
    useImperativeHandle(ref, () => ({
      play: () => {
        const v = videoRef.current;
        if (!v) return;
        cancelRamps();
        if (v.source === 'local') {
          const { active } = getLocalDecks();
          if (active) {
            active.volume = clamp(volumeRef.current, 0, 1);
            void active.play().catch(() => {});
          }
        } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.setVolume(Math.round(clamp(volumeRef.current, 0, 1) * 100));
          ytPlayerRef.current.playVideo();
        }
      },
      pause: () => {
        cancelRamps();
        const v = videoRef.current;
        if (!v) return;
        if (v.source === 'local') {
          deckARef.current?.pause();
          deckBRef.current?.pause();
        } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.pauseVideo();
        }
      },
      stop: () => {
        cancelRamps();
        const v = videoRef.current;
        if (!v) return;
        if (v.source === 'local') {
          if (deckARef.current) {
            deckARef.current.pause();
            deckARef.current.currentTime = 0;
            deckARef.current.volume = clamp(volumeRef.current, 0, 1);
          }
          if (deckBRef.current) {
            deckBRef.current.pause();
            deckBRef.current.currentTime = 0;
            deckBRef.current.volume = 0;
          }
          activeDeckRef.current = 'A';
          setDeckOpacity({ A: 1, B: 0 });
        } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.pauseVideo();
          ytPlayerRef.current.seekTo(0, true);
          ytPlayerRef.current.setVolume(Math.round(clamp(volumeRef.current, 0, 1) * 100));
        }
      },
      seek: (sec: number) => {
        const v = videoRef.current;
        if (!v) return;
        const safe = Math.max(0, sec);
        if (v.source === 'local') {
          const { active } = getLocalDecks();
          if (active) active.currentTime = safe;
        } else if (v.source === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.seekTo(safe, true);
        }
      },
      smoothJump,
      fadeOut,
      getCurrentTime,
    }));

    // Polling tick for status updates + automatic smooth Loop Reff / Custom Loop
    useEffect(() => {
      const id = window.setInterval(() => {
        const v = videoRef.current;
        if (!v) {
          statusCallbackRef.current({
            ready: false,
            playing: false,
            currentTime: 0,
            duration: 0,
            volume: volumeRef.current,
            isTransitioning: false,
            transitionLabel: null,
            isFadingOut: false,
            error: null,
          });
          return;
        }

        let ready = false;
        let playing = false;
        let currentTime = 0;
        let duration = v.durationSec || 0;

        if (v.source === 'local' && localUrl) {
          const { active } = getLocalDecks();
          if (active) {
            ready = active.readyState >= 1;
            playing = !active.paused && !active.ended;
            currentTime = active.currentTime || 0;
            if (Number.isFinite(active.duration) && active.duration > 1 && active.duration !== Infinity) {
              duration = active.duration;
              if (Math.abs(duration - (v.durationSec || 0)) > 1.0) {
                durCallbackRef.current(v.id, duration);
              }
            }
          }
        } else if (v.source === 'youtube') {
          ready = ytReadyRef.current;
          playing = ytPlayingRef.current;
          if (ytReadyRef.current && ytPlayerRef.current) {
            try {
              currentTime = ytPlayerRef.current.getCurrentTime() || 0;
              const d = ytPlayerRef.current.getDuration();
              if (Number.isFinite(d) && d > 1) {
                duration = d;
                if (Math.abs(d - (v.durationSec || 0)) > 1.0) {
                  durCallbackRef.current(v.id, d);
                }
              }
            } catch {
              // ignore
            }
          }
        }

        // Auto smooth Loop check (either Repeat Reff or custom section loop)
        const target = loopTargetRef.current ?? (loopReffRef.current
          ? { label: 'REFF', startSec: v.markers.reff.startSec, endSec: v.markers.reff.endSec }
          : null);

        if (
          playing &&
          !isTransitioningRef.current &&
          !isFadingOutRef.current &&
          performance.now() - lastLoopTriggerRef.current > 1200
        ) {
          const preJump = v.source === 'local' ? Math.min(v.crossfadeSec * 0.45, 0.7) : 0.35;

          if (target && target.endSec > target.startSec + 1) {
            if (currentTime >= target.endSec - preJump && currentTime <= target.endSec + 2.5) {
              lastLoopTriggerRef.current = performance.now();
              smoothJump(target.startSec, `Ulang ${target.label}`);
            }
          } else if (skipRepeatsRef.current) {
            const { awal, reff, akhir } = v.markers;
            // Skip repeated verse lyrics between AWAL end and REFF start
            if (
              awal.endSec > awal.startSec + 1 &&
              reff.startSec > awal.endSec + 1.0 &&
              currentTime >= awal.endSec - preJump &&
              currentTime <= awal.endSec + 1.5
            ) {
              lastLoopTriggerRef.current = performance.now();
              smoothJump(reff.startSec, 'REFF');
            }
            // Skip repeated chorus/bridge lyrics between REFF end and AKHIR start
            else if (
              reff.endSec > reff.startSec + 1 &&
              akhir.startSec > reff.endSec + 1.0 &&
              currentTime >= reff.endSec - preJump &&
              currentTime <= reff.endSec + 1.5
            ) {
              lastLoopTriggerRef.current = performance.now();
              smoothJump(akhir.startSec, 'AKHIR');
            }
            // Auto fade out cleanly after AKHIR end when trailing outro exists
            else if (
              akhir.endSec > akhir.startSec + 1 &&
              duration > akhir.endSec + 1.5 &&
              currentTime >= akhir.endSec - 0.3 &&
              currentTime <= akhir.endSec + 2.0
            ) {
              lastLoopTriggerRef.current = performance.now();
              fadeOut();
            }
          }
        }

        statusCallbackRef.current({
          ready,
          playing,
          currentTime,
          duration,
          volume: volumeRef.current,
          isTransitioning: isTransitioningRef.current,
          transitionLabel,
          isFadingOut: isFadingOutRef.current,
          error: v.source === 'youtube' ? ytError : null,
        });
      }, 100);

      return () => window.clearInterval(id);
    }, [localUrl, smoothJump, transitionLabel, ytError]);

    if (!video) {
      return (
        <div className="flex aspect-video w-full flex-col items-center justify-center rounded-xl border border-white/10 bg-[#080A0F] px-6 text-center">
          <Film className="mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">Belum ada video yang dipilih</p>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            Tambahkan link YouTube atau pilih video hasil download dari kolom kiri untuk mulai menandai AWAL, REFF, dan AKHIR.
          </p>
        </div>
      );
    }

    const isLocalMissing = video.source === 'local' && !localUrl;

    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black">
        {/* Local Dual-Deck Video Layer */}
        {video.source === 'local' && localUrl && (
          <>
            <video
              ref={deckARef}
              src={localUrl}
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (video && Number.isFinite(d) && d > 1 && d !== Infinity) {
                  durCallbackRef.current(video.id, d);
                }
              }}
              onDurationChange={(e) => {
                const d = e.currentTarget.duration;
                if (video && Number.isFinite(d) && d > 1 && d !== Infinity) {
                  durCallbackRef.current(video.id, d);
                }
              }}
              onEnded={(e) => {
                const d = e.currentTarget.duration;
                const reallyEnded = !Number.isFinite(d) || d <= 0 || e.currentTarget.currentTime >= d - 1.0;
                if (reallyEnded && activeDeckRef.current === 'A' && !isTransitioningRef.current) {
                  endedCallbackRef.current();
                }
              }}
              style={{ opacity: deckOpacity.A }}
              className="absolute inset-0 h-full w-full object-contain"
            />
            <video
              ref={deckBRef}
              src={localUrl}
              playsInline
              preload="metadata"
              onEnded={(e) => {
                const d = e.currentTarget.duration;
                const reallyEnded = !Number.isFinite(d) || d <= 0 || e.currentTarget.currentTime >= d - 1.0;
                if (reallyEnded && activeDeckRef.current === 'B' && !isTransitioningRef.current) {
                  endedCallbackRef.current();
                }
              }}
              style={{ opacity: deckOpacity.B }}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
          </>
        )}

        {/* Local video missing blob notice */}
        {isLocalMissing && (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <Film className="mb-2 h-7 w-7 text-amber-400" />
            <p className="text-sm font-medium text-white">File video lokal perlu ditautkan ulang</p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">
              Semua penanda AWAL, REFF, AKHIR untuk &ldquo;{video.title}&rdquo; aman tersimpan di database lokal. Klik tombol <span className="text-white">Tautkan File</span> untuk memilih file aslinya.
            </p>
          </div>
        )}

        {/* YouTube IFrame API Host */}
        {video.source === 'youtube' && (
          <div ref={ytHostRef} className="h-full w-full" />
        )}

        {/* YouTube error overlay */}
        {video.source === 'youtube' && ytError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090B11]/95 px-6 text-center">
            <Youtube className="mb-2 h-8 w-8 text-rose-400" />
            <p className="max-w-md text-xs leading-relaxed text-rose-200">{ytError}</p>
          </div>
        )}

        {/* Subtle transition indicator ONLY while actively crossfading/fading out */}
        {(transitionLabel || isFadingOut) && (
          <div className="pointer-events-none absolute right-3 top-3 rounded-md bg-black/70 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
            {isFadingOut ? 'Fade out halus…' : `Transisi → ${transitionLabel}`}
          </div>
        )}
      </div>
    );
  }
);

VideoStage.displayName = 'VideoStage';
