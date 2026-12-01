//! PointKing desktop: hosts the web app (apps/web) and runs the built-in share
//! server plus the Cloudflare tunnel for one-click sharing.

pub mod local_share;
pub mod share_server;
pub mod tunnel;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .manage(local_share::LocalShare::default())
        .invoke_handler(tauri::generate_handler![
            local_share::local_share_server,
            local_share::local_share_start,
            local_share::local_share_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building PointKing")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<local_share::LocalShare>().shutdown();
            }
        });
}
