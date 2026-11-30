//! Local HTTP service on 127.0.0.1:8790 (stands in for the desktop app's LAN server).

use axum::response::{Html, Json};
use axum::routing::get;
use axum::Router;
use serde_json::json;

const PAGE: &str = include_str!("../../src/served.html");

pub async fn serve() {
    let app = Router::new()
        .route("/", get(|| async { Html(PAGE) }))
        .route(
            "/api/ping",
            get(|| async {
                Json(json!({
                    "ok": true,
                    "pid": std::process::id(),
                    "uptime_ms": crate::uptime_ms() as u64,
                    "page_ready_ms": crate::PAGE_READY_MS.lock().unwrap().map(|v| v as u64),
                    "drops": crate::DROPS.lock().unwrap().len(),
                    "ui_check": crate::UI_CHECK.lock().unwrap().clone(),
                }))
            }),
        )
        .route("/api/drops", get(|| async { Json(crate::DROPS.lock().unwrap().clone()) }));

    let addr = std::env::var("PK_BIND").unwrap_or_else(|_| "127.0.0.1:8790".into());
    match tokio::net::TcpListener::bind(&addr).await {
        Ok(listener) => {
            if let Err(e) = axum::serve(listener, app).await {
                eprintln!("http server error: {e}");
            }
        }
        Err(e) => eprintln!("cannot bind {addr}: {e}"),
    }
}
