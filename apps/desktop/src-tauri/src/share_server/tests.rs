//! Behaviour tests for the built-in share server; they mirror
//! apps/server/src/app.test.ts so both servers keep the same contract.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{header, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use super::*;

const START: f64 = 1_800_000_000_000.0;

struct Harness {
    router: Router,
    server: Arc<Server>,
    clock: Arc<AtomicU64>,
    dir: PathBuf,
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

struct Reply {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    body: Value,
    raw: Vec<u8>,
}

fn harness() -> Harness {
    let dir = std::env::temp_dir().join(format!("pk-share-test-{}", new_id(8)));
    let clock = Arc::new(AtomicU64::new(START as u64));
    let tick = clock.clone();
    let assets: Assets = Arc::new(|path: &str| match path {
        "index.html" => Some((b"<!doctype html><title>ShibaMark</title>".to_vec(), "text/html".into())),
        "assets/app.js" => Some((b"console.log(1)".to_vec(), "text/javascript".into())),
        _ => None,
    });
    let (router, server) = build(Config {
        data_dir: dir.clone(),
        assets,
        clock: Arc::new(move || tick.load(Ordering::SeqCst) as f64),
        max_upload: 1024,
    })
    .expect("server builds");
    Harness { router, server, clock, dir }
}

impl Harness {
    fn advance(&self, ms: f64) {
        self.clock.fetch_add(ms as u64, Ordering::SeqCst);
    }

    async fn call(&self, method: &str, path: &str, headers: &[(&str, &str)], body: Body) -> Reply {
        let mut request = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = self.router.clone().oneshot(request.body(body).unwrap()).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let raw = to_bytes(response.into_body(), usize::MAX).await.unwrap().to_vec();
        let body = serde_json::from_slice(&raw).unwrap_or(Value::Null);
        Reply { status, headers, body, raw }
    }

    async fn json(&self, method: &str, path: &str, headers: &[(&str, &str)], body: Value) -> Reply {
        let mut all = vec![("content-type", "application/json")];
        all.extend_from_slice(headers);
        self.call(method, path, &all, Body::from(body.to_string())).await
    }

    /// Creates a share with one uploaded file; returns (id, owner auth header value, pin).
    async fn share(&self, extra: Value) -> (String, String, String) {
        let mut body = json!({
            "title": "Poster",
            "inviter": "Alex",
            "document": { "name": "poster.png", "type": "image/png", "kind": "file", "deletedPageIds": [], "files": [{ "key": "main", "name": "poster.png", "type": "image/png", "size": 10 }] },
            "annotations": [{ "id": "d1", "pageId": "1", "shape": { "type": "point", "x": 10, "y": 10 }, "text": "from designer", "updatedAt": START }],
        });
        if let (Some(target), Some(source)) = (body.as_object_mut(), extra.as_object()) {
            target.extend(source.clone());
        }
        let created = self.json("POST", "/api/shares", &[], body).await;
        assert_eq!(created.status, StatusCode::CREATED, "{:?}", created.body);
        let id = created.body["id"].as_str().unwrap().to_owned();
        let owner = format!("Bearer {}", created.body["ownerToken"].as_str().unwrap());
        let upload = self.call("PUT", &format!("/api/shares/{id}/files/main"), &[("authorization", &owner)], Body::from("0123456789")).await;
        assert_eq!(upload.status, StatusCode::CREATED);
        (id, owner, created.body["pin"].as_str().unwrap().to_owned())
    }

    async fn unlock(&self, id: &str, pin: &str, ip: &str) -> Reply {
        self.json("POST", &format!("/api/shares/{id}/unlock"), &[("cf-connecting-ip", ip)], json!({ "pin": pin, "name": "Emma" })).await
    }
}

fn wrong(pin: &str) -> String {
    format!("{:06}", (pin.parse::<u32>().unwrap() + 1) % 1_000_000)
}

fn guest_cookie(reply: &Reply) -> String {
    reply.headers.get(header::SET_COOKIE).unwrap().to_str().unwrap().split(';').next().unwrap().to_owned()
}

#[tokio::test]
async fn links_are_unguessable_and_content_is_gated() {
    let app = harness();
    let (id, owner, _) = app.share(json!({})).await;
    assert_eq!(id.len(), 22);
    let anonymous = app.call("GET", &format!("/api/shares/{id}/document"), &[], Body::empty()).await;
    assert_eq!((anonymous.status, anonymous.body["error"].clone()), (StatusCode::UNAUTHORIZED, json!("pin_required")));
    let files = app.call("GET", &format!("/api/shares/{id}/files/main"), &[], Body::empty()).await;
    assert_eq!(files.status, StatusCode::UNAUTHORIZED);
    let meta = app.call("GET", &format!("/api/shares/{id}"), &[], Body::empty()).await;
    assert_eq!(meta.body["access"], "pin");
    assert_eq!(meta.body["inviter"], "Alex");
    let as_owner = app.call("GET", &format!("/api/shares/{id}/document"), &[("authorization", &owner)], Body::empty()).await;
    assert_eq!(as_owner.body["files"][0]["uploaded"], true);
    let missing = app.call("GET", "/api/shares/AAAAAAAAAAAAAAAAAAAAAA", &[], Body::empty()).await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn right_code_lets_a_guest_in_and_a_new_code_signs_them_out() {
    let app = harness();
    let (id, owner, pin) = app.share(json!({})).await;
    let unlocked = app.unlock(&id, &pin, "1.1.1.1").await;
    assert_eq!(unlocked.status, StatusCode::OK);
    let set_cookie = unlocked.headers.get(header::SET_COOKIE).unwrap().to_str().unwrap().to_owned();
    assert!(set_cookie.contains("Path=/api/shares/") && set_cookie.contains("HttpOnly") && set_cookie.contains("SameSite=Lax"));
    let cookie = guest_cookie(&unlocked);

    let meta = app.call("GET", &format!("/api/shares/{id}"), &[("cookie", &cookie)], Body::empty()).await;
    assert_eq!((meta.body["access"].clone(), meta.body["name"].clone()), (json!("guest"), json!("Emma")));
    let file = app.call("GET", &format!("/api/shares/{id}/files/main"), &[("cookie", &cookie), ("range", "bytes=2-4")], Body::empty()).await;
    assert_eq!(file.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(file.raw, b"234");
    assert_eq!(file.headers.get(header::CONTENT_RANGE).unwrap(), "bytes 2-4/10");

    let rotated = app.call("POST", &format!("/api/shares/{id}/pin"), &[("authorization", &owner)], Body::empty()).await;
    let new_pin = rotated.body["pin"].as_str().unwrap();
    assert_ne!(new_pin, pin);
    let after = app.call("GET", &format!("/api/shares/{id}/document"), &[("cookie", &cookie)], Body::empty()).await;
    assert_eq!(after.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.unlock(&id, &pin, "1.1.1.2").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.unlock(&id, new_pin, "1.1.1.2").await.status, StatusCode::OK);
}

#[tokio::test]
async fn wrong_codes_lock_then_freeze() {
    let app = harness();
    let (id, owner, pin) = app.share(json!({})).await;
    let bad = wrong(&pin);
    for attempt in 1..LOCK_AFTER {
        let reply = app.unlock(&id, &bad, &format!("10.0.0.{attempt}")).await;
        assert_eq!(reply.body["remaining"], json!(LOCK_AFTER - attempt));
    }
    let locked = app.unlock(&id, &bad, "10.0.1.1").await;
    assert_eq!((locked.status, locked.body["error"].clone()), (StatusCode::LOCKED, json!("locked")));
    // Even the right code waits out the lock.
    assert_eq!(app.unlock(&id, &pin, "10.0.1.2").await.status, StatusCode::LOCKED);

    let mut total = LOCK_AFTER;
    while total < FREEZE_AFTER {
        app.advance(LOCK_MS + 1.0);
        let reply = app.unlock(&id, &bad, &format!("10.1.{}.1", total)).await;
        total += 1;
        if total == FREEZE_AFTER {
            assert_eq!(reply.body["error"], "frozen");
        }
    }
    app.advance(LOCK_MS + 1.0);
    assert_eq!(app.unlock(&id, &pin, "10.2.0.1").await.body["error"], "frozen");
    // A new code lifts the freeze.
    let rotated = app.call("POST", &format!("/api/shares/{id}/pin"), &[("authorization", &owner)], Body::empty()).await;
    assert_eq!(app.unlock(&id, rotated.body["pin"].as_str().unwrap(), "10.2.0.2").await.status, StatusCode::OK);
}

#[tokio::test]
async fn one_ip_gets_ten_tries_a_minute_across_shares() {
    let app = harness();
    let (first, _, _) = app.share(json!({})).await;
    let (second, _, pin) = app.share(json!({})).await;
    // Badly formatted codes do not lock the link, but they do count against the IP.
    for n in 0..IP_LIMIT {
        assert_eq!(app.unlock(&first, "abc", "6.6.6.6").await.status, StatusCode::BAD_REQUEST);
        let _ = app.unlock(&first, "abc", &format!("7.7.7.{n}")).await;
    }
    // The counter spans shares, so hopping to another link does not help.
    let limited = app.unlock(&second, &pin, "6.6.6.6").await;
    assert_eq!((limited.status, limited.body["error"].clone()), (StatusCode::TOO_MANY_REQUESTS, json!("too_many_attempts")));
    assert!(limited.body["retryAfter"].as_f64().unwrap() > 0.0);
    // Other visitors are unaffected, and the limit resets after a minute.
    assert_eq!(app.unlock(&second, &pin, "5.5.5.5").await.status, StatusCode::OK);
    app.advance(61_000.0);
    assert_eq!(app.unlock(&second, &pin, "6.6.6.6").await.status, StatusCode::OK);
}

#[tokio::test]
async fn annotations_from_both_sides_merge() {
    let app = harness();
    let (id, owner, pin) = app.share(json!({})).await;
    let cookie = guest_cookie(&app.unlock(&id, &pin, "2.2.2.2").await);
    let note = |id: &str, at: f64| json!({ "id": id, "pageId": "1", "shape": { "type": "rect", "x": 1, "y": 1, "width": 5, "height": 5 }, "text": id, "createdAt": at, "updatedAt": at });

    let from_client = app.json("POST", &format!("/api/shares/{id}/annotations"), &[("cookie", &cookie)], json!({ "upserts": [note("c1", START + 5.0)], "deletes": [] })).await;
    assert_eq!(from_client.body["revision"], 2);
    let from_owner = app.json("POST", &format!("/api/shares/{id}/annotations"), &[("authorization", &owner)], json!({ "upserts": [note("d2", START + 6.0)], "deletes": ["d1"] })).await;
    let ids: Vec<&str> = from_owner.body["annotations"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["c1", "d2"]);
    assert_eq!(from_owner.body["annotations"][0]["author"], "Emma");
    assert!(from_owner.body["annotations"][1].get("author").is_none());
    assert_eq!(from_owner.body["tombstones"][0]["id"], "d1");

    let unchanged = app.call("GET", &format!("/api/shares/{id}/annotations?revision=3"), &[("cookie", &cookie)], Body::empty()).await;
    assert_eq!(unchanged.body, json!({ "revision": 3, "unchanged": true }));
}

#[tokio::test]
async fn expiry_rules() {
    let app = harness();
    // Missing = 7 days; null = never (the Node server used to turn null into 7 days).
    let created = app.json("POST", "/api/shares", &[], json!({ "document": { "files": [{ "key": "main" }] } })).await;
    assert_eq!(created.body["expiresAt"].as_f64().unwrap(), START + 7.0 * DAY);
    let never = app.json("POST", "/api/shares", &[], json!({ "expiresInDays": null, "document": { "files": [{ "key": "main" }] } })).await;
    assert!(never.body["expiresAt"].is_null());
    let invalid = app.json("POST", "/api/shares", &[], json!({ "expiresInDays": 3, "document": { "files": [{ "key": "main" }] } })).await;
    assert_eq!(invalid.body["error"], "invalid_expiry");

    let (id, owner, _) = app.share(json!({ "expiresInDays": 1 })).await;
    let changed = app.json("PATCH", &format!("/api/shares/{id}"), &[("authorization", &owner)], json!({ "expiresInDays": 30 })).await;
    assert_eq!(changed.body["expiresAt"].as_f64().unwrap(), START + 30.0 * DAY);
    app.advance(31.0 * DAY);
    let gone = app.call("GET", &format!("/api/shares/{id}"), &[], Body::empty()).await;
    assert_eq!((gone.status, gone.body["error"].clone()), (StatusCode::GONE, json!("share_expired")));
    assert!(app.server.remove_expired().await >= 2);
    assert!(app.json("GET", &format!("/api/shares/{}", never.body["id"].as_str().unwrap()), &[], Value::Null).await.status == StatusCode::OK);
}

#[tokio::test]
async fn only_the_owner_manages_a_share() {
    let app = harness();
    let (id, owner, pin) = app.share(json!({})).await;
    let cookie = guest_cookie(&app.unlock(&id, &pin, "3.3.3.3").await);
    for (method, path) in [("POST", format!("/api/shares/{id}/pin")), ("GET", format!("/api/shares/{id}/access")), ("DELETE", format!("/api/shares/{id}"))] {
        let reply = app.call(method, &path, &[("cookie", &cookie)], Body::empty()).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{method} {path}");
    }
    let upload = app.call("PUT", &format!("/api/shares/{id}/files/main"), &[("cookie", &cookie)], Body::from("x")).await;
    assert_eq!(upload.status, StatusCode::FORBIDDEN);
    let log = app.call("GET", &format!("/api/shares/{id}/access"), &[("authorization", &owner)], Body::empty()).await;
    assert_eq!((log.body["access"][0]["name"].clone(), log.body["access"][0]["ip"].clone()), (json!("Emma"), json!("3.3.3.3")));
    let removed = app.call("DELETE", &format!("/api/shares/{id}"), &[("authorization", &owner)], Body::empty()).await;
    assert_eq!(removed.status, StatusCode::OK);
    assert_eq!(app.call("GET", &format!("/api/shares/{id}"), &[], Body::empty()).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn uploads_are_capped() {
    let app = harness();
    let (id, owner, _) = app.share(json!({})).await;
    let big = app.call("PUT", &format!("/api/shares/{id}/files/main"), &[("authorization", &owner)], Body::from(vec![0u8; 2048])).await;
    assert_eq!((big.status, big.body["error"].clone()), (StatusCode::PAYLOAD_TOO_LARGE, json!("file_too_large")));
    let undeclared = app.call("PUT", &format!("/api/shares/{id}/files/page-x"), &[("authorization", &owner)], Body::from("x")).await;
    assert_eq!(undeclared.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn serves_the_review_page_and_cors() {
    let app = harness();
    let page = app.call("GET", "/s/abcdefghijklmnopqrstuv", &[], Body::empty()).await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(page.headers.get(header::CACHE_CONTROL).unwrap(), "no-cache");
    assert!(String::from_utf8_lossy(&page.raw).contains("ShibaMark"));
    let asset = app.call("GET", "/assets/app.js", &[], Body::empty()).await;
    assert!(asset.headers.get(header::CACHE_CONTROL).unwrap().to_str().unwrap().contains("immutable"));
    assert_eq!(app.call("GET", "/assets/../secret", &[], Body::empty()).await.status, StatusCode::NOT_FOUND);
    assert_eq!(app.call("GET", "/api/nope", &[], Body::empty()).await.body["error"], "not_found");
    let preflight = app.call("OPTIONS", "/api/shares", &[], Body::empty()).await;
    assert_eq!(preflight.status, StatusCode::NO_CONTENT);
    assert_eq!(preflight.headers.get("access-control-allow-origin").unwrap(), "*");
    assert_eq!(preflight.headers.get("access-control-allow-private-network").unwrap(), "true");
}

#[tokio::test]
async fn passwordless_shares_and_toggling_pin() {
    let app = harness();
    let created = app
        .json(
            "POST",
            "/api/shares",
            &[],
            json!({
                "title": "OpenPoster",
                "inviter": "Alex",
                "requirePin": false,
                "expiresInDays": 7,
                "document": { "name": "poster.png", "type": "image/png", "kind": "file", "deletedPageIds": [], "files": [{ "key": "main", "name": "poster.png", "type": "image/png", "size": 3 }] },
                "annotations": []
            }),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED);
    assert!(created.body["pin"].is_null());
    assert_eq!(created.body["requirePin"], false);

    let id = created.body["id"].as_str().unwrap().to_owned();
    let owner = format!("Bearer {}", created.body["ownerToken"].as_str().unwrap());
    let upload = app.call("PUT", &format!("/api/shares/{id}/files/main"), &[("authorization", &owner)], Body::from("abc")).await;
    assert_eq!(upload.status, StatusCode::CREATED);

    let meta = app.call("GET", &format!("/api/shares/{id}"), &[], Body::empty()).await;
    assert_eq!((meta.body["access"].clone(), meta.body["requirePin"].clone()), (json!("open"), json!(false)));
    assert_eq!(app.call("GET", &format!("/api/shares/{id}/document"), &[], Body::empty()).await.status, StatusCode::OK);
    assert_eq!(app.call("GET", &format!("/api/shares/{id}/files/main"), &[], Body::empty()).await.raw, b"abc");

    let unlocked = app.unlock(&id, "", "1.2.3.4").await;
    assert_eq!(unlocked.status, StatusCode::OK);
    let cookie = guest_cookie(&unlocked);
    let guest_meta = app.call("GET", &format!("/api/shares/{id}"), &[("cookie", &cookie)], Body::empty()).await;
    assert_eq!((guest_meta.body["access"].clone(), guest_meta.body["name"].clone()), (json!("guest"), json!("Emma")));

    let enabled = app.json("PATCH", &format!("/api/shares/{id}"), &[("authorization", &owner)], json!({ "requirePin": true })).await;
    assert_eq!(enabled.status, StatusCode::OK);
    assert_eq!(enabled.body["requirePin"], true);
    assert_eq!(enabled.body["expiresAt"].as_f64().unwrap(), START + 7.0 * DAY);
    let pin = enabled.body["pin"].as_str().unwrap().to_owned();
    assert!(is_pin(&pin));
    assert_eq!(app.call("GET", &format!("/api/shares/{id}/document"), &[("cookie", &cookie)], Body::empty()).await.status, StatusCode::UNAUTHORIZED);

    let disabled = app.json("PATCH", &format!("/api/shares/{id}"), &[("authorization", &owner)], json!({ "requirePin": false })).await;
    assert_eq!(disabled.status, StatusCode::OK);
    assert_eq!((disabled.body["requirePin"].clone(), disabled.body["pin"].clone()), (json!(false), Value::Null));
    assert_eq!(disabled.body["expiresAt"].as_f64().unwrap(), START + 7.0 * DAY);
    assert_eq!(app.call("GET", &format!("/api/shares/{id}/document"), &[], Body::empty()).await.status, StatusCode::OK);

    let extended = app.json("PATCH", &format!("/api/shares/{id}"), &[("authorization", &owner)], json!({ "expiresInDays": 30 })).await;
    assert_eq!(extended.status, StatusCode::OK);
    assert_eq!(extended.body["requirePin"], false);
    assert_eq!(extended.body["expiresAt"].as_f64().unwrap(), START + 30.0 * DAY);
}
