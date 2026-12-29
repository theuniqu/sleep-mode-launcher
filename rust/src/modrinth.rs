//! Modrinth API v2 (без ключа).
use crate::{bail, error::Res, net::{self, Cancel}, util::{arr, st}};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const MR: &str = "https://api.modrinth.com/v2";
/// Файлы ставятся только отсюда.
pub const CDN: &str = "https://cdn.modrinth.com/";

fn enc(s: &str) -> String { percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string() }
fn jenc(v: Value) -> String { enc(&v.to_string()) }

pub fn search(q: &Value) -> Res<Value> {
    let kind = match st(q, "type") { k @ ("modpack" | "shader" | "resourcepack") => k, _ => "mod" };
    let sort = match st(q, "sort") { s @ ("downloads" | "follows" | "newest" | "updated") => s, _ => "relevance" };
    let mut facets = vec![json!([format!("project_type:{kind}")])];
    let mut facet = |name: &str, v: &str| if !v.is_empty() { facets.push(json!([format!("{name}:{v}")])) };
    if kind == "mod" && st(q, "loader") != "vanilla" { facet("categories", st(q, "loader")) }
    facet("versions", st(q, "mc"));
    facet("categories", st(q, "category"));
    let (offset, limit) = (q["offset"].as_u64().unwrap_or(0), q["limit"].as_u64().unwrap_or(20).min(100));
    let r = net::get_json(&format!("{MR}/search?query={}&facets={}&index={sort}&offset={offset}&limit={limit}", enc(st(q, "query")), jenc(facets.into())), &Cancel::default())?;
    let hits: Vec<Value> = arr(&r, "hits").iter().map(|h| json!({
        "source": "modrinth", "id": h["project_id"], "slug": h["slug"], "title": h["title"], "description": h["description"], "author": h["author"], "icon": h["icon_url"],
        "downloads": h["downloads"], "follows": h["follows"], "categories": arr(h, "display_categories"), "versions": arr(h, "versions"), "updated": h["date_modified"] })).collect();
    Ok(json!({ "total": r["total_hits"], "hits": hits }))
}

/// Версии проекта под загрузчик и версию Minecraft; пустая строка — без фильтра.
pub fn versions(project: &str, loader: &str, mc: &str, cancel: &Cancel) -> Res<Vec<Value>> {
    let mut q = vec![];
    if !loader.is_empty() && loader != "vanilla" { q.push(format!("loaders={}", jenc(json!([loader])))) }
    if !mc.is_empty() { q.push(format!("game_versions={}", jenc(json!([mc])))) }
    let r = net::get_json(&format!("{MR}/project/{}/version{}{}", enc(project), if q.is_empty() { "" } else { "?" }, q.join("&")), cancel)?;
    Ok(r.as_array().cloned().unwrap_or_default())
}
/// Релиз важнее беты; списки приходят от новых к старым.
pub fn newest(list: &[Value]) -> Option<&Value> { list.iter().find(|v| v["version_type"] == "release").or(list.first()) }
pub fn primary_file(v: &Value) -> Res<&Value> {
    let f = arr(v, "files");
    f.iter().find(|x| x["primary"] == true).or(f.first()).ok_or_else(|| "У версии на Modrinth нет файлов".into())
}

#[derive(Clone, Debug)]
pub struct File { pub name: String, pub url: String, pub sha1: String, pub size: u64 }
impl File {
    pub fn of(f: &Value) -> File { File { name: st(f, "filename").into(), url: st(f, "url").into(), sha1: st(&f["hashes"], "sha1").into(), size: f["size"].as_u64().unwrap_or(0) } }
}

/// Шейдеры и ресурс-паки: один .zip под версию игры, без загрузчика и зависимостей.
pub fn plan_zip(project: &str, mc: &str) -> Res<Vec<File>> {
    let zip = |f: &&Value| st(f, "filename").to_lowercase().ends_with(".zip");
    let vs: Vec<Value> = versions(project, "", mc, &Cancel::default())?.into_iter().filter(|v| arr(v, "files").iter().any(|f| zip(&f))).collect();
    let Some(v) = newest(&vs) else { bail!("Нет файла под версию {mc} — попробуйте отключить фильтр «Для выбранной сборки»") };
    let files: Vec<&Value> = arr(v, "files").iter().filter(zip).collect();
    Ok(vec![File::of(files.iter().find(|f| f["primary"] == true).unwrap_or(&files[0]))])
}

/// Сам мод и обязательные зависимости (глубина до 3), без повторов и уже стоящих.
pub fn plan(project: &str, loader: &str, mc: &str, mut have: HashSet<String>, cancel: &Cancel) -> Res<Vec<File>> {
    let mut out = vec![];
    walk(project, None, 0, (loader, mc), &mut have, &mut out, cancel)?;
    Ok(out)
}
fn walk(pid: &str, version: Option<&str>, depth: u8, at: (&str, &str), have: &mut HashSet<String>, out: &mut Vec<File>, cancel: &Cancel) -> Res<()> {
    if depth > 3 || !have.insert(pid.into()) { return Ok(()) }
    let v = match version {
        Some(id) => Some(net::get_json(&format!("{MR}/version/{}", enc(id)), cancel)?),
        None => newest(&versions(pid, at.0, at.1, cancel)?).cloned(),
    };
    let Some(v) = v else { if depth == 0 { bail!("Нет версии под {} {}", at.0, at.1) } return Ok(()) };
    out.push(File::of(primary_file(&v)?));
    for d in arr(&v, "dependencies") {
        if let (true, Some(p)) = (d["dependency_type"] == "required", d["project_id"].as_str()) { walk(p, d["version_id"].as_str(), depth + 1, at, have, out, cancel)? }
    }
    Ok(())
}

fn by_hash(path: &str, hashes: &[String], extra: Value) -> Res<Map<String, Value>> {
    let mut body = json!({ "hashes": hashes, "algorithm": "sha1" });
    for (k, v) in extra.as_object().into_iter().flatten() { body[k] = v.clone() }
    Ok(net::post_json(&format!("{MR}/{path}"), &body, &Cancel::default())?.as_object().cloned().unwrap_or_default())
}
/// Список объектов по id, порциями.
fn by_ids(kind: &str, ids: &[String]) -> Res<Vec<Value>> {
    let mut out = vec![];
    for part in ids.chunks(80) { out.extend(net::get_json(&format!("{MR}/{kind}?ids={}", jenc(json!(part))), &Cancel::default())?.as_array().cloned().unwrap_or_default()) }
    Ok(out)
}
/// Версии проектов по их номерам; удалённых с Modrinth в ответе не будет.
pub fn versions_by_id(ids: &[String]) -> Res<Vec<Value>> { if ids.is_empty() { Ok(vec![]) } else { by_ids("versions", ids) } }
fn unique<'a>(it: impl Iterator<Item = &'a str>) -> Vec<String> { let mut seen = HashSet::new(); it.filter(|x| seen.insert(*x)).map(Into::into).collect() }

/// По sha1 файлов: что это за моды (названия и значки).
pub fn identify(hashes: &[String]) -> Res<HashMap<String, Value>> {
    if hashes.is_empty() { return Ok(HashMap::new()) }
    let vers = by_hash("version_files", hashes, json!({}))?;
    let projects = by_ids("projects", &unique(vers.values().map(|v| st(v, "project_id"))))?;
    Ok(vers.into_iter().map(|(h, v)| {
        let p = projects.iter().find(|p| p["id"] == v["project_id"]).unwrap_or(&Value::Null);
        let info = json!({ "projectId": v["project_id"], "versionId": v["id"], "title": p["title"], "icon": p["icon_url"], "version": v["version_number"], "slug": p["slug"] });
        (h, info)
    }).collect())
}

/// Для экспорта: прямая ссылка, sha512 и размер (только найденные).
pub fn files_by_sha1(hashes: &[String]) -> Res<HashMap<String, Value>> {
    let mut out = HashMap::new();
    for part in hashes.chunks(100) {
        for (h, v) in by_hash("version_files", part, json!({}))? {
            if let Some(f) = arr(&v, "files").iter().find(|f| f["hashes"]["sha1"] == h.as_str()) {
                if f["hashes"]["sha512"].is_string() && st(f, "url").starts_with(CDN) { out.insert(h, json!({ "url": f["url"], "sha512": f["hashes"]["sha512"], "size": f["size"] })); }
            }
        }
    }
    Ok(out)
}

/// {sha1 → новая версия} только для тех, где обновление есть.
pub fn updates(hashes: &[String], loader: &str, mc: &str) -> Res<HashMap<String, Value>> {
    if hashes.is_empty() { return Ok(HashMap::new()) }
    let mut extra = json!({ "game_versions": [mc] });
    if loader != "vanilla" { extra["loaders"] = json!([loader]) }
    let mut out = HashMap::new();
    for (h, v) in by_hash("version_files/update", hashes, extra)? {
        let f = primary_file(&v)?;
        if f["hashes"]["sha1"] != h.as_str() {
            out.insert(h, json!({ "versionId": v["id"], "version": v["version_number"], "file": f["filename"], "url": f["url"], "sha1": f["hashes"]["sha1"], "size": f["size"], "projectId": v["project_id"] }));
        }
    }
    Ok(out)
}

/// Файл → обязательные зависимости; моды без данных Modrinth пропускаются.
pub fn deps(rows: &[Value]) -> Res<Value> {
    let known: Vec<&Value> = rows.iter().filter(|r| r["info"].is_object()).collect();
    let enabled: HashSet<&str> = known.iter().filter(|r| r["enabled"] == true).map(|r| st(&r["info"], "projectId")).collect();
    let vs = by_ids("versions", &unique(known.iter().map(|r| st(&r["info"], "versionId"))))?;
    fn need(v: &Value) -> impl Iterator<Item = &str> { arr(v, "dependencies").iter().filter(|d| d["dependency_type"] == "required").filter_map(|d| d["project_id"].as_str()) }
    let projects = by_ids("projects", &unique(vs.iter().flat_map(need)))?;
    let mut out = Map::new();
    for v in &vs {
        let list: Vec<Value> = need(v).map(|id| {
            let title = projects.iter().find(|p| p["id"] == id).map_or(id, |p| st(p, "title"));
            json!({ "projectId": id, "title": title, "installed": enabled.contains(id) })
        }).collect();
        if let (false, Some(r)) = (list.is_empty(), known.iter().find(|r| r["info"]["versionId"] == v["id"])) { out.insert(st(r, "file").into(), list.into()); }
    }
    Ok(out.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_beats_beta() {
        let l = [json!({ "id": "b", "version_type": "beta" }), json!({ "id": "r", "version_type": "release" })];
        assert_eq!(newest(&l).unwrap()["id"], "r");
        assert_eq!(newest(&l[..1]).unwrap()["id"], "b");
        assert!(primary_file(&json!({ "files": [] })).is_err());
        assert_eq!(primary_file(&json!({ "files": [{ "url": "1" }, { "url": "2", "primary": true }] })).unwrap()["url"], "2");
    }
    #[test]
    fn query_is_escaped() { assert_eq!(jenc(json!(["a&b"])), "%5B%22a%26b%22%5D") }
}
