use serde::{Deserialize, Serialize};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawOcrBbox {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawOcrEntry {
    pub text: String,
    pub frame_file: String,
    pub confidence: f64,
    pub bbox: RawOcrBbox,
}

/// Calls bundled offline PaddleOCR PP-OCRv5 (`ind`/`latin`) or RapidOCR ONNX fallback
/// via local Python helper (`scripts/ocr_worker.py`). Caps CPU threads for Celeron N4020.
pub fn run_ocr_on_dir(
    frames_dir: &str,
    engine: &str,
    max_threads: u32,
    cancel: &AtomicBool,
) -> Result<Vec<RawOcrEntry>, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("OCR dibatalkan operator.".to_string());
    }
    let threads = max_threads.clamp(1, 4).to_string();
    let mode = if engine == "rapidocr" {
        "rapidocr"
    } else {
        "paddleocr"
    };

    let output = Command::new("python")
        .env("OMP_NUM_THREADS", &threads)
        .env("MKL_NUM_THREADS", &threads)
        .env("OPENBLAS_NUM_THREADS", &threads)
        .args([
            "scripts/ocr_worker.py",
            "--frames-dir",
            frames_dir,
            "--engine",
            mode,
            "--threads",
            &threads,
        ])
        .output()
        .map_err(|e| {
            format!(
                "Gagal menjalankan OCR worker Python ({}). Lihat docs/BUILD_WINDOWS_TAURI.md: {}",
                mode, e
            )
        })?;

    if cancel.load(Ordering::SeqCst) {
        return Err("OCR dibatalkan operator.".to_string());
    }

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let entries: Vec<RawOcrEntry> =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("Parse JSON OCR gagal: {}", e))?;
    Ok(entries)
}
