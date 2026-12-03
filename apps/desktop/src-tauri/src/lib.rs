//! ShibaMark desktop: hosts the web app (apps/web) and runs the built-in share
//! server plus the Cloudflare tunnel for one-click sharing.

pub mod local_share;
pub mod share_server;
pub mod tunnel;
pub mod updates;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(local_share::LocalShare::default())
        .manage(updates::Updates::default())
        .invoke_handler(tauri::generate_handler![
            local_share::local_share_server,
            local_share::local_share_start,
            local_share::local_share_status,
            updates::app_version,
            updates::update_check,
            updates::update_install,
            updates::update_progress,
        ])
        .setup(|app| {
            #[cfg(debug_assertions)]
            update_self_test(app.handle());
            let _ = app;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ShibaMark")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<local_share::LocalShare>().shutdown();
            }
        });
}

/// Debug builds only: `SHIBAMARK_UPDATE_SELFTEST=1` (or legacy
/// `POINTKING_UPDATE_SELFTEST=1`) checks for an update, downloads it (which
/// verifies the signature), prints the outcome and quits.
#[cfg(debug_assertions)]
fn update_self_test<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri_plugin_updater::UpdaterExt;
    if std::env::var_os("SHIBAMARK_UPDATE_SELFTEST")
        .or_else(|| std::env::var_os("POINTKING_UPDATE_SELFTEST"))
        .is_none()
    {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = async {
            let update = app.updater().map_err(|error| error.to_string())?.check().await.map_err(|error| error.to_string())?;
            let Some(update) = update else { return Ok::<_, String>("up to date".to_owned()) };
            let bytes = update.download(|_, _| {}, || {}).await.map_err(|error| format!("download rejected: {error}"))?;
            Ok(format!("{} -> {}, signature verified, {} bytes", update.current_version, update.version, bytes.len()))
        }
        .await;
        println!("UPDATE_SELFTEST {}", outcome.unwrap_or_else(|error| format!("ERROR {error}")));
        app.exit(0);
    });
}
