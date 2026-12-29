//! Сборки: проверка полей, копирование, ресурсы (шейдеры, текстуры), профили графики.
use crate::{bail, error::Res, loaders, mods::inst_dir, servers, shared, util::{self, cores, cut, ls, memory, now_ms, safe_name, st, uuid, valid_id, write_atomic}, versions};
use serde_json::{json, Map, Value};
use std::{collections::HashSet, fs, path::Path};

const COVERS: [&str; 6] = ["night", "dawn", "nether", "end", "deep", "taiga"];
const ICONS: [&str; 19] = ["cube", "moon", "pickaxe", "sword", "gem", "leaf", "flame", "bolt", "star", "heart", "mountain", "compass", "wave", "crown", "rocket", "tree", "forest", "trail", "houseguide"];

/// Черновик поверх существующей сборки (или новая). null в черновике сбрасывает поле; лишние поля отбрасываются.
pub fn normalize(draft: &Value, base: Option<&Value>) -> Res<Value> {
    let get = |k: &str| draft.get(k).or_else(|| base?.get(k)).cloned().unwrap_or(Value::Null);
    let text = |k: &str, max: usize| { let v = get(k); let s = cut(v.as_str().unwrap_or("").trim(), max); (!s.is_empty()).then_some(s) };
    let one_of = |k: &str, list: &[&str]| get(k).as_str().filter(|x| list.contains(x)).map(str::to_string);
    let Some(name) = text("name", 40) else { bail!("Введите название сборки") };
    let Some(mc) = text("mc", 40) else { bail!("Выберите версию игры") };
    versions::valid(&mc)?;
    let fresh = json!({ "id": uuid(), "created": now_ms(), "lastPlayed": null, "playedMs": 0 });
    let mut o: Map<String, Value> = ["id", "created", "lastPlayed", "playedMs"].iter().map(|k| (k.to_string(), base.unwrap_or(&fresh)[k].clone())).collect();
    let mut put = |k: &str, v: Option<Value>| if let Some(v) = v { o.insert(k.into(), v); };
    put("name", Some(name.into()));
    put("mc", Some(mc.into()));
    put("loader", Some(one_of("loader", &loaders::ALL).unwrap_or("vanilla".into()).into()));
    put("loaderVersion", text("loaderVersion", 40).map(Into::into));
    put("icon", Some(one_of("icon", &ICONS).unwrap_or("cube".into()).into()));
    put("cover", one_of("cover", &COVERS).map(Into::into));
    put("favorite", Some((get("favorite") == true).into()));
    put("ramMb", get("ramMb").as_f64().filter(|r| *r > 0.0).map(|r| (r.round().clamp(512.0, 65536.0) as u64).into()));
    put("javaPath", text("javaPath", 400).map(Into::into));
    put("jvmArgs", text("jvmArgs", 1000).map(Into::into));
    put("gfx", one_of("gfx", &["low", "medium", "max"]).map(Into::into));
    put("notes", text("notes", 300).map(Into::into));
    let servers = servers::clean(&get("servers"))?;
    put("servers", (!servers.is_empty()).then(|| servers.into()));
    put("share", base.map(|b| b["share"].clone()).filter(Value::is_object)); // связь с кодом друга меняет только сам лаунчер
    Ok(o.into())
}

/// Копия записи и файлов (без логов, отчётов о падениях и скриншотов).
pub fn duplicate(root: &Path, src: &Value) -> Res<Value> {
    let mut copy = src.clone();
    let id = uuid();
    let patch = json!({ "id": id, "name": cut(&format!("{} копия", st(src, "name")), 40), "created": now_ms(), "lastPlayed": null, "playedMs": 0, "favorite": false, "share": null });
    for (k, v) in patch.as_object().unwrap() { copy[k] = v.clone() }
    let (from, to) = (inst_dir(root, st(src, "id"))?, inst_dir(root, &id)?);
    if from.exists() { if let Err(e) = shared::clone_dir(&from, &to) { let _ = util::remove(&to); return Err(e) } }
    Ok(copy)
}

fn res_dir(kind: &str) -> Res<&'static str> { match kind { "shader" => Ok("shaderpacks"), "resourcepack" => Ok("resourcepacks"), _ => bail!("Неизвестный тип") } }
pub fn list_res(root: &Path, id: &str, kind: &str) -> Res<Value> {
    let dir = inst_dir(root, id)?.join(res_dir(kind)?);
    Ok(ls(&dir).into_iter().filter_map(|f| { let m = fs::metadata(dir.join(&f)).ok()?; Some(json!({ "file": f, "size": if m.is_dir() { 0 } else { m.len() }, "dir": m.is_dir() })) }).collect())
}
pub fn remove_res(root: &Path, id: &str, kind: &str, file: &str) -> Res<()> { util::remove(&inst_dir(root, id)?.join(res_dir(kind)?).join(safe_name(file)?)) }

const KEYS: [&str; 12] = ["renderDistance", "simulationDistance", "graphicsMode", "fancyGraphics", "maxFps", "particles", "entityShadows", "ao", "mipmapLevels", "biomeBlendRadius", "entityDistanceScaling", "enableVsync"];
fn profile(name: &str) -> Res<[&'static str; 12]> {
    Ok(match name {
        "low" => ["6", "5", "0", "false", "60", "2", "false", "false", "0", "0", "0.5", "false"],
        "medium" => ["10", "8", "1", "true", "120", "1", "true", "true", "2", "3", "1.0", "false"],
        "max" => ["20", "12", "1", "true", "260", "0", "true", "true", "4", "7", "1.5", "false"],
        _ => bail!("Неизвестный профиль графики"),
    })
}
/// Подсказка по железу: ОЗУ и число потоков процессора.
pub fn recommend() -> Value {
    let (gb, n) = (memory().0 as f64 / (1u64 << 30) as f64, cores());
    json!({ "profile": profile_for(gb, n), "ramGb": gb.round() as u64, "cores": n })
}
fn profile_for(gb: f64, cores: usize) -> &'static str { if gb < 8.0 || cores <= 4 { "low" } else if gb < 16.0 || cores <= 8 { "medium" } else { "max" } }

/// Записывает профиль в options.txt; остальные строки файла не трогает.
pub fn apply_profile(root: &Path, id: &str, name: &str) -> Res<usize> {
    let vals = profile(name)?;
    let file = inst_dir(root, id)?.join("options.txt");
    let old = fs::read_to_string(&file).unwrap_or_default();
    let mut seen = HashSet::new();
    let mut lines: Vec<String> = old.lines().map(|l| {
        match l.split_once(':').and_then(|(k, _)| KEYS.iter().position(|x| *x == k)) { Some(i) => { seen.insert(i); format!("{}:{}", KEYS[i], vals[i]) } None => l.to_string() }
    }).collect();
    lines.extend((0..KEYS.len()).filter(|i| !seen.contains(i)).map(|i| format!("{}:{}", KEYS[i], vals[i])));
    write_atomic(&file, (lines.join("\n") + "\n").as_bytes())?;
    Ok(KEYS.len())
}
/// Слабый ПК, и профиль ещё не выбирали: лёгкие настройки включаются один раз.
pub fn boost_if_weak(root: &Path, inst: &Value) -> bool {
    recommend()["profile"] == "low" && !inst["gfx"].is_string() && apply_profile(root, st(inst, "id"), "low").is_ok()
}

/// Для очистки и диагностики: что должно быть установлено.
pub fn targets(list: &[Value]) -> Vec<(String, String)> { list.iter().map(|i| (st(i, "mc").to_string(), i["loader"].as_str().unwrap_or("vanilla").to_string())).collect() }
pub fn open_dir(root: &Path, id: &str) -> Res<()> { let d = inst_dir(root, valid_id(id)?)?; fs::create_dir_all(&d)?; util::open_dir(&d); Ok(()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_is_cleaned() {
        let a = normalize(&json!({ "name": " Тест ", "mc": "1.21.1", "loader": "evil", "icon": "x", "ramMb": 99, "evil": 1, "id": "../x" }), None).unwrap();
        assert_eq!((st(&a, "name"), st(&a, "loader"), st(&a, "icon"), &a["ramMb"]), ("Тест", "vanilla", "cube", &json!(512)));
        assert!(a.get("evil").is_none() && valid_id(st(&a, "id")).is_ok());
        let b = normalize(&json!({ "id": "zzz", "ramMb": null, "notes": "н" }), Some(&a)).unwrap();
        assert!(b.get("ramMb").is_none() && b["id"] == a["id"] && b["notes"] == "н" && b["mc"] == "1.21.1");
        assert!(normalize(&json!({ "name": "x" }), None).is_err());
        assert!(normalize(&json!({ "name": "x", "mc": "../1" }), None).is_err());
    }
    #[test]
    fn profile_keeps_other_lines() {
        let r = util::temp("gfx");
        fs::create_dir_all(r.join("instances/a")).unwrap();
        let f = r.join("instances/a/options.txt");
        fs::write(&f, "lang:ru_ru\r\nmaxFps:30\n").unwrap();
        apply_profile(&r, "a", "low").unwrap();
        let t = fs::read_to_string(f).unwrap();
        assert!(t.starts_with("lang:ru_ru\nmaxFps:60\n") && t.contains("renderDistance:6\n"));
        assert_eq!((profile_for(6.0, 16), profile_for(12.0, 12), profile_for(32.0, 16)), ("low", "medium", "max"));
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn duplicate_copies_files() {
        let r = util::temp("dup");
        fs::create_dir_all(r.join("instances/a/config")).unwrap();
        fs::write(r.join("instances/a/config/x"), "1").unwrap();
        let c = duplicate(&r, &json!({ "id": "a", "name": "А", "mc": "1.21", "playedMs": 5 })).unwrap();
        assert_eq!((st(&c, "name"), &c["playedMs"]), ("А копия", &json!(0)));
        assert!(r.join("instances").join(st(&c, "id")).join("config/x").exists());
        fs::remove_dir_all(r).unwrap();
    }
}
