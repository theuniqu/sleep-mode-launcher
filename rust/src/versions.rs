//! Каталог версий Mojang с кэшем на час и работой без сети.
use serde_json::{json, Value};
use std::{fs, path::Path, time::Duration};

const URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const TTL: Duration = Duration::from_secs(3600);

pub fn list(root: &str, force: bool) -> Result<Value, String> {
    let cache = Path::new(root).join("cache").join("version_manifest_v2.json");
    let disk = || fs::read_to_string(&cache).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let fresh = fs::metadata(&cache).and_then(|m| m.modified()).ok()
        .and_then(|t| t.elapsed().ok()).is_some_and(|age| age < TTL);
    if fresh && !force {
        if let Some(m) = disk() {
            return Ok(shape(&m, false));
        }
    }
    match fetch() {
        Ok(text) => {
            let m: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            if let Some(dir) = cache.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let _ = fs::write(&cache, &text);
            Ok(shape(&m, false))
        }
        Err(e) => disk().map(|m| shape(&m, true)).ok_or(e),
    }
}

fn fetch() -> Result<String, String> {
    ureq::get(URL).timeout(Duration::from_secs(20)).call().map_err(|e| e.to_string())?
        .into_string().map_err(|e| e.to_string())
}

/// Вид для интерфейса: от новых к старым, без адресов и хэшей.
fn shape(m: &Value, offline: bool) -> Value {
    let mut v: Vec<&Value> = m["versions"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
    v.sort_by(|a, b| b["releaseTime"].as_str().cmp(&a["releaseTime"].as_str()));
    let versions: Vec<Value> = v.iter()
        .map(|x| json!({ "id": x["id"], "type": x["type"], "releaseTime": x["releaseTime"] })).collect();
    json!({ "offline": offline, "latest": m["latest"], "versions": versions })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_first() {
        let m = json!({ "latest": { "release": "2" }, "versions": [
            { "id": "1", "type": "release", "releaseTime": "2020", "url": "x" },
            { "id": "2", "type": "release", "releaseTime": "2024", "url": "y" }] });
        let s = shape(&m, true);
        assert_eq!(s["versions"][0]["id"], "2");
        assert!(s["versions"][0].get("url").is_none());
        assert_eq!(s["offline"], true);
    }
}
