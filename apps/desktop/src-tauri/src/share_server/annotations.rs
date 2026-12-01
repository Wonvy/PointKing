//! Annotation validation and per-annotation merging. A port of
//! `parseAnnotation` (packages/annotate/src/model.ts) and `applyChanges`
//! (packages/annotate/src/sync.ts); keep the two in step.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::security::new_id;

const KINDS: [&str; 3] = ["suggest", "edit", "delete"];
const STATUSES: [&str; 3] = ["open", "done", "confirmed"];
const ARROW_ANCHORS: [&str; 4] = ["top", "right", "bottom", "left"];
const TOMBSTONE_LIMIT: usize = 5000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tombstone {
    pub id: String,
    #[serde(serialize_with = "as_number")]
    pub deleted_at: f64,
}

/// Serializes whole numbers without a trailing ".0", as JavaScript would.
pub fn as_number<S: serde::Serializer>(value: &f64, serializer: S) -> Result<S::Ok, S::Error> {
    number(*value).serialize(serializer)
}

/// JavaScript's `Number(value)`, near enough for validation.
pub fn num(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                0.0
            } else {
                trimmed.parse().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

/// A whole number stays an integer in JSON (timestamps), anything else a float.
pub fn number(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

fn clamp_percent(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 100.0)
    } else {
        0.0
    }
}

fn finite_or(value: f64, fallback: f64) -> f64 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

fn timestamp(value: Option<&Value>) -> Option<f64> {
    let number = num(value);
    (number.is_finite() && number > 0.0).then_some(number)
}

fn string(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

fn parse_shape(raw: Option<&Value>) -> Option<Value> {
    let value = raw?.as_object()?;
    let x = num(value.get("x"));
    let y = num(value.get("y"));
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    match string(value.get("type")) {
        Some("point") => Some(json!({ "type": "point", "x": number(clamp_percent(x)), "y": number(clamp_percent(y)) })),
        Some("rect") => {
            let x = clamp_percent(x);
            let y = clamp_percent(y);
            let width = (100.0 - x).min(finite_or(num(value.get("width")), 0.0).max(0.0));
            let height = (100.0 - y).min(finite_or(num(value.get("height")), 0.0).max(0.0));
            Some(json!({ "type": "rect", "x": number(x), "y": number(y), "width": number(width), "height": number(height) }))
        }
        _ => None,
    }
}

fn parse_edit(raw: Option<&Value>) -> Option<Value> {
    let value = raw?.as_object()?;
    let from = string(value.get("from")).unwrap_or("");
    let to = string(value.get("to")).unwrap_or("");
    (!from.is_empty() || !to.is_empty()).then(|| json!({ "from": from, "to": to }))
}

fn parse_arrow(raw: Option<&Value>) -> Option<Value> {
    let value = raw?.as_object()?;
    let x = num(value.get("x"));
    let y = num(value.get("y"));
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let anchor = string(value.get("anchor")).filter(|anchor| ARROW_ANCHORS.contains(anchor)).unwrap_or("top");
    let width = num(value.get("width"));
    Some(json!({
        "x": number(clamp_percent(x)),
        "y": number(clamp_percent(y)),
        "anchor": anchor,
        "width": number(if width > 0.0 { width } else { 0.75 }),
    }))
}

fn parse_reply(raw: &Value, now: f64) -> Option<Value> {
    let value = raw.as_object()?;
    let text = string(value.get("text"))?;
    if text.trim().is_empty() {
        return None;
    }
    let id = string(value.get("id")).filter(|id| !id.is_empty()).map(str::to_owned).unwrap_or_else(|| format!("r-{}", new_id(8)));
    Some(json!({
        "id": id,
        "author": string(value.get("author")).unwrap_or(""),
        "text": text,
        "createdAt": number(timestamp(value.get("createdAt")).unwrap_or(now)),
    }))
}

/// Validates an annotation from the network. Returns None for anything unusable.
pub fn parse_annotation(raw: &Value, now: f64) -> Option<Value> {
    let value = raw.as_object()?;
    let shape = parse_shape(value.get("shape"))?;
    let id = string(value.get("id")).filter(|id| !id.is_empty())?;
    let kind = string(value.get("kind")).filter(|kind| KINDS.contains(kind)).unwrap_or("suggest");
    let status = string(value.get("status")).filter(|status| STATUSES.contains(status)).unwrap_or("open");
    let created_at = timestamp(value.get("createdAt")).unwrap_or(now);
    let updated_at = created_at.max(timestamp(value.get("updatedAt")).unwrap_or(created_at));
    let page_id = match value.get("pageId") {
        None | Some(Value::Null) => "1".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
    };

    let mut out = Map::new();
    out.insert("id".into(), json!(id));
    out.insert("pageId".into(), json!(page_id));
    out.insert("shape".into(), shape);
    out.insert("kind".into(), json!(kind));
    out.insert("text".into(), json!(string(value.get("text")).unwrap_or("")));
    let images: Vec<&str> = value.get("images").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    out.insert("images".into(), json!(images));
    out.insert("status".into(), json!(status));
    let replies: Vec<Value> = value.get("replies").and_then(Value::as_array).map(|items| items.iter().filter_map(|item| parse_reply(item, now)).collect()).unwrap_or_default();
    out.insert("replies".into(), json!(replies));
    out.insert("createdAt".into(), number(created_at));
    out.insert("updatedAt".into(), number(updated_at));
    if let Some(edit) = parse_edit(value.get("edit")) {
        out.insert("edit".into(), edit);
    }
    if let Some(anchors) = value.get("imageAnchors").and_then(Value::as_array) {
        let anchors: Vec<Value> = anchors.iter().map(|item| number(finite_or(num(Some(item)), 0.0).max(0.0))).collect();
        out.insert("imageAnchors".into(), json!(anchors));
    }
    if let Some(arrow) = parse_arrow(value.get("arrow")) {
        out.insert("arrow".into(), arrow);
    }
    if let Some(time) = value.get("videoTime").and_then(Value::as_f64).filter(|time| time.is_finite()) {
        out.insert("videoTime".into(), number(time));
    }
    if let Some(author) = string(value.get("author")).filter(|author| !author.is_empty()) {
        out.insert("author".into(), json!(author));
    }
    Some(Value::Object(out))
}

fn updated_at(annotation: &Value) -> f64 {
    annotation.get("updatedAt").and_then(Value::as_f64).unwrap_or(0.0)
}

fn id_of(annotation: &Value) -> &str {
    annotation.get("id").and_then(Value::as_str).unwrap_or("")
}

/// Insertion-ordered map, like a JavaScript `Map`.
struct Ordered<T> {
    order: Vec<Option<(String, T)>>,
    index: HashMap<String, usize>,
}

impl<T> Ordered<T> {
    fn new() -> Self {
        Self { order: Vec::new(), index: HashMap::new() }
    }
    fn get(&self, key: &str) -> Option<&T> {
        self.index.get(key).and_then(|&at| self.order[at].as_ref()).map(|(_, value)| value)
    }
    fn set(&mut self, key: String, value: T) {
        if let Some(&at) = self.index.get(&key) {
            self.order[at] = Some((key, value));
        } else {
            self.index.insert(key.clone(), self.order.len());
            self.order.push(Some((key, value)));
        }
    }
    fn delete(&mut self, key: &str) -> bool {
        match self.index.remove(key) {
            Some(at) => {
                self.order[at] = None;
                true
            }
            None => false,
        }
    }
    fn has(&self, key: &str) -> bool {
        self.index.contains_key(key)
    }
    fn into_values(self) -> impl Iterator<Item = (String, T)> {
        self.order.into_iter().flatten()
    }
}

pub struct Applied {
    pub annotations: Vec<Value>,
    pub tombstones: Vec<Tombstone>,
    pub changed: bool,
}

/// Applies one side's changes: newer edits win per annotation, deletes leave tombstones.
pub fn apply_changes(annotations: &[Value], tombstones: &[Tombstone], upserts: &[Value], deletes: &[Value], now: f64) -> Applied {
    let mut by_id = Ordered::new();
    for annotation in annotations {
        by_id.set(id_of(annotation).to_owned(), annotation.clone());
    }
    let mut tombs = Ordered::new();
    for tomb in tombstones {
        tombs.set(tomb.id.clone(), tomb.deleted_at);
    }
    let mut changed = false;

    for raw in upserts {
        let Some(incoming) = parse_annotation(raw, now) else { continue };
        let id = id_of(&incoming).to_owned();
        if let Some(&deleted_at) = tombs.get(&id) {
            if deleted_at >= updated_at(&incoming) {
                continue;
            }
        }
        if let Some(existing) = by_id.get(&id) {
            if updated_at(existing) > updated_at(&incoming) {
                continue;
            }
        }
        by_id.set(id.clone(), incoming);
        tombs.delete(&id);
        changed = true;
    }

    for raw in deletes {
        let Some(id) = raw.as_str().filter(|id| !id.is_empty()) else { continue };
        if by_id.delete(id) || !tombs.has(id) {
            changed = true;
        }
        tombs.set(id.to_owned(), now);
    }

    let mut tombstones: Vec<Tombstone> = tombs.into_values().map(|(id, deleted_at)| Tombstone { id, deleted_at }).collect();
    tombstones.sort_by(|a, b| b.deleted_at.total_cmp(&a.deleted_at));
    tombstones.truncate(TOMBSTONE_LIMIT);
    Applied { annotations: by_id.into_values().map(|(_, value)| value).collect(), tombstones, changed }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, updated: f64, text: &str) -> Value {
        json!({ "id": id, "pageId": "1", "shape": { "type": "point", "x": 1, "y": 1 }, "text": text, "createdAt": 1, "updatedAt": updated })
    }

    #[test]
    fn keeps_both_sides_annotations() {
        let first = apply_changes(&[], &[], &[note("designer", 10.0, "")], &[], 0.0);
        let second = apply_changes(&first.annotations, &first.tombstones, &[note("client", 11.0, "")], &[], 0.0);
        let mut ids: Vec<&str> = second.annotations.iter().map(id_of).collect();
        ids.sort();
        assert_eq!(ids, ["client", "designer"]);
    }

    #[test]
    fn newer_edit_wins() {
        let state = apply_changes(&[], &[], &[note("a", 20.0, "new")], &[], 0.0);
        let state = apply_changes(&state.annotations, &state.tombstones, &[note("a", 10.0, "stale")], &[], 0.0);
        assert_eq!(state.annotations[0]["text"], "new");
        assert!(!state.changed);
    }

    #[test]
    fn deleted_stays_deleted_unless_edited_later() {
        let state = apply_changes(&[], &[], &[note("a", 10.0, "")], &[], 0.0);
        let state = apply_changes(&state.annotations, &state.tombstones, &[], &[json!("a")], 50.0);
        let state = apply_changes(&state.annotations, &state.tombstones, &[note("a", 10.0, "")], &[], 0.0);
        assert!(state.annotations.is_empty());
        assert_eq!(state.tombstones, vec![Tombstone { id: "a".into(), deleted_at: 50.0 }]);
        let state = apply_changes(&state.annotations, &state.tombstones, &[note("a", 60.0, "edited after delete")], &[], 0.0);
        assert_eq!(state.annotations[0]["text"], "edited after delete");
    }

    #[test]
    fn ignores_malformed_input() {
        let state = apply_changes(&[], &[], &[json!({ "id": 3 }), Value::Null], &[json!(5), json!("")], 0.0);
        assert!(state.annotations.is_empty() && state.tombstones.is_empty() && !state.changed);
    }

    #[test]
    fn normalizes_like_the_web_model() {
        let parsed = parse_annotation(
            &json!({ "id": "x", "shape": { "type": "rect", "x": 90, "y": -5, "width": 30, "height": "20" }, "kind": "bogus", "edit": { "from": "a" }, "videoTime": 1.5, "author": "" }),
            1000.0,
        )
        .unwrap();
        assert_eq!(parsed["shape"], json!({ "type": "rect", "x": 90, "y": 0, "width": 10, "height": 20 }));
        assert_eq!(parsed["kind"], "suggest");
        assert_eq!(parsed["pageId"], "1");
        assert_eq!(parsed["edit"], json!({ "from": "a", "to": "" }));
        assert_eq!(parsed["videoTime"], json!(1.5));
        assert_eq!(parsed["createdAt"], json!(1000));
        assert!(parsed.get("author").is_none());
    }
}
