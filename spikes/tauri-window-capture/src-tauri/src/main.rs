#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;

use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::Instant;

use tauri::{DragDropEvent, Emitter, WindowEvent};

/// Set first thing in `main`, so timings are measured from process start.
pub static STARTED: OnceLock<Instant> = OnceLock::new();
/// Milliseconds from process start until the main page's script first ran.
pub static PAGE_READY_MS: Mutex<Option<u128>> = Mutex::new(None);
/// Every file path dropped onto the window so far.
pub static DROPS: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));

pub fn uptime_ms() -> u128 {
    STARTED.get().map(|t| t.elapsed().as_millis()).unwrap_or(0)
}

/// What the main page found when it checked the embedded PointKing UI.
pub static UI_CHECK: Mutex<Option<serde_json::Value>> = Mutex::new(None);

#[tauri::command]
fn ui_check(report: serde_json::Value) {
    *UI_CHECK.lock().unwrap() = Some(report);
}

#[tauri::command]
fn page_ready() -> u128 {
    let ms = uptime_ms();
    PAGE_READY_MS.lock().unwrap().get_or_insert(ms);
    ms
}

fn main() {
    let _ = STARTED.set(Instant::now());

    // Start the local HTTP service before the window exists, as the real app would.
    tauri::async_runtime::spawn(server::serve());

    tauri::Builder::default()
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                let list: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
                eprintln!("dropped: {list:?}");
                DROPS.lock().unwrap().extend(list.iter().cloned());
                let _ = window.emit("pk-dropped", &list);
            }
        })
        .invoke_handler(tauri::generate_handler![page_ready, ui_check])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
