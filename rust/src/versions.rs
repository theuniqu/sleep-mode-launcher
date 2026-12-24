//! Каталог версий Mojang: кэш на час, работа без сети, разбор version.json с наследованием (Fabric, Quilt, Forge).
use crate::{bail, error::Res, net::{self, Cancel, Sum}, re, util::{arr, read_json, st, write_atomic}};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::{Arc, LazyLock, Mutex}, time::{Duration, Instant}};

const URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const TTL: Duration = Duration::from_secs(3600);

type Mem = HashMap<PathBuf, (Instant, Arc<Value>)>;
static MEM: LazyLock<Mutex<Mem>> = LazyLock::new(Mutex::default);

/// Номер версии попадает в путь, поэтому проверяется.
pub fn valid(id: &str) -> Res<&str> {
    if !re!(r"^[A-Za-z0-9_][A-Za-z0-9_.+ \-]{0,79}$").is_match(id) || id.contains("..") { bail!("Недопустимая версия: {id}") }
    Ok(id)
}
pub fn json_path(root: &Path, id: &str) -> PathBuf { root.join("versions").join(id).join(format!("{id}.json")) }
pub fn jar_path(root: &Path, id: &str) -> PathBuf { root.join("versions").join(id).join(format!("{id}.jar")) }

/// (каталог, работаем ли без сети)
fn manifest(root: &Path, force: bool, cancel: &Cancel) -> Res<(Arc<Value>, bool)> {
    let keep = |v: Value| { let v = Arc::new(v); MEM.lock().unwrap().insert(root.into(), (Instant::now(), v.clone())); v };
    if !force { if let Some((t, v)) = MEM.lock().unwrap().get(root) { if t.elapsed() < TTL { return Ok((v.clone(), false)) } } }
    let cache = root.join("cache").join("version_manifest_v2.json");
    let disk = || read_json(&cache).filter(|m| m["versions"].is_array());
    let fresh = fs::metadata(&cache).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a < TTL);
    if fresh && !force { if let Some(m) = disk() { return Ok((keep(m), false)) } }
    match net::get_json(URL, cancel) {
        Ok(m) => { let _ = write_atomic(&cache, m.to_string().as_bytes()); Ok((keep(m), false)) }
        Err(e) => disk().map(|m| (Arc::new(m), true)).ok_or(e),
    }
}

/// Список для интерфейса: от новых к старым, без адресов и хэшей.
pub fn list(root: &Path, force: bool) -> Res<Value> {
    let (m, offline) = manifest(root, force, &Cancel::default())?;
    Ok(shape(&m, offline))
}
fn shape(m: &Value, offline: bool) -> Value {
    let mut v: Vec<&Value> = arr(m, "versions").iter().collect();
    v.sort_by(|a, b| st(b, "releaseTime").cmp(st(a, "releaseTime")));
    let versions: Vec<Value> = v.iter().map(|x| json!({ "id": x["id"], "type": x["type"], "releaseTime": x["releaseTime"] })).collect();
    json!({ "offline": offline, "latest": m["latest"], "versions": versions })
}

fn entry(root: &Path, id: &str, cancel: &Cancel) -> Res<Value> {
    let (m, _) = manifest(root, false, cancel)?;
    match arr(&m, "versions").iter().find(|v| v["id"] == id) { Some(v) => Ok(v.clone()), None => bail!("Версия {id} не найдена в каталоге Mojang") }
}

/// Скачивает version.json и сверяет с суммой из каталога.
pub fn ensure_json(root: &Path, id: &str, cancel: &Cancel) -> Res<Value> {
    let file = json_path(root, valid(id)?);
    match entry(root, id, cancel) {
        Ok(e) => {
            let sum = Sum::sha1(st(&e, "sha1"));
            if !net::file_valid(&file, &sum, 0, true) { net::download(st(&e, "url"), &file, &sum, cancel, false, &|_| {})? }
        }
        Err(e) => if !file.exists() { return Err(e) },
    }
    Ok(serde_json::from_slice(&fs::read(file)?)?)
}

/// Профиль загрузчика поверх родительской версии.
fn merge(parent: Value, child: Value) -> Value {
    let join = |a: &Value, b: &Value| -> Value { a.as_array().into_iter().chain(b.as_array()).flatten().cloned().collect() };
    let mut m = parent.clone();
    let out = m.as_object_mut().expect("version.json — объект");
    for (k, v) in child.as_object().into_iter().flatten() { if !v.is_null() && k != "_base" { out.insert(k.clone(), v.clone()); } }
    out.insert("libraries".into(), join(&child["libraries"], &parent["libraries"]));
    if parent["arguments"].is_object() || child["arguments"].is_object() {
        let part = |k: &str| join(&parent["arguments"][k], &child["arguments"][k]);
        out.insert("arguments".into(), json!({ "game": part("game"), "jvm": part("jvm") }));
    }
    m
}

/// Версия вместе с родителем: готова к установке и запуску. `_base` — версия самой игры.
pub fn resolve(root: &Path, id: &str, cancel: &Cancel) -> Res<Value> { resolve_depth(root, id, cancel, 0) }
fn resolve_depth(root: &Path, id: &str, cancel: &Cancel, depth: u8) -> Res<Value> {
    if depth > 4 { bail!("Профиль версии {id} ссылается сам на себя") }
    let file = json_path(root, valid(id)?);
    let local = file.exists() && entry(root, id, cancel).is_err();
    let mut v = if local { serde_json::from_slice(&fs::read(&file)?)? } else { ensure_json(root, id, cancel)? };
    if !v.is_object() { bail!("Повреждён файл версии {id}") }
    match v["inheritsFrom"].as_str().map(str::to_string) {
        Some(p) if !p.is_empty() => Ok(merge(resolve_depth(root, &p, cancel, depth + 1)?, v)),
        _ => { v["_base"] = id.into(); Ok(v) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_first() {
        let m = json!({ "latest": { "release": "2" }, "versions": [
            { "id": "1", "type": "release", "releaseTime": "2020", "url": "x" }, { "id": "2", "type": "release", "releaseTime": "2024", "url": "y" }] });
        let s = shape(&m, true);
        assert_eq!(s["versions"][0]["id"], "2");
        assert!(s["versions"][0].get("url").is_none());
        assert_eq!(s["offline"], true);
    }
    #[test]
    fn loader_profile_goes_first() {
        let p = json!({ "id": "1.21", "_base": "1.21", "mainClass": "A", "assetIndex": { "id": "17" }, "libraries": [{ "name": "p" }], "arguments": { "game": ["g"], "jvm": ["j"] } });
        let c = json!({ "id": "fabric", "mainClass": "B", "libraries": [{ "name": "c" }], "arguments": { "game": [], "jvm": ["k"] } });
        let m = merge(p, c);
        assert_eq!((st(&m, "id"), st(&m, "_base"), st(&m, "mainClass")), ("fabric", "1.21", "B"));
        assert_eq!(m["libraries"][0]["name"], "c");
        assert_eq!(m["arguments"], json!({ "game": ["g"], "jvm": ["j", "k"] }));
        assert_eq!(m["assetIndex"]["id"], "17");
    }
    #[test]
    fn version_names() {
        for ok in ["1.21.1", "1.14 Pre-Release 1", "3D Shareware v1.34", "a1.0.5_01", "1.20.1-forge-47.2.0"] { assert!(valid(ok).is_ok(), "{ok}") }
        for bad in ["", "..", "a/b", "a\\b", "1..2", "C:x"] { assert!(valid(bad).is_err(), "{bad}") }
    }
}
