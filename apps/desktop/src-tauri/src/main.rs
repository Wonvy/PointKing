// Desktop shell for PointKing. The whole UI is apps/web; this crate only hosts it.
// P1 adds the LAN server and the relay connection here.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running PointKing");
}
