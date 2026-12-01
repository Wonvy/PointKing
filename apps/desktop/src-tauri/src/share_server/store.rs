//! Shares on disk: one folder per share with share.json and the uploaded
//! files. Mirrors apps/server/src/store.ts (same layout and field names).

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::annotations::{as_number, Tombstone};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    pub name: String,
    #[serde(rename = "type")]
    pub mime: String,
    pub size: u64,
    pub uploaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessEntry {
    pub name: String,
    pub ip: String,
    #[serde(serialize_with = "as_number")]
    pub at: f64,
    pub user_agent: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinRecord {
    pub salt: String,
    pub hash: String,
    pub version: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempts {
    pub consecutive: u32,
    #[serde(serialize_with = "as_number")]
    pub locked_until: f64,
    pub total: u32,
    pub frozen: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRecord {
    pub name: String,
    #[serde(rename = "type")]
    pub mime: String,
    pub kind: String,
    pub deleted_page_ids: Vec<String>,
    pub files: Vec<StoredFile>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRecord {
    pub id: String,
    pub owner_token_hash: String,
    pub title: String,
    pub inviter: String,
    #[serde(serialize_with = "as_number")]
    pub created_at: f64,
    /// None = never expires.
    pub expires_at: Option<f64>,
    #[serde(default = "default_true")]
    pub require_pin: bool,
    pub pin: PinRecord,
    pub attempts: Attempts,
    pub document: DocumentRecord,
    pub annotations: Vec<Value>,
    pub tombstones: Vec<Tombstone>,
    pub revision: u64,
    pub access: Vec<AccessEntry>,
}

pub fn valid_id(id: &str) -> bool {
    (16..=64).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

pub fn valid_key(key: &str) -> bool {
    if key == "main" {
        return true;
    }
    key.strip_prefix("page-")
        .is_some_and(|rest| (1..=40).contains(&rest.len()) && rest.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'))
}

pub struct Store {
    root: PathBuf,
    cache: HashMap<String, ShareRecord>,
}

impl Store {
    pub fn open(root: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&root)?;
        Ok(Self { root, cache: HashMap::new() })
    }

    fn directory(&self, id: &str) -> Option<PathBuf> {
        valid_id(id).then(|| self.root.join(id))
    }

    pub fn file_path(&self, id: &str, key: &str) -> Option<PathBuf> {
        if !valid_key(key) {
            return None;
        }
        Some(self.directory(id)?.join("files").join(key))
    }

    pub fn get(&mut self, id: &str) -> Option<ShareRecord> {
        if let Some(record) = self.cache.get(id) {
            return Some(record.clone());
        }
        let directory = self.directory(id)?;
        let record: ShareRecord = serde_json::from_slice(&fs::read(directory.join("share.json")).ok()?).ok()?;
        if record.id != id {
            return None;
        }
        self.cache.insert(id.to_owned(), record.clone());
        Some(record)
    }

    pub fn create(&mut self, record: ShareRecord) -> io::Result<()> {
        let directory = self.directory(&record.id).ok_or_else(|| io::Error::other("invalid share id"))?;
        fs::create_dir_all(directory.join("files"))?;
        self.save(record)
    }

    /// Writes atomically: a temp file renamed over share.json.
    pub fn save(&mut self, record: ShareRecord) -> io::Result<()> {
        let directory = self.directory(&record.id).ok_or_else(|| io::Error::other("invalid share id"))?;
        let temporary = directory.join("share.json.tmp");
        fs::write(&temporary, serde_json::to_vec(&record)?)?;
        fs::rename(&temporary, directory.join("share.json"))?;
        self.cache.insert(record.id.clone(), record);
        Ok(())
    }

    pub fn remove(&mut self, id: &str) -> io::Result<()> {
        self.cache.remove(id);
        match self.directory(id) {
            Some(directory) if directory.exists() => fs::remove_dir_all(directory),
            _ => Ok(()),
        }
    }

    pub fn ids(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(&self.root) else { return Vec::new() };
        entries
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| valid_id(name))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ids_and_keys() {
        assert!(valid_id("abcdefghijklmnop"));
        assert!(!valid_id("short"));
        assert!(!valid_id("../../etc/passwd/xxxxxxx"));
        assert!(valid_key("main") && valid_key("page-12_a"));
        assert!(!valid_key("page-") && !valid_key("../main") && !valid_key("other"));
    }
}
