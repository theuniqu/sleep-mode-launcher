//! Моды сборки: список, включение и отключение (.jar ↔ .jar.disabled), установка, удаление, обновления.
use crate::{bail, error::Res, modrinth::{self, File, CDN}, net::{self, Cancel, Sum}, progress::{Emit, Tracker}, re, util::{self, ls, mtime_ms, read_json, safe_name, st, valid_id, write_atomic}};
use serde_json::{json, Map, Value};
use std::{fs, path::{Path, PathBuf}};

pub fn inst_dir(root: &Path, id: &str) -> Res<PathBuf> { Ok(root.join("instances").join(valid_id(id)?)) }
pub fn mods_dir(root: &Path, id: &str) -> Res<PathBuf> { Ok(inst_dir(root, id)?.join("mods")) }

pub fn is_jar(n: &str) -> bool { re!(r"(?i)\.jar(\.disabled)?$").is_match(n) }
fn safe_jar(n: &str) -> Res<&str> { if !is_jar(n) { bail!("Недопустимое имя файла") } safe_name(n) }

/// Имена файлов модов, включая отключённые.
pub fn files(root: &Path, id: &str) -> Vec<String> { mods_dir(root, id).map(|d| ls(&d)).unwrap_or_default().into_iter().filter(|n| is_jar(n)).collect() }

/// Список с названиями. Хэши и ответы Modrinth хранятся рядом со сборкой, поэтому второй раз список мгновенный.
pub fn list(root: &Path, id: &str, identify: bool) -> Res<Vec<Value>> {
    let dir = mods_dir(root, id)?;
    let cache_file = inst_dir(root, id)?.join(".sml-mods.json");
    let old = read_json(&cache_file).unwrap_or(Value::Null);
    let mut rows: Vec<(Value, String, Value)> = vec![]; // строка, ключ кэша, запись кэша
    for f in files(root, id) {
        let Ok(m) = fs::metadata(dir.join(&f)) else { continue };
        let key = format!("{f}:{}:{}", m.len(), mtime_ms(&m));
        let entry = if old[&key]["sha1"].is_string() { old[&key].clone() } else { json!({ "sha1": net::sha1_file(&dir.join(&f))? }) };
        rows.push((json!({ "file": f, "enabled": !f.ends_with(".disabled"), "size": m.len(), "sha1": entry["sha1"], "info": null }), key, entry));
    }
    if identify {
        let unknown: Vec<String> = rows.iter().filter(|r| r.2.get("info").is_none()).map(|r| st(&r.2, "sha1").into()).collect();
        // нет сети — покажем имена файлов
        if let Ok(info) = modrinth::identify(&unknown) {
            for r in rows.iter_mut().filter(|r| r.2.get("info").is_none()) { r.2["info"] = info.get(st(&r.2, "sha1")).cloned().unwrap_or(Value::Null) }
        }
    }
    let cache: Map<String, Value> = rows.iter().map(|r| (r.1.clone(), r.2.clone())).collect();
    let cache = Value::Object(cache);
    if cache != old && !rows.is_empty() { let _ = write_atomic(&cache_file, cache.to_string().as_bytes()); }
    Ok(rows.into_iter().map(|(mut row, _, e)| { row["info"] = e["info"].clone(); row }).collect())
}

pub fn toggle(root: &Path, id: &str, file: &str) -> Res<String> {
    let dir = mods_dir(root, id)?;
    let to = match safe_jar(file)?.strip_suffix(".disabled") { Some(f) => f.to_string(), None => format!("{file}.disabled") };
    fs::rename(dir.join(file), dir.join(&to))?;
    Ok(to)
}
pub fn remove(root: &Path, id: &str, file: &str) -> Res<()> { util::remove(&mods_dir(root, id)?.join(safe_jar(file)?)) }

/// Скачивает план с проверкой sha1 в папку сборки `sub`; `ext` — допустимое расширение.
pub fn install_plan(root: &Path, id: &str, plan: &[File], sub: &str, ext: &str, emit: Emit, cancel: &Cancel) -> Res<Vec<String>> {
    let dir = inst_dir(root, id)?.join(sub);
    fs::create_dir_all(&dir)?;
    for p in plan {
        if !safe_name(&p.name)?.to_lowercase().ends_with(ext) { bail!("Недопустимое имя файла: {}", p.name) }
        if !p.url.starts_with(CDN) { bail!("Недоверенный источник файла: {}", p.url) }
    }
    let t = Tracker::new(emit);
    t.begin("Установка", 1.0);
    t.work(plan.len() as u64, plan.iter().map(|p| p.size).sum());
    for p in plan {
        net::download(&p.url, &dir.join(&p.name), &Sum::sha1(&p.sha1), cancel, false, &|n| t.bytes(n))?;
        t.file();
    }
    Ok(plan.iter().map(|p| p.name.clone()).collect())
}
pub fn install_quiet(root: &Path, id: &str, plan: &[File]) -> Res<Vec<String>> { install_plan(root, id, plan, "mods", ".jar", Box::new(|_| {}), &Cancel::default()) }

pub fn check_updates(root: &Path, id: &str, loader: &str, mc: &str) -> Res<Value> {
    let rows: Vec<Value> = list(root, id, false)?.into_iter().filter(|r| r["enabled"] == true).collect();
    let hashes: Vec<String> = rows.iter().map(|r| st(r, "sha1").into()).collect();
    let upd = modrinth::updates(&hashes, loader, mc)?;
    let out: Map<String, Value> = rows.iter().filter_map(|r| Some((st(r, "file").to_string(), upd.get(st(r, "sha1"))?.clone()))).collect();
    Ok(out.into())
}
/// Обновление одного мода: новый файл скачан и проверен — старый удаляется.
pub fn apply_update(root: &Path, id: &str, file: &str, u: &Value) -> Res<String> {
    safe_jar(file)?;
    let f = File { name: st(u, "file").into(), url: st(u, "url").into(), sha1: st(u, "sha1").into(), size: u["size"].as_u64().unwrap_or(0) };
    install_quiet(root, id, std::slice::from_ref(&f))?;
    if f.name != file { remove(root, id, file)? }
    Ok(f.name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;

    #[test]
    fn list_toggle_remove() {
        let r = temp("mods");
        let d = mods_dir(&r, "a").unwrap();
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("x.jar"), "abc").unwrap();
        fs::write(d.join("readme.txt"), "").unwrap();
        let l = list(&r, "a", false).unwrap();
        assert_eq!((l.len(), &l[0]["sha1"]), (1, &json!("a9993e364706816aba3e25717850c26c9cd0d89d")));
        assert_eq!(toggle(&r, "a", "x.jar").unwrap(), "x.jar.disabled");
        assert_eq!(list(&r, "a", false).unwrap()[0]["enabled"], false);
        assert_eq!(toggle(&r, "a", "x.jar.disabled").unwrap(), "x.jar");
        assert!(toggle(&r, "a", "..\\x.jar").is_err());
        assert!(remove(&r, "a", "readme.txt").is_err());
        remove(&r, "a", "x.jar").unwrap();
        assert!(list(&r, "a", false).unwrap().is_empty());
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn foreign_source_is_refused() {
        let r = temp("mods-src");
        let f = |name: &str, url: &str| [File { name: name.into(), url: url.into(), sha1: String::new(), size: 0 }];
        assert!(install_quiet(&r, "a", &f("x.jar", "https://evil.example/x.jar")).unwrap_err().to_string().contains("Недоверенный"));
        assert!(install_quiet(&r, "a", &f("../x.jar", "https://cdn.modrinth.com/x.jar")).is_err());
        assert!(install_quiet(&r, "a", &f("x.exe", "https://cdn.modrinth.com/x.exe")).is_err());
        fs::remove_dir_all(r).unwrap();
    }
}
