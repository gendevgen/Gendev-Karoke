# Panduan Build Windows — Gendev Smart Karaoke (Tauri 2 + Rust + FFmpeg + PaddleOCR)

Aplikasi ini menyediakan **dua jalur build Windows**:

1. **Otomatis saat push ke GitHub (`.github/workflows/build-exe-apk.yml`)**
   - Menghasilkan **Windows EXE (Electron NSIS & Portable)** + **Android APK (Release & Debug)** secara otomatis lengkap dengan checksum `.sha256`.
   - Menggunakan offline OCR **`tesseract.js` (ind+eng)** + opsi **Google AI Vision OCR**.
2. **Native Tauri 2 + Rust (`src-tauri/`) — opsional lewat `.github/workflows/build-tauri-windows.yml` atau build lokal**
   - Menggunakan **Rust**, **SQLite (`rusqlite` bundled)**, **rodio** (audio player offline), **FFmpeg** (`ffprobe` + ekstraksi WAV + ekstraksi frame adaptif), serta **PaddleOCR PP-OCRv5 (Bahasa Indonesia)** / **RapidOCR ONNX** via `src-tauri/scripts/ocr_worker.py`.

## Catatan Penting Sandbox
Di dalam preview cloud AI Studio, binary native Rust/Tauri 2, FFmpeg, dan model Python PaddleOCR PP-OCRv5 tidak dapat dikompilasi langsung. Karena itu seluruh arsitektur native telah disiapkan di folder `src-tauri/` dan siap dikompilasi di Windows lokal maupun GitHub Actions runner `windows-latest`.

## Prasyarat Windows Lokal
1. **Node.js 20+** & `npm`
2. **Rustup (stable)** + **Visual Studio C++ Build Tools** (Desktop development with C++)
3. **WebView2 Runtime** (biasanya sudah terpasang di Windows 10/11)
4. **FFmpeg & ffprobe** (letakkan di `PATH` sistem atau bundel bersama installer)
5. **Python 3.10–3.12** untuk worker OCR offline:
   ```powershell
   pip install paddlepaddle paddleocr rapidocr-onnxruntime
   ```

## Optimasi Laptop Spesifikasi Rendah (Intel Celeron N4020 / RAM 4 GB)
- `ffmpeg.rs` memakai `-threads 2` dan `select` adaptif sehingga hanya frame yang berubah signifikan yang disimpan.
- `ocr.rs` membatasi `OMP_NUM_THREADS`, `MKL_NUM_THREADS`, dan `OPENBLAS_NUM_THREADS` sesuai `max_threads` (disarankan `2`).
- Jika performa PaddleOCR terasa berat pada CPU dual-core, pilih engine **`rapidocr`** (ONNX Runtime) pada `ocr_worker.py` yang jauh lebih ringan di RAM 4 GB.
- Direktori frame sementara otomatis dihapus setelah proses OCR selesai atau dibatalkan.

## Langkah Build Installer Windows (`.exe` NSIS / `.msi`)
```powershell
npm install --legacy-peer-deps
npm run build
cargo install tauri-cli --version "^2"
cargo tauri build
```
Hasil installer tersedia di:
- `src-tauri/target/release/bundle/nsis/`
- `src-tauri/target/release/bundle/msi/`
