//! Код для друзей: строка, по которой у друга собирается такая же сборка — версия, загрузчик, моды и серверы.
//! В коде только номера версий модов на Modrinth, поэтому файлы всегда приходят с Modrinth, а не от того, кто прислал код.
use crate::{addons::{BORYA, MOD_SWITCH}, bail, error::Res, instances, loaders, modrinth, mods, net::Cancel, progress::Emit, servers, store::{Store, INSTANCES}, util::{arr, cut, now_ms, safe_name, st, uuid, valid_id}, versions};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::Path};

const MARK: &str = "SMF1-";
const MAX_MODS: usize = 600;

fn pack(v: &Value) -> String {
    let mut b = v.to_string().into_bytes();
    let sum = Sha256::digest(&b);
    b.extend(&sum[..4]); // обрезанный в чате код должен узнаваться сразу
    format!("{MARK}{}", B64.encode(b))
}
/// Проверяет код и приводит его к известным полям: присланному тексту доверять нельзя.
pub fn read(code: &str) -> Res<Value> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let Some(body) = code.strip_prefix(MARK).filter(|b| b.len() < 20_000) else { bail!("Это не код для друзей: он начинается с {MARK}") };
    let broken = || "Код повреждён: скопируйте его целиком";
    let b = B64.decode(body).map_err(|_| broken())?;
    let Some((b, sum)) = b.split_last_chunk::<4>() else { bail!("{}", broken()) };
    if Sha256::digest(b)[..4] != sum[..] { bail!("{}", broken()) }
    let v: Value = serde_json::from_slice(b).map_err(|_| broken())?;
    let (loader, ids) = (st(&v, "l"), st(&v, "m"));
    if !loaders::ALL.contains(&loader) || ids.len() % 8 != 0 || ids.len() > MAX_MODS * 8 || !ids.bytes().all(|c| c.is_ascii_alphanumeric()) { bail!("{}", broken()) }
    let text = |k: &str, max: usize| cut(st(&v, k).trim(), max);
    let lv = text("lv", 40);
    if !re_version(&lv) { bail!("{}", broken()) }
    Ok(json!({
        "share": valid_id(st(&v, "s"))?, "rev": v["r"].as_u64().unwrap_or(0), "name": if text("n", 40).is_empty() { "Сборка друга".into() } else { text("n", 40) },
        "mc": versions::valid(st(&v, "mc"))?, "loader": loader, "loaderVersion": lv,
        "mods": ids.as_bytes().chunks(8).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>(),
        "borya": v["b"] == true, "modswitch": v["w"] == true, "missing": arr(&v, "x").iter().filter_map(Value::as_str).take(50).map(|x| cut(x, 80)).collect::<Vec<_>>(), "servers": servers::clean(&v["srv"])?,
    }))
}
fn re_version(s: &str) -> bool { s.len() <= 40 && s.bytes().all(|c| c.is_ascii_alphanumeric() || b".+-_".contains(&c)) }

/// Код для сборки: {code, mods, missing}. Отключённые моды не передаются.
pub fn share(store: &Store, id: &str) -> Res<Value> {
    let root = store.game_root();
    let inst = store.instance(id)?;
    let (borya, switch) = (BORYA.status(&root, &inst), MOD_SWITCH.status(&root, &inst));
    let own: Vec<&str> = [&borya, &switch].iter().filter_map(|s| s["file"].as_str()).collect();
    let rows: Vec<Value> = mods::list(&root, id, true)?.into_iter().filter(|m| m["enabled"] == true && !own.contains(&st(m, "file"))).collect();
    let ids: Vec<String> = rows.iter().filter_map(|m| m["info"]["versionId"].as_str().map(Into::into)).collect();
    // у версии бывает несколько файлов, друг получит основной — остальное считается ненайденным
    let known: HashSet<String> = modrinth::versions_by_id(&ids)?.iter().filter_map(|v| Some(st(&modrinth::primary_file(v).ok()?["hashes"], "sha1").to_string())).collect();
    let (good, bad): (Vec<&Value>, Vec<&Value>) = rows.iter().partition(|m| known.contains(st(m, "sha1")) && st(&m["info"], "versionId").len() == 8);
    if good.len() > MAX_MODS { bail!("Слишком много модов для кода: больше {MAX_MODS}. Отправьте сборку файлом: «Миры» → «Экспорт в .mrpack»") }
    let missing: Vec<&str> = bad.iter().map(|m| st(m, "file")).take(50).collect();
    let share = match inst["share"]["id"].as_str() { Some(s) => s.to_string(), None => uuid() };
    let rev = now_ms();
    let loader = st(&inst, "loader");
    let lv = if loader == "vanilla" { String::new() } else { crate::packs::loader_version(&root, &inst)? };
    let code = pack(&json!({ "s": share, "r": rev, "n": inst["name"], "mc": inst["mc"], "l": loader, "lv": lv, "m": good.iter().map(|m| st(&m["info"], "versionId")).collect::<String>(),
        "b": borya["enabled"], "w": switch["enabled"], "x": missing, "srv": servers::clean(&inst["servers"])? }));
    let mut s = if inst["share"].is_object() { inst["share"].clone() } else { json!({ "files": [] }) };
    s["id"] = share.into();
    s["rev"] = rev.into();
    store.patch_instance(id, json!({ "share": s }))?;
    Ok(json!({ "code": code, "mods": good.len(), "missing": missing }))
}

/// Что внутри кода и есть ли уже такая сборка.
pub fn preview(store: &Store, code: &str) -> Res<Value> {
    let c = read(code)?;
    let have = store.list(INSTANCES).into_iter().find(|i| i["share"]["id"] == c["share"]);
    Ok(json!({ "name": c["name"], "mc": c["mc"], "loader": c["loader"], "mods": arr(&c, "mods").len(), "missing": c["missing"], "servers": c["servers"], "borya": c["borya"],
        "update": have.as_ref().map(|i| &i["name"]), "instanceId": have.as_ref().map(|i| &i["id"]), "mcFrom": have.as_ref().map(|i| &i["mc"]) }))
}

/// Собирает сборку по коду или обновляет уже собранную. Свои моды игрока, которых в коде не было, остаются.
pub fn join(store: &Store, code: &str, emit: Emit) -> Res<Value> {
    let c = read(code)?;
    let root = store.game_root();
    let ids: Vec<String> = arr(&c, "mods").iter().filter_map(|x| x.as_str().map(Into::into)).collect();
    let found = modrinth::versions_by_id(&ids)?;
    let mut plan = vec![];
    for v in &found {
        let f = modrinth::File::of(modrinth::primary_file(v)?);
        if !safe_name(&f.name)?.to_lowercase().ends_with(".jar") { bail!("В коде есть файл, который не является модом") }
        plan.push((st(v, "project_id").to_string(), f));
    }
    let old = store.list(INSTANCES).into_iter().find(|i| i["share"]["id"] == c["share"]);
    if let Some(o) = &old { if o["share"]["rev"].as_u64().unwrap_or(0) > c["rev"].as_u64().unwrap_or(0) { bail!("Этот код старее вашей сборки «{}»: попросите друга прислать новый", st(o, "name")) } }
    let draft = json!({ "name": old.as_ref().map_or(&c["name"], |o| &o["name"]), "mc": c["mc"], "loader": c["loader"], "loaderVersion": c["loaderVersion"], "servers": merge(old.as_ref(), &c)? });
    let mut inst = instances::normalize(&draft, old.as_ref())?;
    let id = st(&inst, "id").to_string();
    let apply = |inst: &mut Value| -> Res<Value> {
        let have = if old.is_some() { mods::list(&root, &id, true)? } else { vec![] };
        let off = |f: &str| f.trim_end_matches(".disabled").to_string();
        let need: Vec<modrinth::File> = plan.iter().filter(|(_, f)| !have.iter().any(|m| m["enabled"] == true && m["sha1"] == f.sha1.as_str())).map(|p| p.1.clone()).collect();
        mods::install_plan(&root, &id, &need, "mods", ".jar", emit, &Cancel::default())?;
        // лишнее убирается только после удачной загрузки: прошлые файлы из кода и другие версии тех же модов
        let names: HashSet<&str> = plan.iter().map(|(_, f)| f.name.as_str()).collect();
        let projects: HashSet<&str> = plan.iter().map(|(p, _)| p.as_str()).collect();
        let mine: HashSet<&str> = old.as_ref().map(|o| arr(&o["share"], "files").iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let shas: HashSet<&str> = plan.iter().map(|(_, f)| f.sha1.as_str()).collect();
        let mut removed = 0;
        for m in &have {
            let f = st(m, "file");
            let same = m["enabled"] == true && (names.contains(f) || shas.contains(st(m, "sha1")));
            if !same && (mine.contains(off(f).as_str()) || names.contains(off(f).as_str()) || projects.contains(m["info"]["projectId"].as_str().unwrap_or("-"))) { mods::remove(&root, &id, f)?; removed += 1; }
        }
        if c["borya"] == true { BORYA.install(&root, inst)? }
        if c["modswitch"] == true { MOD_SWITCH.install(&root, inst)? }
        inst["share"] = json!({ "id": c["share"], "rev": c["rev"], "files": plan.iter().map(|p| &p.1.name).collect::<Vec<_>>() });
        Ok(json!({ "added": need.len(), "removed": removed }))
    };
    let mut r = match apply(&mut inst) { Ok(r) => r, Err(e) => { if old.is_none() { let _ = clean_up(&root, &id); } return Err(e) } };
    store.update(INSTANCES, |l| { match l.iter_mut().find(|x| x["id"] == id.as_str()) { Some(x) => *x = inst.clone(), None => l.push(inst.clone()) } Ok(()) })?;
    r["instance"] = inst;
    r["updated"] = old.is_some().into();
    r["missing"] = c["missing"].clone();
    r["lost"] = (ids.len() - found.len()).into(); // версии, которые автор мода удалил с Modrinth
    Ok(r)
}
fn clean_up(root: &Path, id: &str) -> Res<()> { let d = mods::inst_dir(root, id)?; if d.exists() { fs::remove_dir_all(d)? } Ok(()) }
/// Серверы из кода — первыми, затем добавленные самим игроком.
fn merge(old: Option<&Value>, c: &Value) -> Res<Vec<Value>> {
    let all: Vec<Value> = arr(c, "servers").iter().chain(old.map_or(&[][..], |o| arr(o, "servers"))).cloned().collect();
    servers::clean(&json!(all))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;

    fn sample() -> Value { json!({ "s": "abc", "r": 5, "n": "Друзья", "mc": "1.21.1", "l": "vanilla", "lv": "", "m": "", "x": ["свой.jar"], "srv": [{ "name": "Наш", "address": "a.aternos.me" }] }) }
    #[test]
    fn code_round_trip_and_damage() {
        let code = pack(&sample());
        let r = read(&format!(" {}\n{} ", &code[..20], &code[20..])).unwrap(); // перенос строки в чате не мешает
        assert_eq!((&r["name"], &r["servers"][0]["address"], &r["missing"][0]), (&json!("Друзья"), &json!("a.aternos.me"), &json!("свой.jar")));
        assert!(read(&code[..code.len() - 6]).unwrap_err().to_string().contains("целиком") && read("привет").is_err());
        for (k, v) in [("l", json!("evil")), ("mc", json!("../../x")), ("m", json!("../../..")), ("m", json!("abc")), ("s", json!("../x")), ("lv", json!("../1")), ("srv", json!([{ "address": "--demo" }]))] {
            let mut x = sample(); x[k] = v; assert!(read(&pack(&x)).is_err(), "{k}");
        }
    }
    #[test]
    fn join_creates_then_updates_same_instance() {
        let r = temp("friends");
        let s = Store::at(r.join("d"));
        let j = join(&s, &pack(&sample()), Box::new(|_| {})).unwrap();
        assert_eq!((&j["updated"], s.list(INSTANCES).len()), (&json!(false), 1));
        let id = st(&j["instance"], "id").to_string();
        s.patch_instance(&id, json!({ "servers": [{ "name": "Мой", "address": "my.host" }], "name": "По-своему", "playedMs": 7 })).unwrap();
        let d = mods::mods_dir(&s.game_root(), &id).unwrap();
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("mine.jar"), "x").unwrap();
        let mut n = sample(); n["r"] = 9.into(); n["mc"] = "1.21.4".into();
        let j = join(&s, &pack(&n), Box::new(|_| {})).unwrap();
        let i = s.instance(&id).unwrap();
        assert_eq!((&j["updated"], &i["name"], &i["mc"], &i["playedMs"], arr(&i, "servers").len()), (&json!(true), &json!("По-своему"), &json!("1.21.4"), &json!(7), 2));
        assert!(d.join("mine.jar").exists());
        assert!(join(&s, &pack(&sample()), Box::new(|_| {})).unwrap_err().to_string().contains("старее"));
        // правка сборки не теряет связь с кодом
        assert_eq!(instances::normalize(&json!({ "id": id, "name": "X", "mc": "1.21.4" }), Some(&i)).unwrap()["share"]["id"], "abc");
        assert!(instances::duplicate(&s.game_root(), &i).unwrap()["share"].is_null());
        fs::remove_dir_all(r).unwrap();
    }
}
