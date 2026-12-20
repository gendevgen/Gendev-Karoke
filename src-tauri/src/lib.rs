mod audio;
mod db;
mod ffmpeg;
mod ocr;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};

struct AppState {
    db: db::ProjectDb,
    audio: audio::AudioController,
    ocr_cancel: Arc<AtomicBool>,
}

#[tauri::command]
fn probe_video(path: String) -> Result<ffmpeg::VideoProbeInfo, String> {
    ffmpeg::probe_video(&path)
}

#[tauri::command]
fn extract_audio_wav(video_path: String, out_wav: String) -> Result<String, String> {
    ffmpeg::extract_audio_wav(&video_path, &out_wav)
}

#[tauri::command]
fn run_video_ocr(
    video_path: String,
    temp_dir: String,
    engine: String,
    max_threads: u32,
    state: State<'_, AppState>,
) -> Result<Vec<ocr::RawOcrEntry>, String> {
    state.ocr_cancel.store(false, Ordering::SeqCst);
    let frames = ffmpeg::extract_adaptive_frames(&video_path, &temp_dir, &state.ocr_cancel)?;
    let res = ocr::run_ocr_on_dir(&frames, &engine, max_threads, &state.ocr_cancel);
    ffmpeg::cleanup_dir(&temp_dir);
    res
}

#[tauri::command]
fn cancel_ocr(state: State<'_, AppState>) {
    state.ocr_cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn audio_load(path: String, state: State<'_, AppState>) -> Result<(), String> {
    state.audio.load_file(&path)
}

#[tauri::command]
fn audio_play(state: State<'_, AppState>) {
    state.audio.play();
}

#[tauri::command]
fn audio_pause(state: State<'_, AppState>) {
    state.audio.pause();
}

#[tauri::command]
fn audio_stop(state: State<'_, AppState>) {
    state.audio.stop();
}

#[tauri::command]
fn audio_seek(sec: f64, state: State<'_, AppState>) -> Result<(), String> {
    state.audio.seek(sec)
}

#[tauri::command]
fn audio_set_loop(start_sec: Option<f64>, end_sec: Option<f64>, state: State<'_, AppState>) {
    state.audio.set_loop(start_sec, end_sec);
}

#[tauri::command]
fn audio_position(state: State<'_, AppState>) -> f64 {
    state.audio.current_position_sec()
}

#[tauri::command]
fn db_save_project(id: String, title: String, json_payload: String, state: State<'_, AppState>) -> Result<(), String> {
    state.db.upsert_project(&id, &title, &json_payload)
}

#[tauri::command]
fn db_list_projects(state: State<'_, AppState>) -> Result<Vec<db::StoredProjectSummary>, String> {
    state.db.list_projects()
}

#[tauri::command]
fn db_get_project(id: String, state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.db.get_project(&id)
}

#[tauri::command]
fn db_delete_project(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.db.delete_project(&id)
}

#[tauri::command]
fn open_projector_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("projector") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let builder = WebviewWindowBuilder::new(
        &app,
        "projector",
        WebviewUrl::App("index.html#projector".into()),
    )
    .title("Gendev Worshipme — Proyektor")
    .inner_size(1280.0, 720.0)
    .resizable(true);

    let win = builder.build().map_err(|e| e.to_string())?;
    // Move automatically to second monitor when present on Windows
    if let Ok(monitors) = app.available_monitors() {
        if monitors.len() > 1 {
            let second = &monitors[1];
            let pos = second.position();
            let _ = win.set_position(*pos);
            let _ = win.set_fullscreen(true);
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_db = db::ProjectDb::init("gendev_smart_karaoke.sqlite")
        .expect("Gagal inisialisasi database SQLite lokal");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState {
            db: app_db,
            audio: audio::AudioController::new(),
            ocr_cancel: Arc::new(AtomicBool::new(false)),
        })
        .invoke_handler(tauri::generate_handler![
            probe_video,
            extract_audio_wav,
            run_video_ocr,
            cancel_ocr,
            audio_load,
            audio_play,
            audio_pause,
            audio_stop,
            audio_seek,
            audio_set_loop,
            audio_position,
            db_save_project,
            db_list_projects,
            db_get_project,
            db_delete_project,
            open_projector_window,
        ])
        .run(tauri::generate_context!())
        .expect("Error menjalankan Gendev Smart Karaoke");
}
