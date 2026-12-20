use serde::Serialize;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeInfo {
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
}

/// Probes duration, resolution, FPS, and audio availability using `ffprobe`.
pub fn probe_video(path: &str) -> Result<VideoProbeInfo, String> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,width,height,r_frame_rate",
            "-of",
            "json",
            path,
        ])
        .output()
        .map_err(|e| format!("Gagal menjalankan ffprobe (pastikan FFmpeg terpasang): {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let val: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;

    let duration_sec = val["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);

    let mut width = 0;
    let mut height = 0;
    let mut fps = 0.0;
    let mut has_audio = false;

    if let Some(streams) = val["streams"].as_array() {
        for s in streams {
            match s["codec_type"].as_str() {
                Some("video") => {
                    width = s["width"].as_u64().unwrap_or(0) as u32;
                    height = s["height"].as_u64().unwrap_or(0) as u32;
                    if let Some(rate) = s["r_frame_rate"].as_str() {
                        let parts: Vec<&str> = rate.split('/').collect();
                        if parts.len() == 2 {
                            let n = parts[0].parse::<f64>().unwrap_or(0.0);
                            let d = parts[1].parse::<f64>().unwrap_or(1.0);
                            if d > 0.0 {
                                fps = n / d;
                            }
                        }
                    }
                }
                Some("audio") => has_audio = true,
                _ => {}
            }
        }
    }

    Ok(VideoProbeInfo {
        duration_sec,
        width,
        height,
        fps,
        has_audio,
    })
}

/// Extracts instrumental audio track to uncompressed PCM WAV for accurate seeking & looping.
pub fn extract_audio_wav(video_path: &str, out_wav: &str) -> Result<String, String> {
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-i",
            video_path,
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "44100",
            "-ac",
            "2",
            out_wav,
        ])
        .status()
        .map_err(|e| format!("Gagal menjalankan ffmpeg: {}", e))?;

    if !status.success() {
        return Err("FFmpeg gagal mengekstrak audio dari file video.".to_string());
    }
    Ok(out_wav.to_string())
}

/// Adaptive scene-change frame extraction tuned for low RAM (e.g., Celeron N4020 / 4 GB).
/// Uses FFmpeg `select` filter with full-frame scene difference + periodic heartbeat.
pub fn extract_adaptive_frames(
    video_path: &str,
    temp_dir: &str,
    cancel: &AtomicBool,
) -> Result<String, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("Proses dibatalkan.".to_string());
    }
    fs::create_dir_all(temp_dir).map_err(|e| e.to_string())?;
    let pattern = format!("{}/frame_%05d.jpg", temp_dir.trim_end_matches(['/', '\\']));

    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-threads",
            "2",
            "-i",
            video_path,
            "-vf",
            "select='gt(scene,0.03)+isnan(prev_selected_t)+gte(t-prev_selected_t,2.5)',scale=854:-2",
            "-vsync",
            "vfr",
            "-q:v",
            "4",
            &pattern,
        ])
        .status()
        .map_err(|e| format!("Gagal menjalankan ffmpeg ekstraksi frame: {}", e))?;

    if cancel.load(Ordering::SeqCst) {
        cleanup_dir(temp_dir);
        return Err("Proses ekstraksi frame dibatalkan operator.".to_string());
    }
    if !status.success() {
        return Err("FFmpeg gagal mengekstrak frame adaptif.".to_string());
    }
    Ok(temp_dir.to_string())
}

pub fn cleanup_dir(path: &str) {
    if Path::new(path).exists() {
        let _ = fs::remove_dir_all(path);
    }
}
