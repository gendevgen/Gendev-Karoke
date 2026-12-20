use rodio::{Decoder, OutputStream, Sink, Source};
use std::fs::File;
use std::io::BufReader;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

struct SharedAudioState {
    file_path: Option<String>,
    playing: bool,
    position_sec: f64,
    last_tick: Instant,
    loop_range: Option<(f64, f64)>,
}

/// Master-clock audio controller backed by `rodio` (offline PCM WAV / MP3 playback).
pub struct AudioController {
    shared: Arc<Mutex<SharedAudioState>>,
    sink: Arc<Mutex<Option<Sink>>>,
    _stream_guard: Arc<Mutex<Option<()>>>,
}

impl AudioController {
    pub fn new() -> Self {
        let shared = Arc::new(Mutex::new(SharedAudioState {
            file_path: None,
            playing: false,
            position_sec: 0.0,
            last_tick: Instant::now(),
            loop_range: None,
        }));
        let sink = Arc::new(Mutex::new(None));

        // Background watchdog thread maintains accurate master clock & seamless section loop
        let shared_bg = Arc::clone(&shared);
        let sink_bg = Arc::clone(&sink);
        thread::spawn(move || {
            let (_stream, handle) = match OutputStream::try_default() {
                Ok(pair) => pair,
                Err(_) => return,
            };
            loop {
                thread::sleep(Duration::from_millis(30));
                let mut should_loop_to: Option<f64> = None;
                let mut file_to_reload: Option<String> = None;

                if let Ok(mut st) = shared_bg.lock() {
                    let now = Instant::now();
                    if st.playing {
                        let dt = now.duration_since(st.last_tick).as_secs_f64();
                        st.position_sec += dt;
                        if let Some((ls, le)) = st.loop_range {
                            if le > ls + 0.5 && st.position_sec >= le {
                                st.position_sec = ls;
                                should_loop_to = Some(ls);
                                file_to_reload = st.file_path.clone();
                            }
                        }
                    }
                    st.last_tick = now;
                }

                if let (Some(target), Some(path)) = (should_loop_to, file_to_reload) {
                    if let Ok(file) = File::open(&path) {
                        if let Ok(dec) = Decoder::new(BufReader::new(file)) {
                            let skipped = dec.skip_duration(Duration::from_secs_f64(target));
                            if let Ok(mut guard) = sink_bg.lock() {
                                if let Some(old) = guard.take() {
                                    old.stop();
                                }
                                if let Ok(new_sink) = Sink::try_new(&handle) {
                                    new_sink.append(skipped);
                                    new_sink.play();
                                    *guard = Some(new_sink);
                                }
                            }
                        }
                    }
                }
            }
        });

        Self {
            shared,
            sink,
            _stream_guard: Arc::new(Mutex::new(Some(()))),
        }
    }

    pub fn load_file(&self, path: &str) -> Result<(), String> {
        self.stop();
        if let Ok(mut st) = self.shared.lock() {
            st.file_path = Some(path.to_string());
            st.position_sec = 0.0;
        }
        Ok(())
    }

    pub fn play(&self) {
        if let Ok(mut st) = self.shared.lock() {
            st.playing = true;
            st.last_tick = Instant::now();
        }
        if let Ok(guard) = self.sink.lock() {
            if let Some(s) = guard.as_ref() {
                s.play();
            }
        }
    }

    pub fn pause(&self) {
        if let Ok(mut st) = self.shared.lock() {
            st.playing = false;
            st.last_tick = Instant::now();
        }
        if let Ok(guard) = self.sink.lock() {
            if let Some(s) = guard.as_ref() {
                s.pause();
            }
        }
    }

    pub fn stop(&self) {
        if let Ok(mut st) = self.shared.lock() {
            st.playing = false;
            st.position_sec = 0.0;
            st.last_tick = Instant::now();
        }
        if let Ok(mut guard) = self.sink.lock() {
            if let Some(s) = guard.take() {
                s.stop();
            }
        }
    }

    pub fn seek(&self, sec: f64) -> Result<(), String> {
        if let Ok(mut st) = self.shared.lock() {
            st.position_sec = sec.max(0.0);
            st.last_tick = Instant::now();
        }
        Ok(())
    }

    pub fn set_loop(&self, start_sec: Option<f64>, end_sec: Option<f64>) {
        if let Ok(mut st) = self.shared.lock() {
            st.loop_range = match (start_sec, end_sec) {
                (Some(s), Some(e)) if e > s + 0.5 => Some((s.max(0.0), e)),
                _ => None,
            };
        }
    }

    pub fn current_position_sec(&self) -> f64 {
        self.shared
            .lock()
            .map(|st| st.position_sec)
            .unwrap_or(0.0)
    }
}
