//! One-click sharing from the desktop app: runs the built-in share server on
//! 127.0.0.1 and keeps a Cloudflare quick tunnel pointed at it, so a client
//! anywhere can open the link while ShibaMark is running.
//!
//! The web app talks to it through three commands and listens to the
//! `local-share-status` event:
//! - `local_share_server` starts the server and returns its loopback address
//!   (the designer's own API calls never go through the tunnel);
//! - `local_share_start` also brings the tunnel up and resolves once it is online;
//! - `local_share_status` reports the current state.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::{watch, Mutex};

use crate::share_server::{self, Assets, Config, Server};
use crate::tunnel;

const STATUS_EVENT: &str = "local-share-status";
const START_TIMEOUT: Duration = Duration::from_secs(150);

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// idle | downloading | connecting | online | reconnecting | error
    pub state: String,
    /// Download progress, 0..1, while downloading.
    pub progress: Option<f64>,
    /// Approximate download size in bytes, when cloudflared still has to be fetched.
    pub download_bytes: Option<u64>,
    /// https://….trycloudflare.com once online (kept while reconnecting).
    pub public_url: Option<String>,
    /// http://127.0.0.1:<port>/ once the server runs.
    pub api_base: Option<String>,
    /// Error code (see the web app's i18n) when state = error.
    pub error: Option<String>,
    /// Whether cloudflared is already on this computer (no download needed).
    pub installed: bool,
}

struct RunningServer {
    port: u16,
    _server: Arc<Server>,
}

pub struct LocalShare {
    server: Mutex<Option<RunningServer>>,
    tunnel_running: Mutex<bool>,
    status: watch::Sender<Status>,
    stop: watch::Sender<bool>,
    stopped: watch::Sender<bool>,
}

impl Default for LocalShare {
    fn default() -> Self {
        Self {
            server: Mutex::new(None),
            tunnel_running: Mutex::new(false),
            status: watch::channel(Status { state: "idle".into(), ..Status::default() }).0,
            stop: watch::channel(false).0,
            stopped: watch::channel(true).0,
        }
    }
}

fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map_err(|_| "local_share_unavailable".to_owned())
}

impl LocalShare {
    fn set<R: Runtime>(&self, app: &AppHandle<R>, change: impl FnOnce(&mut Status)) {
        let mut next = self.status.borrow().clone();
        change(&mut next);
        if *self.status.borrow() != next {
            self.status.send_replace(next.clone());
            let _ = app.emit(STATUS_EVENT, next);
        }
    }

    /// Starts the share server once; returns its port.
    async fn ensure_server<R: Runtime>(&self, app: &AppHandle<R>) -> Result<u16, String> {
        let mut slot = self.server.lock().await;
        if let Some(running) = slot.as_ref() {
            return Ok(running.port);
        }
        let resolver = app.asset_resolver();
        let assets: Assets = Arc::new(move |path: &str| resolver.get(path.to_owned()).map(|asset| (asset.bytes, asset.mime_type)));
        let (router, server) = share_server::build(Config {
            data_dir: data_dir(app)?.join("share-server"),
            assets,
            clock: share_server::system_clock(),
            max_upload: 1024 * 1024 * 1024,
        })
        .map_err(|_| "local_share_unavailable".to_owned())?;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|_| "local_share_unavailable".to_owned())?;
        let port = listener.local_addr().map_err(|_| "local_share_unavailable".to_owned())?.port();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = axum::serve(listener, router).await {
                eprintln!("share server stopped: {error}");
            }
        });
        let housekeeping = server.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                housekeeping.remove_expired().await;
                tokio::time::sleep(Duration::from_secs(600)).await;
            }
        });
        *slot = Some(RunningServer { port, _server: server });
        self.set(app, |status| status.api_base = Some(format!("http://127.0.0.1:{port}/")));
        Ok(port)
    }

    /// Starts the tunnel supervisor unless it is already running.
    async fn ensure_tunnel<R: Runtime>(&self, app: &AppHandle<R>, port: u16) {
        let mut running = self.tunnel_running.lock().await;
        if *running {
            return;
        }
        *running = true;
        self.stop.send_replace(false);
        self.stopped.send_replace(false);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let state = app.state::<LocalShare>();
            supervise(&app, &state, port).await;
            *state.tunnel_running.lock().await = false;
            state.stopped.send_replace(true);
        });
    }

    /// Stops cloudflared before the app quits (waits up to two seconds).
    pub fn shutdown(&self) {
        self.stop.send_replace(true);
        let mut stopped = self.stopped.subscribe();
        tauri::async_runtime::block_on(async {
            let _ = tokio::time::timeout(Duration::from_secs(2), stopped.wait_for(|done| *done)).await;
        });
    }
}

async fn supervise<R: Runtime>(app: &AppHandle<R>, share: &LocalShare, port: u16) {
    let fail = |code: String| share.set(app, |status| {
        status.state = "error".into();
        status.error = Some(code);
        status.progress = None;
    });
    let Ok(root) = data_dir(app) else { return fail("local_share_unavailable".into()) };
    let bin_dir = root.join("cloudflared").join(tunnel::VERSION);
    let binary = match tunnel::find(&bin_dir) {
        Some(binary) => binary,
        None => {
            share.set(app, |status| {
                status.state = "downloading".into();
                status.progress = Some(0.0);
                status.download_bytes = tunnel::download_size();
                status.error = None;
            });
            match tunnel::download(&bin_dir, |progress| share.set(app, |status| status.progress = Some((progress * 100.0).round() / 100.0))).await {
                Ok(binary) => binary,
                Err(code) => return fail(code),
            }
        }
    };
    // An empty config keeps a user's own ~/.cloudflared/config.yml out of the quick tunnel.
    let config = root.join("cloudflared.yml");
    if !config.exists() && std::fs::write(&config, "# ShibaMark quick tunnel\n").is_err() {
        return fail("local_share_unavailable".into());
    }

    let mut backoff = Duration::from_secs(2);
    loop {
        if *share.stop.borrow() {
            break;
        }
        share.set(app, |status| {
            status.state = if status.public_url.is_some() { "reconnecting".into() } else { "connecting".into() };
            status.progress = None;
            status.download_bytes = None;
        });
        let result = tunnel::run(&binary, port, &config, share.stop.subscribe(), |event| match event {
            tunnel::Event::Online(url) => share.set(app, |status| {
                status.state = "online".into();
                status.public_url = Some(url);
                status.error = None;
            }),
        })
        .await;
        if *share.stop.borrow() {
            break;
        }
        let was_online = share.status.borrow().state == "online";
        match result {
            Err(code) if !was_online => fail(code),
            _ => share.set(app, |status| status.state = "reconnecting".into()),
        }
        if was_online {
            backoff = Duration::from_secs(2);
        }
        let mut stop = share.stop.subscribe();
        tokio::select! {
            _ = tokio::time::sleep(backoff) => {}
            _ = stop.wait_for(|stop| *stop) => break,
        }
        backoff = (backoff * 2).min(Duration::from_secs(60));
    }
}

#[tauri::command]
pub async fn local_share_server<R: Runtime>(app: AppHandle<R>, share: State<'_, LocalShare>) -> Result<String, String> {
    let port = share.ensure_server(&app).await?;
    Ok(format!("http://127.0.0.1:{port}/"))
}

#[tauri::command]
pub async fn local_share_start<R: Runtime>(app: AppHandle<R>, share: State<'_, LocalShare>) -> Result<Status, String> {
    let port = share.ensure_server(&app).await?;
    if share.status.borrow().state == "error" {
        // Asked again after a failure: try again from the start.
        share.set(&app, |status| {
            status.state = "connecting".into();
            status.error = None;
        });
    }
    share.ensure_tunnel(&app, port).await;
    let mut updates = share.status.subscribe();
    let settled = tokio::time::timeout(START_TIMEOUT, updates.wait_for(|status| status.state == "online" || status.state == "error")).await;
    let status = share.status.borrow().clone();
    match settled {
        Ok(Ok(_)) if status.state == "online" => Ok(status),
        Ok(Ok(_)) => Err(status.error.unwrap_or_else(|| "tunnel_failed".into())),
        _ => Err("tunnel_timeout".into()),
    }
}

#[tauri::command]
pub fn local_share_status<R: Runtime>(app: AppHandle<R>, share: State<'_, LocalShare>) -> Status {
    let mut status = share.status.borrow().clone();
    let bin_dir = data_dir(&app).map(|root| root.join("cloudflared").join(tunnel::VERSION));
    status.installed = bin_dir.as_deref().is_ok_and(|dir| tunnel::find(dir).is_some());
    if !status.installed && status.download_bytes.is_none() {
        status.download_bytes = tunnel::download_size();
    }
    status
}
