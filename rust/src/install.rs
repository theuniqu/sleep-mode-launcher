//! Установка Minecraft: клиент, библиотеки, ресурсы. Повторный вызов докачивает недостающее или битое.
use crate::{error::Res, net::{self, Cancel, Sum}, progress::{ensure, Item, Tracker}, util::{arr, inside, read_json, st}, versions::jar_path};
use serde_json::Value;
use std::{collections::HashSet, fs, path::{Path, PathBuf}};

/// Правила «allow/disallow» из version.json: `feats` — включённые возможности запуска.
pub fn rule_ok(rules: &Value, feats: &[&str]) -> bool {
    let Some(list) = rules.as_array().filter(|r| !r.is_empty()) else { return true };
    let mut ok = false;
    for r in list {
        let os = r["os"]["name"].as_str().is_none_or(|n| n == "windows") && r["os"]["arch"].as_str().is_none_or(|a| a != "x86");
        let features = r["features"].as_object().is_none_or(|f| f.iter().all(|(k, v)| feats.contains(&k.as_str()) == v.as_bool().unwrap_or(false)));
        if os && features { ok = r["action"] == "allow" }
    }
    ok
}

/// g:a:v[:classifier][@ext] → путь в maven-репозитории.
pub fn maven_path(coord: &str) -> String {
    let (name, ext) = coord.split_once('@').unwrap_or((coord, "jar"));
    let p: Vec<&str> = name.split(':').collect();
    let at = |i: usize| p.get(i).copied().unwrap_or("");
    let cls = p.get(3).map(|c| format!("-{c}")).unwrap_or_default();
    format!("{}/{}/{}/{}-{}{cls}.{ext}", at(0).replace('.', "/"), at(1), at(2), at(1), at(2))
}
/// Имя без версии: по нему находятся повторы.
fn ga_key(coord: &str) -> String {
    coord.split('@').next().unwrap_or("").split(':').enumerate().filter(|(i, _)| *i != 2).map(|(_, s)| s).collect::<Vec<_>>().join(":")
}

pub struct Native { pub file: PathBuf, pub exclude: Vec<String> }
#[derive(Default)]
pub struct Plan { pub items: Vec<Item>, pub cp: Vec<PathBuf>, pub natives: Vec<Native> }

/// Что скачать, что положить в classpath и что распаковать (старые версии).
pub fn plan(root: &Path, vj: &Value) -> Res<Plan> {
    let libs = root.join("libraries");
    let mut out = Plan::default();
    let mut seen = HashSet::new();
    for lib in arr(vj, "libraries") {
        if !rule_ok(&lib["rules"], &[]) { continue }
        let name = st(lib, "name");
        if let Some(cls) = lib["natives"]["windows"].as_str() {
            let c = &lib["downloads"]["classifiers"][cls.replace("${arch}", "64")];
            if c.is_object() {
                let file = inside(&libs, st(c, "path"))?;
                out.items.push(Item { url: st(c, "url").into(), dest: file.clone(), sum: Sum::sha1(st(c, "sha1")), size: c["size"].as_u64().unwrap_or(0) });
                out.natives.push(Native { file, exclude: arr(&lib["extract"], "exclude").iter().filter_map(|x| x.as_str().map(Into::into)).collect() });
            }
        }
        let (path, url, src) = if lib["downloads"].is_object() {
            let a = &lib["downloads"]["artifact"];
            (st(a, "path").to_string(), st(a, "url").to_string(), a)
        } else { // формат Fabric и Quilt: имя + репозиторий
            let p = maven_path(name);
            let base = lib["url"].as_str().unwrap_or("https://libraries.minecraft.net/").trim_end_matches('/');
            (p.clone(), format!("{base}/{p}"), lib)
        };
        if path.is_empty() { continue }
        let file = inside(&libs, &path)?;
        if url.is_empty() {
            // файл уже создан установщиком Forge: качать нечего, но в classpath он нужен
            if !lib["downloads"].is_object() || !file.exists() { continue }
        } else {
            out.items.push(Item { url, dest: file.clone(), sum: Sum::sha1(st(src, "sha1")), size: src["size"].as_u64().unwrap_or(0) });
        }
        // у повторов побеждает первый: это профиль загрузчика
        if seen.insert(ga_key(name)) { out.cp.push(file) }
    }
    Ok(out)
}

fn assets(root: &Path, vj: &Value, t: &Tracker, cancel: &Cancel, verify: bool) -> Res<()> {
    let ai = &vj["assetIndex"];
    if !ai.is_object() { return Ok(()) }
    let file = inside(&root.join("assets").join("indexes"), &format!("{}.json", st(ai, "id")))?;
    let sum = Sum::sha1(st(ai, "sha1"));
    if !net::file_valid(&file, &sum, ai["size"].as_u64().unwrap_or(0), true) { net::download(st(ai, "url"), &file, &sum, cancel, false, &|_| {})? }
    let idx = read_json(&file).ok_or("Повреждён список ресурсов игры")?;
    let objects = root.join("assets").join("objects");
    let list: Vec<(&String, String, u64)> = idx["objects"].as_object().into_iter().flatten()
        .filter(|(_, o)| st(o, "hash").len() == 40 && st(o, "hash").bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|(n, o)| { let h = st(o, "hash"); (n, format!("{}/{h}", &h[..2]), o["size"].as_u64().unwrap_or(0)) }).collect();
    let items: Vec<Item> = list.iter().map(|(_, p, size)| Item {
        url: format!("https://resources.download.minecraft.net/{p}"), dest: objects.join(p), sum: Sum::sha1(&p[3..]), size: *size }).collect();
    ensure(&items, t, cancel, verify, 16)?;
    // до 1.7 игра читает ресурсы по обычным путям
    if idx["virtual"] == true && idx["map_to_resources"] != true {
        let base = root.join("assets").join("virtual").join(st(ai, "id"));
        for (name, p, _) in &list {
            let dst = inside(&base, name)?;
            if !dst.exists() { fs::create_dir_all(dst.parent().unwrap_or(&base))?; fs::copy(objects.join(p), dst)?; }
        }
    }
    Ok(())
}

/// Клиент, библиотеки и ресурсы версии.
pub fn game(root: &Path, vj: &Value, t: &Tracker, cancel: &Cancel, verify: bool) -> Res<()> {
    let mut items = plan(root, vj)?.items;
    t.begin("Загрузка клиента и библиотек", 0.25);
    let c = &vj["downloads"]["client"];
    if c.is_object() { items.push(Item { url: st(c, "url").into(), dest: jar_path(root, st(vj, "_base")), sum: Sum::sha1(st(c, "sha1")), size: c["size"].as_u64().unwrap_or(0) }) }
    ensure(&items, t, cancel, verify, 8)?;
    t.begin("Загрузка ресурсов", 0.45);
    assets(root, vj, t, cancel, verify)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rules() {
        assert!(rule_ok(&Value::Null, &[]));
        assert!(!rule_ok(&json!([{ "action": "allow" }, { "action": "disallow", "os": { "name": "windows" } }]), &[]));
        assert!(!rule_ok(&json!([{ "action": "allow", "os": { "name": "osx" } }]), &[]));
        let r = json!([{ "action": "allow", "features": { "is_demo_user": true } }]);
        assert!(rule_ok(&r, &["is_demo_user"]));
        assert!(!rule_ok(&r, &[]));
    }
    #[test]
    fn maven() {
        assert_eq!(maven_path("net.fabricmc:fabric-loader:0.16.9"), "net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar");
        assert_eq!(maven_path("org.lwjgl:lwjgl:3.3.3:natives-windows"), "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar");
        assert_eq!(maven_path("a.b:c:1.0@zip"), "a/b/c/1.0/c-1.0.zip");
    }
    #[test]
    fn loader_library_wins() {
        let vj = json!({ "libraries": [
            { "name": "org.ow2.asm:asm:9.7", "downloads": { "artifact": { "path": "asm/9.7.jar", "url": "u1", "sha1": "a", "size": 1 } } },
            { "name": "org.ow2.asm:asm:9.2", "downloads": { "artifact": { "path": "asm/9.2.jar", "url": "u2", "sha1": "b", "size": 1 } } }] });
        let p = plan(Path::new("r"), &vj).unwrap();
        assert_eq!((p.items.len(), p.cp.len()), (2, 1));
        assert!(p.cp[0].ends_with("9.7.jar"));
        let evil = json!({ "libraries": [{ "name": "a:b:1", "downloads": { "artifact": { "path": "../../x.exe", "url": "u" } } }] });
        assert!(plan(Path::new("r"), &evil).is_err());
    }
}
