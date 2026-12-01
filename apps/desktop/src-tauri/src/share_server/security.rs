//! Ids, access codes and signed guest tokens. Mirrors apps/server/src/security.ts.

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

pub fn random_bytes(len: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; len];
    getrandom::fill(&mut bytes).expect("system random number generator unavailable");
    bytes
}

/// URL-safe random id; 16 bytes = 128 bits, so share links cannot be guessed.
pub fn new_id(bytes: usize) -> String {
    B64.encode(random_bytes(bytes))
}

/// A uniformly random 6-digit code.
pub fn new_pin() -> String {
    loop {
        let bytes = random_bytes(4);
        let value = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        // 4_294_000_000 is a multiple of 1_000_000: rejecting the rest keeps every code equally likely.
        if value < 4_294_000_000 {
            return format!("{:06}", value % 1_000_000);
        }
    }
}

pub fn is_pin(value: &str) -> bool {
    value.len() == 6 && value.bytes().all(|byte| byte.is_ascii_digit())
}

/// Same parameters as Node's `crypto.scrypt` defaults (N = 2^14, r = 8, p = 1).
fn scrypt_hash(pin: &str, salt: &str) -> Vec<u8> {
    let params = scrypt::Params::new(14, 8, 1, 32).expect("valid scrypt parameters");
    let mut out = vec![0u8; 32];
    scrypt::scrypt(pin.as_bytes(), salt.as_bytes(), &params, &mut out).expect("scrypt output length");
    out
}

/// Only a salted scrypt hash of the access code is ever stored.
pub fn hash_pin(pin: &str) -> (String, String) {
    let salt = new_id(16);
    let hash = B64.encode(scrypt_hash(pin, &salt));
    (salt, hash)
}

pub fn verify_pin(pin: &str, salt: &str, hash: &str) -> bool {
    if !is_pin(pin) {
        return false;
    }
    let Ok(expected) = B64.decode(hash) else { return false };
    let candidate = scrypt_hash(pin, salt);
    candidate.len() == expected.len() && bool::from(candidate.ct_eq(&expected))
}

pub fn sha256(value: &str) -> String {
    B64.encode(Sha256::digest(value.as_bytes()))
}

pub fn safe_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

fn hmac(body: &str, secret: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(body.as_bytes());
    B64.encode(mac.finalize().into_bytes())
}

/// Compact signed token: base64url(JSON) + "." + HMAC.
pub fn sign_token(payload: &Value, secret: &str) -> String {
    let body = B64.encode(payload.to_string());
    let signature = hmac(&body, secret);
    format!("{body}.{signature}")
}

pub fn read_token(token: &str, secret: &str) -> Option<Value> {
    let (body, signature) = token.split_once('.')?;
    if body.is_empty() || signature.is_empty() || !safe_eq(signature, &hmac(body, secret)) {
        return None;
    }
    serde_json::from_slice(&B64.decode(body).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pins_are_six_digits_and_verify() {
        for _ in 0..50 {
            assert!(is_pin(&new_pin()));
        }
        let (salt, hash) = hash_pin("012345");
        assert!(verify_pin("012345", &salt, &hash));
        assert!(!verify_pin("012346", &salt, &hash));
        assert!(!verify_pin("12345", &salt, &hash));
    }

    #[test]
    fn tokens_reject_tampering() {
        let token = sign_token(&serde_json::json!({ "id": "a", "v": 1 }), "secret");
        assert_eq!(read_token(&token, "secret").unwrap()["v"], 1);
        assert!(read_token(&token, "other").is_none());
        let forged = format!("{}x", token);
        assert!(read_token(&forged, "secret").is_none());
    }

    #[test]
    fn ids_are_unguessable_length() {
        assert_eq!(new_id(16).len(), 22);
        assert_ne!(new_id(16), new_id(16));
    }
}
