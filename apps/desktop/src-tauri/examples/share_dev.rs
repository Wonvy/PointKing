//! Runs the desktop app's share server (and optionally the Cloudflare tunnel)
//! on its own, to test it from a browser. Build the web app first.
//!
//!   cargo run --example share_dev -- 8790            # http://127.0.0.1:8790
//!   cargo run --example share_dev -- 8790 --tunnel   # plus a public trycloudflare.com address
//!   cargo run --example share_dev -- --download-only # fetch + verify the pinned cloudflared into a fresh folder

use std::path::{Path, PathBuf};
use std::sync::Arc;

use pointking_desktop::{share_server, tunnel};
use tokio::sync::watch;

fn mime_for(path: &str) -> String {
    let kind = match Path::new(path).extension().and_then(|ext| ext.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    kind.to_owned()
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--download-only") {
        let dir = std::env::temp_dir().join("pointking-cloudflared-download-test");
        let _ = std::fs::remove_dir_all(&dir);
        let started = std::time::Instant::now();
        let binary = tunnel::download(&dir, |progress| eprintln!("downloading cloudflared {:.0}%", progress * 100.0)).await.expect("download");
        let version = std::process::Command::new(&binary).arg("--version").output().expect("run cloudflared");
        println!("downloaded {} in {:.1}s: {}", binary.display(), started.elapsed().as_secs_f64(), String::from_utf8_lossy(&version.stdout).trim());
        println!("found by lookup: {:?}", tunnel::find(&dir).is_some());
        let _ = std::fs::remove_dir_all(&dir);
        return;
    }
    let port: u16 = args.first().and_then(|arg| arg.parse().ok()).unwrap_or(8790);
    let with_tunnel = args.iter().any(|arg| arg == "--tunnel");
    let dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web/dist");
    let data = std::env::temp_dir().join("pointking-share-dev");

    let assets: share_server::Assets = Arc::new(move |path: &str| Some((std::fs::read(dist.join(path)).ok()?, mime_for(path))));
    let (router, _server) = share_server::build(share_server::Config {
        data_dir: data.clone(),
        assets,
        clock: share_server::system_clock(),
        max_upload: 1 << 30,
    })
    .expect("share server");
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.expect("port in use");
    println!("share server: http://127.0.0.1:{port}/  (data in {})", data.display());
    let serve = tokio::spawn(async move { axum::serve(listener, router).await });
    if !with_tunnel {
        let _ = serve.await;
        return;
    }

    let bin_dir = data.join("cloudflared").join(tunnel::VERSION);
    let binary = match tunnel::find(&bin_dir) {
        Some(binary) => binary,
        None => tunnel::download(&bin_dir, |progress| eprintln!("downloading cloudflared {:.0}%", progress * 100.0)).await.expect("download"),
    };
    println!("cloudflared: {}", binary.display());
    let config = data.join("cloudflared.yml");
    std::fs::write(&config, "# PointKing quick tunnel\n").expect("config");
    let (_stop, stop) = watch::channel(false);
    let result = tunnel::run(&binary, port, &config, stop, |event| match event {
        tunnel::Event::Online(url) => println!("public: {url}"),
    })
    .await;
    println!("tunnel ended: {result:?}");
}
