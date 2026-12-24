//! Очистка: находит данные, не нужные ни одной сборке. Нужным считается всё, на что ссылаются сборки и быстрый запуск;
//! если какую-то версию прочитать не удалось, общие файлы не трогаются вовсе.
use crate::{error::Res, install::maven_path, java, loaders, net::Cancel, util::{self, arr, ls, read_json, st}, versions::{self, json_path}};
use serde_json::{json, Map, Value};
use std::{collections::HashSet, fs, path::{Path, PathBuf}};

struct Item { cat: &'static str, label: String, path: PathBuf, size: u64 }

fn size(p: &Path) -> u64 {
    match fs::symlink_metadata(p) { Ok(m) if m.is_dir() => ls(p).iter().map(|n| size(&p.join(n))).sum(), Ok(m) => m.len(), Err(_) => 0 }
}
fn is_profile(loader: &str, name: &str) -> bool {
    let n = name.to_lowercase();
    match loader { "fabric" => n.starts_with("fabric-loader-"), "quilt" => n.starts_with("quilt-loader-"), "neoforge" => n.contains("neoforge"), "forge" => n.contains("forge") && !n.contains("neoforge"), _ => false }
}

#[derive(Default)]
struct Keep { versions: HashSet<String>, libs: HashSet<String>, assets: HashSet<String>, java: HashSet<u32>, forge: bool, unsure: bool }

fn keep(root: &Path, targets: &[(String, String)]) -> Keep {
    let mut k = Keep::default();
    let all = ls(&root.join("versions"));
    for (mc, loader) in targets.iter().filter(|t| !t.0.is_empty()) {
        let mark = read_json(&loaders::mark_path(root, loader, mc)).map(|m| st(&m, "id").to_string());
        let profiles = all.iter().filter(|n| is_profile(loader, n) && read_json(&json_path(root, n)).is_some_and(|j| j["inheritsFrom"] == mc.as_str())).cloned();
        k.forge |= matches!(loader.as_str(), "forge" | "neoforge");
        for id in [mc.clone()].into_iter().chain(mark).chain(profiles).filter(|i| !i.is_empty()) {
            let there = json_path(root, &id).exists();
            k.versions.insert(id.clone());
            let vj = match versions::resolve(root, &id, &Cancel::default()) { Ok(v) => v, Err(_) => { k.unsure |= there; continue } };
            for x in ["_base", "inheritsFrom"] { if let Some(v) = vj[x].as_str() { k.versions.insert(v.into()); } }
            if let Some(a) = vj["assetIndex"]["id"].as_str() { k.assets.insert(a.into()); }
            k.java.insert(java::required(&vj));
            for l in arr(&vj, "libraries") {
                let d = &l["downloads"];
                if !d.is_object() { k.libs.insert(maven_path(st(l, "name"))); }
                for a in d["classifiers"].as_object().into_iter().flatten().map(|x| x.1).chain([&d["artifact"]]) { if let Some(p) = a["path"].as_str() { k.libs.insert(p.into()); } }
            }
        }
    }
    k
}

fn walk(dir: &Path, rel: &str, f: &mut dyn FnMut(&Path, &str)) {
    for n in ls(dir) { let (p, r) = (dir.join(&n), if rel.is_empty() { n } else { format!("{rel}/{n}") }); if p.is_dir() { walk(&p, &r, f) } else { f(&p, &r) } }
}

fn find(root: &Path, targets: &[(String, String)]) -> Vec<Item> {
    let k = keep(root, targets);
    let mut out = vec![];
    let mut add = |cat, label: String, path: PathBuf| { let size = size(&path); out.push(Item { cat, label, path, size }) };
    let vdir = root.join("versions");
    for n in ls(&vdir).into_iter().filter(|n| !k.versions.contains(n)) { add("versions", format!("Версия {n}"), vdir.join(&n)) }
    if !k.unsure {
        // эти файлы создают установщики Forge и NeoForge, в списке библиотек их нет
        const MADE: [&str; 4] = ["net/minecraftforge/", "net/neoforged/", "de/oceanlabs/", "net/minecraft/"];
        walk(&root.join("libraries"), "", &mut |p, r| if !k.libs.contains(r) && !(k.forge && MADE.iter().any(|m| r.starts_with(m))) { add("libraries", format!("Библиотека {r}"), p.into()) });
        let (idx, obj) = (root.join("assets").join("indexes"), root.join("assets").join("objects"));
        let mut need = HashSet::new();
        let mut readable = !k.assets.is_empty();
        for f in ls(&idx) {
            let id = f.trim_end_matches(".json");
            if !k.assets.contains(id) { add("assets", format!("Индекс ресурсов {id}"), idx.join(&f)); continue }
            match read_json(&idx.join(&f)) { Some(j) => need.extend(j["objects"].as_object().into_iter().flatten().map(|o| st(o.1, "hash").to_string())), None => readable = false }
        }
        if readable { for sub in ls(&obj) { for h in ls(&obj.join(&sub)) { if !need.contains(&h) { add("assets", format!("Ресурс {}", util::cut(&h, 8)), obj.join(&sub).join(&h)) } } } }
        if !k.java.is_empty() { for j in java::installed(root).into_iter().filter(|j| !k.java.contains(&j.major)) { add("java", format!("Java {} ({})", j.major, j.version), java::runtimes(root).join(&j.id)) } }
    }
    for s in ["installers", "packs"] { let d = root.join("cache").join(s); if d.exists() { add("cache", format!("Кэш: {s}"), d) } }
    let dl = java::runtimes(root).join("_download");
    if dl.exists() { add("cache", "Остатки загрузок Java".into(), dl) }
    out
}

pub fn scan(root: &Path, targets: &[(String, String)]) -> Value {
    let items = find(root, targets);
    let mut cats: Map<String, Value> = Map::new();
    for i in &items { let c = cats.entry(i.cat).or_insert(json!({ "size": 0, "count": 0 })); c["size"] = (c["size"].as_u64().unwrap_or(0) + i.size).into(); c["count"] = (c["count"].as_u64().unwrap_or(0) + 1).into() }
    let rows: Vec<Value> = items.iter().map(|i| json!({ "cat": i.cat, "label": i.label, "size": i.size, "path": i.path.strip_prefix(root).unwrap_or(&i.path).to_string_lossy().replace('\\', "/") })).collect();
    json!({ "cats": cats, "total": items.iter().map(|i| i.size).sum::<u64>(), "items": rows })
}

fn prune_empty(d: &Path) { for n in ls(d) { let p = d.join(n); if p.is_dir() { prune_empty(&p); let _ = fs::remove_dir(&p); } } }

/// Удаляет только выбранные категории; список находится заново, интерфейсу не доверяем.
pub fn run(root: &Path, targets: &[(String, String)], cats: &[Value]) -> Res<Value> {
    let (mut freed, mut removed) = (0, 0);
    for i in find(root, targets) { if cats.iter().any(|c| c == i.cat) && util::remove(&i.path).is_ok() { freed += i.size; removed += 1 } }
    for d in [root.join("assets").join("objects"), root.join("libraries")] { prune_empty(&d) }
    Ok(json!({ "freed": freed, "removed": removed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_only_unused() {
        let r = util::temp("clean");
        let put = |p: &str, t: &str| util::write_atomic(&r.join(p), t.as_bytes()).unwrap();
        // каталога Mojang нет, поэтому версия читается с диска
        put("versions/t-1/t-1.json", r#"{"id":"t-1","assetIndex":{"id":"5"},"libraries":[{"name":"a:b:1"}]}"#);
        put("versions/t-0/t-0.json", "{}");
        put("libraries/a/b/1/b-1.jar", "keep");
        put("libraries/a/b/0/b-0.jar", "old");
        put("assets/indexes/5.json", r#"{"objects":{"x":{"hash":"aa11"}}}"#);
        put("assets/objects/aa/aa11", "keep");
        put("assets/objects/bb/bb22", "old");
        put("cache/packs/x.mrpack", "x");
        put("cache/version_manifest_v2.json", r#"{"versions":[]}"#);
        let t = [("t-1".to_string(), "vanilla".to_string())];
        let s = scan(&r, &t);
        assert_eq!(["versions", "libraries", "assets", "cache"].map(|c| s["cats"][c]["count"].as_u64().unwrap()), [1, 1, 1, 1]);
        run(&r, &t, &[json!("versions"), json!("libraries"), json!("assets")]).unwrap();
        assert!(r.join("libraries/a/b/1/b-1.jar").exists() && r.join("assets/objects/aa/aa11").exists() && r.join("cache/packs/x.mrpack").exists());
        assert!(!r.join("libraries/a/b/0").exists() && !r.join("assets/objects/bb").exists() && !r.join("versions/t-0").exists());
        // нечитаемая нужная версия: общие файлы не трогаем
        put("versions/t-1/t-1.json", "{oops");
        put("libraries/z.jar", "z");
        assert!(scan(&r, &t)["cats"].get("libraries").is_none());
        assert!(is_profile("forge", "1.20.1-forge-47") && !is_profile("forge", "neoforge-21"));
        fs::remove_dir_all(r).unwrap();
    }
}
