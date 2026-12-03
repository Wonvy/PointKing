//! The share server built into the desktop app. It speaks exactly the same
//! HTTP API as apps/server (the self-hosted Node version), so the web app
//! needs no special case: create a share (link + 6-digit access code), gate
//! access with rate limits, serve the uploaded files and the client review
//! page, and merge annotations from designer and client.
//!
//! It only listens on 127.0.0.1; clients reach it through a Cloudflare
//! tunnel, which is why their IP comes from `CF-Connecting-IP`.

pub mod annotations;
pub mod security;
pub mod store;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, io};

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::sync::Mutex;
use tokio_util::io::ReaderStream;

use annotations::{apply_changes, num, number};
use security::{hash_pin, is_pin, new_id, new_pin, read_token, safe_eq, sha256, sign_token, verify_pin};
use store::{valid_key, AccessEntry, Attempts, DocumentRecord, PinRecord, ShareRecord, Store, StoredFile};

/// Wrong codes in a row before a 15-minute lock.
pub const LOCK_AFTER: u32 = 5;
pub const LOCK_MS: f64 = 15.0 * 60.0 * 1000.0;
/// Wrong codes in total before the link is frozen until the designer changes the code.
pub const FREEZE_AFTER: u32 = 20;
/// Unlock attempts per IP per minute, across all shares.
pub const IP_LIMIT: usize = 10;
const ACCESS_LOG_LIMIT: usize = 200;
const DAY: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const JSON_LIMIT: usize = 32 * 1024 * 1024;

/// Looks up a file of the built web app: (bytes, mime type).
pub type Assets = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;
/// Milliseconds since the Unix epoch (replaceable in tests).
pub type Clock = Arc<dyn Fn() -> f64 + Send + Sync>;

pub struct Config {
    pub data_dir: PathBuf,
    pub assets: Assets,
    pub clock: Clock,
    pub max_upload: u64,
}

pub struct Server {
    store: Mutex<Store>,
    secret: String,
    ip_attempts: std::sync::Mutex<HashMap<String, Vec<f64>>>,
    assets: Assets,
    clock: Clock,
    max_upload: u64,
}

pub fn system_clock() -> Clock {
    Arc::new(|| SystemTime::now().duration_since(UNIX_EPOCH).map(|elapsed| elapsed.as_millis() as f64).unwrap_or(0.0))
}

pub fn build(config: Config) -> io::Result<(Router, Arc<Server>)> {
    fs::create_dir_all(&config.data_dir)?;
    let secret = load_or_create_secret(&config.data_dir)?;
    let server = Arc::new(Server {
        store: Mutex::new(Store::open(config.data_dir.join("shares"))?),
        secret,
        ip_attempts: std::sync::Mutex::new(HashMap::new()),
        assets: config.assets,
        clock: config.clock,
        max_upload: config.max_upload,
    });
    let router = Router::new()
        .route("/api/health", get(|| async { json_response(StatusCode::OK, json!({ "ok": true })) }))
        .route("/api/shares", post(create_share))
        .route("/api/shares/{id}", get(meta).patch(set_expiry).delete(delete_share))
        .route("/api/shares/{id}/pin", post(rotate_pin))
        .route("/api/shares/{id}/access", get(access_log))
        .route("/api/shares/{id}/unlock", post(unlock))
        .route("/api/shares/{id}/document", get(document))
        .route("/api/shares/{id}/files/{key}", get(get_file).put(upload_file).layer(DefaultBodyLimit::disable()))
        .route("/api/shares/{id}/annotations", get(get_annotations).post(post_annotations))
        .fallback(web_app)
        .layer(DefaultBodyLimit::max(JSON_LIMIT))
        .layer(middleware::from_fn(api_headers))
        .with_state(server.clone());
    Ok((router, server))
}

fn load_or_create_secret(data_dir: &std::path::Path) -> io::Result<String> {
    let path = data_dir.join("secret");
    if let Ok(existing) = fs::read_to_string(&path) {
        let existing = existing.trim().to_owned();
        if existing.len() >= 32 {
            return Ok(existing);
        }
    }
    let secret = new_id(32);
    fs::write(&path, &secret)?;
    Ok(secret)
}

/* ---------------- errors and responses ---------------- */

pub struct HttpError {
    status: StatusCode,
    code: &'static str,
    extra: Map<String, Value>,
}

fn fail(status: StatusCode, code: &'static str) -> HttpError {
    HttpError { status, code, extra: Map::new() }
}

impl HttpError {
    fn with(mut self, key: &str, value: Value) -> Self {
        self.extra.insert(key.to_owned(), value);
        self
    }
}

impl From<io::Error> for HttpError {
    fn from(error: io::Error) -> Self {
        eprintln!("share server: {error}");
        fail(StatusCode::INTERNAL_SERVER_ERROR, "internal_error")
    }
}

impl IntoResponse for HttpError {
    fn into_response(self) -> Response {
        let mut body = Map::new();
        body.insert("error".into(), json!(self.code));
        body.extend(self.extra);
        json_response(self.status, Value::Object(body))
    }
}

type Result<T> = std::result::Result<T, HttpError>;

fn json_response(status: StatusCode, value: Value) -> Response {
    let mut response = Response::new(Body::from(value.to_string()));
    *response.status_mut() = status;
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    response
}

fn ok(value: Value) -> Result<Response> {
    Ok(json_response(StatusCode::OK, value))
}

/// The desktop app calls the API from its own origin with an owner token (no
/// cookies), so a permissive CORS policy is safe here.
async fn api_headers(request: Request, next: Next) -> Response {
    let is_api = request.uri().path().starts_with("/api/");
    let mut response = if is_api && request.method() == Method::OPTIONS {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::NO_CONTENT;
        response
    } else {
        next.run(request).await
    };
    if is_api {
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
        headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("Authorization, Content-Type"));
        headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, OPTIONS"));
        // Chromium (WebView2) asks before a page may call a loopback address.
        headers.insert("access-control-allow-private-network", HeaderValue::from_static("true"));
        headers.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    }
    response
}

/* ---------------- helpers ---------------- */

/// Like the Node server's `text()`: stringify, drop control characters, trim, cap length.
fn text(value: Option<&Value>, max: usize) -> String {
    let raw = match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(flag)) => flag.to_string(),
        _ => String::new(),
    };
    let cleaned: String = raw.chars().filter(|c| !matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}')).collect();
    cleaned.trim().chars().take(max).collect()
}

fn parse_body(bytes: &Bytes) -> Result<Map<String, Value>> {
    if bytes.is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Ok(Map::new()),
        Err(_) => Err(fail(StatusCode::BAD_REQUEST, "invalid_request")),
    }
}

fn header_text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get_all(header::COOKIE).iter().filter_map(|value| value.to_str().ok()).flat_map(|line| line.split(';')).find_map(|pair| {
        let (key, value) = pair.trim().split_once('=')?;
        (key == name).then(|| value.to_owned())
    })
}

/// Everything reaches us through cloudflared on loopback, which reports the visitor's address.
fn client_ip(headers: &HeaderMap) -> String {
    header_text(headers, "cf-connecting-ip")
        .or_else(|| header_text(headers, "x-forwarded-for").and_then(|list| list.split(',').next()))
        .or_else(|| header_text(headers, "x-real-ip"))
        .map(|ip| ip.trim().to_owned())
        .filter(|ip| !ip.is_empty())
        .unwrap_or_else(|| "local".to_owned())
}

/// encodeURIComponent, for the Content-Disposition file name.
fn encode_uri_component(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => (byte as char).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

enum Access {
    Owner,
    Guest(String),
}

fn public_state(record: &ShareRecord) -> Value {
    json!({ "revision": record.revision, "annotations": record.annotations, "tombstones": record.tombstones })
}

impl Server {
    fn now(&self) -> f64 {
        (self.clock)()
    }

    async fn load(&self, id: &str) -> Result<ShareRecord> {
        let record = self.store.lock().await.get(id).ok_or_else(|| fail(StatusCode::NOT_FOUND, "share_not_found"))?;
        if record.expires_at.is_some_and(|at| at <= self.now()) {
            return Err(fail(StatusCode::GONE, "share_expired"));
        }
        Ok(record)
    }

    /// Runs `change` on the latest record and saves it; changes are serialized.
    async fn update<T>(&self, id: &str, change: impl FnOnce(&mut ShareRecord) -> T) -> Result<T> {
        let mut store = self.store.lock().await;
        let mut record = store.get(id).ok_or_else(|| fail(StatusCode::NOT_FOUND, "share_not_found"))?;
        let result = change(&mut record);
        store.save(record)?;
        Ok(result)
    }

    fn access(&self, headers: &HeaderMap, record: &ShareRecord) -> Option<Access> {
        if let Some(token) = header_text(headers, "authorization").and_then(|value| value.strip_prefix("Bearer ")) {
            if safe_eq(&sha256(token), &record.owner_token_hash) {
                return Some(Access::Owner);
            }
        }
        let token = read_token(&cookie(headers, &format!("pk_{}", record.id))?, &self.secret)?;
        let valid = token.get("id").and_then(Value::as_str) == Some(record.id.as_str())
            && token.get("v").and_then(Value::as_u64) == Some(record.pin.version)
            && token.get("exp").and_then(Value::as_f64).is_some_and(|exp| exp > self.now());
        valid.then(|| Access::Guest(token.get("name").and_then(Value::as_str).unwrap_or_default().to_owned()))
    }

    fn require_access(&self, headers: &HeaderMap, record: &ShareRecord) -> Result<Access> {
        if let Some(granted) = self.access(headers, record) {
            return Ok(granted);
        }
        if !record.require_pin {
            return Ok(Access::Guest("访客".into()));
        }
        Err(fail(StatusCode::UNAUTHORIZED, "pin_required"))
    }

    fn require_owner(&self, headers: &HeaderMap, record: &ShareRecord) -> Result<()> {
        match self.access(headers, record) {
            Some(Access::Owner) => Ok(()),
            _ => Err(fail(StatusCode::FORBIDDEN, "owner_only")),
        }
    }

    /// null / missing / 0 = never; otherwise 1, 7 or 30 days from now.
    fn expiry_from(&self, days: Option<&Value>) -> Result<Option<f64>> {
        match days {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::Number(value)) if value.as_f64() == Some(0.0) => return Ok(None),
            _ => {}
        }
        let value = num(days);
        if ![1.0, 7.0, 30.0].contains(&value) {
            return Err(fail(StatusCode::BAD_REQUEST, "invalid_expiry"));
        }
        Ok(Some(self.now() + value * DAY))
    }

    fn ip_allowed(&self, ip: &str) -> std::result::Result<(), f64> {
        let now = self.now();
        let cutoff = now - 60_000.0;
        let mut attempts = self.ip_attempts.lock().expect("ip attempts lock");
        let recent: Vec<f64> = attempts.get(ip).map(|times| times.iter().copied().filter(|&time| time > cutoff).collect()).unwrap_or_default();
        if recent.len() >= IP_LIMIT {
            let retry_after = ((recent.first().copied().unwrap_or(now) + 60_000.0 - now) / 1000.0).ceil();
            attempts.insert(ip.to_owned(), recent);
            return Err(retry_after);
        }
        let mut recent = recent;
        recent.push(now);
        attempts.insert(ip.to_owned(), recent);
        Ok(())
    }

    /// Deletes expired shares (and anything unreadable). Returns how many went.
    pub async fn remove_expired(&self) -> usize {
        let now = self.now();
        let mut store = self.store.lock().await;
        let mut removed = 0;
        for id in store.ids() {
            let expired = store.get(&id).is_none_or(|record| record.expires_at.is_some_and(|at| at <= now));
            if expired && store.remove(&id).is_ok() {
                removed += 1;
            }
        }
        removed
    }
}

/* ---------------- designer: create & manage ---------------- */

async fn create_share(State(server): State<Arc<Server>>, body: Bytes) -> Result<Response> {
    let body = parse_body(&body)?;
    let document = body.get("document").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut files: Vec<StoredFile> = Vec::new();
    for raw in document.get("files").and_then(Value::as_array).map(|list| list.iter().take(600).collect::<Vec<_>>()).unwrap_or_default() {
        let raw = raw.as_object().cloned().unwrap_or_default();
        let key = text(raw.get("key"), 60);
        if !valid_key(&key) || files.iter().any(|file| file.key == key) {
            return Err(fail(StatusCode::BAD_REQUEST, "invalid_file"));
        }
        let name = text(raw.get("name"), 240);
        let mime = text(raw.get("type"), 120);
        let size = num(raw.get("size"));
        files.push(StoredFile {
            page_id: raw.contains_key("pageId").then(|| text(raw.get("pageId"), 40)),
            name: if name.is_empty() { key.clone() } else { name },
            mime: if mime.is_empty() { "application/octet-stream".into() } else { mime },
            size: if size.is_finite() && size > 0.0 { size as u64 } else { 0 },
            uploaded: false,
            key,
        });
    }
    if files.is_empty() {
        return Err(fail(StatusCode::BAD_REQUEST, "no_files"));
    }

    // Missing = the default 7 days; null = never expires.
    let default_days = json!(7);
    let expires_at = server.expiry_from(if body.contains_key("expiresInDays") { body.get("expiresInDays") } else { Some(&default_days) })?;
    let require_pin = body.get("requirePin").and_then(Value::as_bool).unwrap_or(true);
    let pin = if require_pin { Some(new_pin()) } else { None };
    let owner_token = new_id(32);
    let id = new_id(16);
    let now = server.now();
    let upserts = body.get("annotations").and_then(Value::as_array).cloned().unwrap_or_default();
    let merged = apply_changes(&[], &[], &upserts, &[], now);
    let (salt, hash) = if let Some(pin_for_hash) = pin.clone() {
        tokio::task::spawn_blocking(move || hash_pin(&pin_for_hash))
            .await
            .map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"))?
    } else {
        (String::new(), String::new())
    };
    let title = text(body.get("title"), 200);
    let doc_name = text(document.get("name"), 240);
    let record = ShareRecord {
        id: id.clone(),
        owner_token_hash: sha256(&owner_token),
        title: if title.is_empty() { "ShibaMark".into() } else { title },
        inviter: text(body.get("inviter"), 40),
        created_at: now,
        expires_at,
        require_pin,
        pin: PinRecord { salt, hash, version: 1 },
        attempts: Attempts::default(),
        document: DocumentRecord {
            name: if doc_name.is_empty() { "document".into() } else { doc_name },
            mime: text(document.get("type"), 120),
            kind: if document.get("kind").and_then(Value::as_str) == Some("board") { "board".into() } else { "file".into() },
            deleted_page_ids: document
                .get("deletedPageIds")
                .and_then(Value::as_array)
                .map(|ids| ids.iter().take(2000).map(|value| text(Some(value), 40)).collect())
                .unwrap_or_default(),
            files,
        },
        annotations: merged.annotations,
        tombstones: Vec::new(),
        revision: 1,
        access: Vec::new(),
    };
    server.store.lock().await.create(record)?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "id": id, "ownerToken": owner_token, "pin": pin, "requirePin": require_pin, "expiresAt": expires_at.map(number) }),
    ))
}

async fn upload_file(State(server): State<Arc<Server>>, Path((id, key)): Path<(String, String)>, headers: HeaderMap, body: Body) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_owner(&headers, &record)?;
    if !record.document.files.iter().any(|file| file.key == key) {
        return Err(fail(StatusCode::NOT_FOUND, "file_not_declared"));
    }
    let declared: u64 = header_text(&headers, "content-length").and_then(|value| value.parse().ok()).unwrap_or(0);
    if declared > server.max_upload {
        return Err(fail(StatusCode::PAYLOAD_TOO_LARGE, "file_too_large"));
    }
    let target = server.store.lock().await.file_path(&id, &key).ok_or_else(|| fail(StatusCode::BAD_REQUEST, "invalid_file"))?;
    let temporary = target.with_extension("uploading");
    let mut file = tokio::fs::File::create(&temporary).await?;
    let mut size: u64 = 0;
    let mut stream = body.into_data_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else {
            let _ = tokio::fs::remove_file(&temporary).await;
            return Err(fail(StatusCode::BAD_REQUEST, "upload_failed"));
        };
        size += chunk.len() as u64;
        if size > server.max_upload {
            drop(file);
            let _ = tokio::fs::remove_file(&temporary).await;
            return Err(fail(StatusCode::PAYLOAD_TOO_LARGE, "file_too_large"));
        }
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    drop(file);
    tokio::fs::rename(&temporary, &target).await?;
    server
        .update(&id, |current| {
            if let Some(entry) = current.document.files.iter_mut().find(|file| file.key == key) {
                entry.size = size;
                entry.uploaded = true;
            }
        })
        .await?;
    Ok(json_response(StatusCode::CREATED, json!({ "ok": true, "size": size })))
}

async fn rotate_pin(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_owner(&headers, &record)?;
    let pin = new_pin();
    let pin_for_hash = pin.clone();
    let (salt, hash) = tokio::task::spawn_blocking(move || hash_pin(&pin_for_hash)).await.map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"))?;
    server
        .update(&id, |current| {
            // A new code signs everybody out and lifts any lock or freeze.
            current.require_pin = true;
            current.pin = PinRecord { salt, hash, version: current.pin.version + 1 };
            current.attempts = Attempts::default();
        })
        .await?;
    ok(json!({ "pin": pin, "requirePin": true }))
}

async fn set_expiry(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap, body: Bytes) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_owner(&headers, &record)?;
    let body = parse_body(&body)?;
    let has_expiry = body.contains_key("expiresInDays");
    let expires_at = if has_expiry { Some(server.expiry_from(body.get("expiresInDays"))?) } else { None };
    let next_require_pin = match body.get("requirePin") {
        None => None,
        Some(Value::Bool(flag)) => Some(*flag),
        Some(_) => return Err(fail(StatusCode::BAD_REQUEST, "invalid_request")),
    };
    let mut changed_pin: Option<Option<String>> = None;
    let mut next_hashed_pin: Option<(String, String)> = None;
    if next_require_pin == Some(false) && record.require_pin {
        changed_pin = Some(None);
    } else if next_require_pin == Some(true) && (!record.require_pin || record.pin.hash.is_empty()) {
        let new_code = new_pin();
        let pin_for_hash = new_code.clone();
        let hashed = tokio::task::spawn_blocking(move || hash_pin(&pin_for_hash))
            .await
            .map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"))?;
        changed_pin = Some(Some(new_code));
        next_hashed_pin = Some(hashed);
    }
    let (final_expires_at, final_require_pin) = server
        .update(&id, |current| {
            if let Some(next_expiry) = expires_at {
                current.expires_at = next_expiry;
            }
            if next_require_pin == Some(false) && current.require_pin {
                current.require_pin = false;
                current.pin = PinRecord { salt: String::new(), hash: String::new(), version: current.pin.version + 1 };
                current.attempts = Attempts::default();
            } else if next_require_pin == Some(true) && (!current.require_pin || current.pin.hash.is_empty()) {
                if let Some((salt, hash)) = next_hashed_pin {
                    current.require_pin = true;
                    current.pin = PinRecord { salt, hash, version: current.pin.version + 1 };
                    current.attempts = Attempts::default();
                }
            }
            (current.expires_at, current.require_pin)
        })
        .await?;
    let mut response = json!({ "expiresAt": final_expires_at.map(number), "requirePin": final_require_pin });
    if let Some(pin_value) = changed_pin {
        response["pin"] = json!(pin_value);
    }
    ok(response)
}

async fn delete_share(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let record = server.store.lock().await.get(&id).ok_or_else(|| fail(StatusCode::NOT_FOUND, "share_not_found"))?;
    server.require_owner(&headers, &record)?;
    server.store.lock().await.remove(&id)?;
    ok(json!({ "ok": true }))
}

async fn access_log(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_owner(&headers, &record)?;
    ok(json!({ "access": record.access, "attempts": record.attempts }))
}

/* ---------------- client: gate ---------------- */

async fn meta(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let record = server.load(&id).await?;
    let granted = server.access(&headers, &record);
    let now = server.now();
    let mut body = json!({
        "id": id,
        "title": record.title,
        "inviter": record.inviter,
        "expiresAt": record.expires_at.map(number),
        "requirePin": record.require_pin,
        "frozen": record.attempts.frozen,
        "lockedUntil": number(if record.attempts.locked_until > now { record.attempts.locked_until } else { 0.0 }),
        "access": match &granted {
            Some(Access::Owner) => "owner",
            Some(Access::Guest(_)) => "guest",
            None if !record.require_pin => "open",
            None => "pin",
        },
    });
    if let Some(Access::Guest(name)) = granted {
        body["name"] = json!(name);
    }
    ok(body)
}

async fn unlock(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap, body: Bytes) -> Result<Response> {
    let record = server.load(&id).await?;
    let body = parse_body(&body)?;
    let now = server.now();
    let ip = client_ip(&headers);
    if record.require_pin {
        if record.attempts.frozen {
            return Err(fail(StatusCode::LOCKED, "frozen"));
        }
        if record.attempts.locked_until > now {
            return Err(fail(StatusCode::LOCKED, "locked").with("lockedUntil", number(record.attempts.locked_until)));
        }
        if let Err(retry_after) = server.ip_allowed(&ip) {
            return Err(fail(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts").with("retryAfter", number(retry_after)));
        }
        let Some(pin) = body.get("pin").and_then(Value::as_str).filter(|pin| is_pin(pin)).map(str::to_owned) else {
            return Err(fail(StatusCode::BAD_REQUEST, "invalid_pin_format"));
        };
        let (salt, hash) = (record.pin.salt.clone(), record.pin.hash.clone());
        let correct = tokio::task::spawn_blocking(move || verify_pin(&pin, &salt, &hash)).await.unwrap_or(false);
        if !correct {
            let attempts = server
                .update(&id, |current| {
                    let next = &mut current.attempts;
                    next.consecutive += 1;
                    next.total += 1;
                    if next.total >= FREEZE_AFTER {
                        next.frozen = true;
                    } else if next.consecutive >= LOCK_AFTER {
                        next.locked_until = now + LOCK_MS;
                        next.consecutive = 0;
                    }
                    next.clone()
                })
                .await?;
            if attempts.frozen {
                return Err(fail(StatusCode::LOCKED, "frozen"));
            }
            if attempts.locked_until > now {
                return Err(fail(StatusCode::LOCKED, "locked").with("lockedUntil", number(attempts.locked_until)));
            }
            return Err(fail(StatusCode::UNAUTHORIZED, "wrong_pin").with("remaining", json!(LOCK_AFTER - attempts.consecutive)));
        }
    }

    let name = Some(text(body.get("name"), 30)).filter(|name| !name.is_empty()).unwrap_or_else(|| "访客".into());
    let user_agent = text(header_text(&headers, "user-agent").map(|agent| json!(agent)).as_ref(), 200);
    let entry = AccessEntry { name: name.clone(), ip, at: now, user_agent };
    let version = server
        .update(&id, |current| {
            current.attempts.consecutive = 0;
            current.access.insert(0, entry);
            current.access.truncate(ACCESS_LOG_LIMIT);
            current.pin.version
        })
        .await?;
    let expires = record.expires_at.unwrap_or(now + 365.0 * DAY);
    let token = sign_token(&json!({ "id": id, "v": version, "name": name, "exp": number(expires) }), &server.secret);
    let secure = header_text(&headers, "x-forwarded-proto") == Some("https");
    let max_age = ((expires - now) / 1000.0).floor().max(0.0) as u64;
    let cookie = format!(
        "pk_{id}={token}; Path=/api/shares/; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    );
    let mut response = json_response(StatusCode::OK, json!({ "ok": true, "name": name }));
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        response.headers_mut().insert(header::SET_COOKIE, value);
    }
    Ok(response)
}

/* ---------------- shared content ---------------- */

async fn document(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_access(&headers, &record)?;
    ok(json!({
        "title": record.title,
        "inviter": record.inviter,
        "name": record.document.name,
        "type": record.document.mime,
        "kind": record.document.kind,
        "deletedPageIds": record.document.deleted_page_ids,
        "files": record.document.files,
    }))
}

async fn get_file(State(server): State<Arc<Server>>, Path((id, key)): Path<(String, String)>, headers: HeaderMap) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_access(&headers, &record)?;
    let file = record.document.files.iter().find(|file| file.key == key && file.uploaded).ok_or_else(|| fail(StatusCode::NOT_FOUND, "file_not_ready"))?;
    let path = server.store.lock().await.file_path(&id, &key).ok_or_else(|| fail(StatusCode::NOT_FOUND, "file_not_ready"))?;
    send_file(&headers, path, file).await
}

/// `bytes=start-end` with either side optional, like the Node server's regex.
fn parse_range(value: &str) -> Option<(String, String)> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    let digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
    (digits(start) && digits(end)).then(|| (start.to_owned(), end.to_owned()))
}

async fn send_file(headers: &HeaderMap, path: PathBuf, file: &StoredFile) -> Result<Response> {
    let mut handle = tokio::fs::File::open(&path).await.map_err(|_| fail(StatusCode::NOT_FOUND, "file_not_ready"))?;
    let size = handle.metadata().await?.len();
    let mut builder = Response::builder()
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, if file.mime.is_empty() { "application/octet-stream" } else { &file.mime })
        .header(header::CONTENT_DISPOSITION, format!("inline; filename*=UTF-8''{}", encode_uri_component(&file.name)))
        .header(header::CACHE_CONTROL, "private, no-store");
    let range = header_text(headers, "range").and_then(parse_range);
    let body = match range {
        Some((start, end)) if size > 0 => {
            let parse = |part: &str| part.parse::<u64>().ok();
            let first = if start.is_empty() { size.saturating_sub(parse(&end).unwrap_or(0)) } else { parse(&start).unwrap_or(u64::MAX) };
            let last = if !start.is_empty() && !end.is_empty() { parse(&end).unwrap_or(u64::MAX).min(size - 1) } else { size - 1 };
            if first > last || first >= size {
                return Ok(Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Body::empty())
                    .expect("valid response"));
            }
            handle.seek(std::io::SeekFrom::Start(first)).await?;
            let length = last - first + 1;
            builder = builder
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {first}-{last}/{size}"))
                .header(header::CONTENT_LENGTH, length);
            Body::from_stream(ReaderStream::new(handle.take(length)))
        }
        _ => {
            builder = builder.header(header::CONTENT_LENGTH, size);
            Body::from_stream(ReaderStream::new(handle))
        }
    };
    Ok(builder.body(body).expect("valid response"))
}

async fn get_annotations(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Result<Response> {
    let record = server.load(&id).await?;
    server.require_access(&headers, &record)?;
    let known = query.get("revision").and_then(|value| value.parse::<f64>().ok());
    if known == Some(record.revision as f64) {
        return ok(json!({ "revision": record.revision, "unchanged": true }));
    }
    ok(public_state(&record))
}

async fn post_annotations(State(server): State<Arc<Server>>, Path(id): Path<String>, headers: HeaderMap, body: Bytes) -> Result<Response> {
    let record = server.load(&id).await?;
    let granted = server.require_access(&headers, &record)?;
    let body = parse_body(&body)?;
    let upserts: Vec<Value> = body
        .get("upserts")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .take(2000)
                .map(|raw| match (&granted, raw) {
                    // Guests always write under the name they entered at the gate.
                    (Access::Guest(name), Value::Object(map)) => {
                        let mut map = map.clone();
                        let has_author = map.get("author").and_then(Value::as_str).is_some_and(|author| !author.is_empty());
                        if !has_author {
                            map.insert("author".into(), json!(name));
                        }
                        Value::Object(map)
                    }
                    _ => raw.clone(),
                })
                .collect()
        })
        .unwrap_or_default();
    let deletes: Vec<Value> = body.get("deletes").and_then(Value::as_array).map(|list| list.iter().take(2000).cloned().collect()).unwrap_or_default();
    let now = server.now();
    let state = server
        .update(&id, |current| {
            let result = apply_changes(&current.annotations, &current.tombstones, &upserts, &deletes, now);
            if result.changed {
                current.annotations = result.annotations;
                current.tombstones = result.tombstones;
                current.revision += 1;
            }
            public_state(current)
        })
        .await?;
    ok(state)
}

/* ---------------- web app ---------------- */

fn is_share_page(path: &str) -> bool {
    path.strip_prefix("/s/").map(|rest| rest.trim_end_matches('/')).is_some_and(store::valid_id)
}

/// Serves the built web app: index.html for / and /s/:id, hashed assets otherwise.
async fn web_app(State(server): State<Arc<Server>>, method: Method, uri: axum::http::Uri) -> Response {
    let path = uri.path();
    if path.starts_with("/api/") {
        return fail(StatusCode::NOT_FOUND, "not_found").into_response();
    }
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let index = path == "/" || is_share_page(path);
    let asset = if index { "index.html" } else { path.trim_start_matches('/') };
    if asset.is_empty() || asset.split('/').any(|part| part == ".." || part.is_empty()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some((bytes, mime)) = (server.assets)(asset) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let cache = if index {
        "no-cache"
    } else if asset.starts_with("assets/") {
        "public, max-age=604800, immutable"
    } else {
        "public, max-age=3600"
    };
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, cache)
        .body(Body::from(bytes))
        .expect("valid response")
}
