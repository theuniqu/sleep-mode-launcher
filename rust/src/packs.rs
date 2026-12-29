//! Сборки: установка .mrpack (Modrinth) и .zip CurseForge, экспорт в .mrpack.
use crate::{bail, error::{Error, Res}, loaders, modrinth, mods::inst_dir, net::{self, Cancel, Sum}, progress::{pool, Emit, Tracker}, re, util::{arr, cut, inside, ls, read_json, safe_name, short_id, st}, versions};
use serde_json::{json, Value};
use std::{fs, io::{Cursor, Read, Seek, Write}, path::{Path, PathBuf}, sync::Mutex};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

pub trait Source: Read + Seek + Send {}
impl<T: Read + Seek + Send> Source for T {}

pub struct Pack { zip: ZipArchive<Box<dyn Source>>, curseforge: bool, pub name: String, pub mc: String, pub loader: String, pub loader_version: Option<String>, files: Vec<Value>, overrides: Vec<String> }

/// Какой загрузчик указан в зависимостях .mrpack.
const LOADER_KEYS: [(&str, &str); 4] = [("fabric-loader", "fabric"), ("quilt-loader", "quilt"), ("forge", "forge"), ("neoforge", "neoforge")];

pub fn open(file: &Path) -> Res<Pack> { inspect(Box::new(fs::File::open(file)?)) }
pub fn bundled(bytes: &'static [u8]) -> Res<Pack> { inspect(Box::new(Cursor::new(bytes))) }

fn entry_json(zip: &mut ZipArchive<Box<dyn Source>>, name: &str) -> Option<Value> {
    let mut s = Vec::new();
    zip.by_name(name).ok()?.take(32 << 20).read_to_end(&mut s).ok()?;
    serde_json::from_slice(&s).ok()
}
/// Определяет формат: .mrpack или .zip CurseForge.
fn inspect(src: Box<dyn Source>) -> Res<Pack> {
    let mut zip = ZipArchive::new(src)?;
    if let Some(m) = entry_json(&mut zip, "manifest.json").filter(|m| m["manifestType"] == "minecraftModpack" && m["minecraft"].is_object()) {
        let mc = versions::valid(st(&m["minecraft"], "version"))?.to_string();
        let list = arr(&m["minecraft"], "modLoaders");
        let id = list.iter().find(|l| l["primary"] == true).or(list.first()).map_or("", |l| st(l, "id"));
        let (loader, loader_version) = match re!(r"(?i)^(forge|neoforge|fabric|quilt)-(.+)$").captures(id) { Some(c) => (c[1].to_lowercase(), Some(c[2].to_string())), None => ("vanilla".into(), None) };
        return Ok(Pack {
            curseforge: true, name: st(&m, "name").into(), mc, loader, loader_version, files: arr(&m, "files").iter().filter(|f| f["required"] != false).cloned().collect(),
            overrides: vec![format!("{}/", m["overrides"].as_str().unwrap_or("overrides").trim_end_matches('/'))], zip,
        });
    }
    let Some(ix) = entry_json(&mut zip, "modrinth.index.json") else { bail!("В архиве нет modrinth.index.json") };
    let deps = &ix["dependencies"];
    let Some(mc) = deps["minecraft"].as_str() else { bail!("В сборке не указана версия Minecraft") };
    let l = LOADER_KEYS.iter().find(|(k, _)| deps[k].is_string());
    Ok(Pack {
        curseforge: false, name: st(&ix, "name").into(), mc: versions::valid(mc)?.into(), loader: l.map_or("vanilla", |l| l.1).into(), loader_version: l.map(|l| st(deps, l.0).into()),
        files: arr(&ix, "files").iter().filter(|f| f["env"]["client"] != "unsupported").cloned().collect(), overrides: vec!["overrides/".into(), "client-overrides/".into()], zip,
    })
}

/// Находит последнюю версию сборки на Modrinth и скачивает .mrpack.
pub fn fetch(root: &Path, project: &str) -> Res<PathBuf> {
    let c = Cancel::default();
    let vs = modrinth::versions(project, "", "", &c)?;
    let Some(v) = modrinth::newest(&vs) else { bail!("У сборки нет версий") };
    let f = modrinth::primary_file(v)?;
    let name = safe_name(st(f, "filename"))?;
    if !name.to_lowercase().ends_with(".mrpack") { bail!("Файл сборки не в формате .mrpack") }
    if !st(f, "url").starts_with(modrinth::CDN) { bail!("Недоверенный источник сборки") }
    let dest = root.join("cache").join("packs").join(name);
    net::download(st(f, "url"), &dest, &Sum::sha1(st(&f["hashes"], "sha1")), &c, false, &|_| {})?;
    Ok(dest)
}

/// Ставит файлы сборки в папку: {files, overrides, failed}.
pub fn apply(mut p: Pack, dir: &Path, emit: Emit, cancel: &Cancel) -> Res<Value> {
    fs::create_dir_all(dir)?;
    let t = Tracker::new(emit);
    let failed = if p.curseforge { curseforge_files(&p.files, dir, &t, cancel)? } else { modrinth_files(&p.files, dir, &t, cancel)?; vec![] };
    let mut n = 0;
    for i in 0..p.zip.len() {
        let mut e = p.zip.by_index(i)?;
        let name = e.name().replace('\\', "/");
        let Some(rel) = p.overrides.iter().find_map(|x| name.strip_prefix(x.as_str())) else { continue };
        if e.is_dir() || rel.is_empty() { continue }
        let dest = inside(dir, rel)?;
        if let Some(d) = dest.parent() { fs::create_dir_all(d)? }
        std::io::copy(&mut e, &mut fs::File::create(dest)?)?;
        n += 1;
    }
    Ok(json!({ "files": p.files.len() - failed.len(), "overrides": n, "failed": failed }))
}

fn modrinth_files(files: &[Value], dir: &Path, t: &Tracker, cancel: &Cancel) -> Res<()> {
    t.begin("Загрузка файлов сборки", 1.0);
    let size = |f: &Value| f["fileSize"].as_u64().unwrap_or(0);
    t.work(files.len() as u64, files.iter().map(size).sum());
    pool(files, 6, cancel, |f| {
        let dest = inside(dir, st(f, "path"))?;
        let trusted = re!(r"^https://(cdn\.modrinth\.com|github\.com|raw\.githubusercontent\.com|gitlab\.com)/");
        let Some(url) = arr(f, "downloads").iter().filter_map(Value::as_str).find(|u| trusted.is_match(u)) else { bail!("Нет доверенного источника для {}", st(f, "path")) };
        let sum = Sum::sha1(st(&f["hashes"], "sha1"));
        if net::file_valid(&dest, &sum, size(f), true) { t.bytes(size(f) as i64) } else { net::download(url, &dest, &sum, cancel, false, &|n| t.bytes(n))? }
        t.file();
        Ok(())
    })
}

/// Публичная ссылка CurseForge → прямой адрес CDN. Ключ API не нужен.
fn resolve_curseforge(f: &Value) -> Res<(String, String)> {
    let (Some(p), Some(id)) = (f["projectID"].as_u64(), f["fileID"].as_u64()) else { bail!("в описании сборки нет номера файла") };
    let url = format!("https://www.curseforge.com/api/v1/mods/{p}/files/{id}/download");
    for a in 1..=3 {
        match net::location(&url)? {
            (_, Some(loc)) => {
                let clean = loc.split('?').next().unwrap_or("");
                if !re!(r"^https://(edge|mediafilez)\.forgecdn\.net/").is_match(clean) { bail!("Недоверенный адрес скачивания") }
                let name = percent_encoding::percent_decode_str(clean.rsplit('/').next().unwrap_or("")).decode_utf8_lossy().into_owned();
                return Ok((loc.clone(), safe_name(&name)?.into()));
            }
            (c, None) if c >= 500 || c == 429 => std::thread::sleep(std::time::Duration::from_millis(700 * a)),
            (404, None) => bail!("Файл {id} не найден на CurseForge (проект {p})"),
            (c, None) => bail!("CurseForge ответил {c} для файла {id}"),
        }
    }
    bail!("CurseForge не вернул ссылку на файл")
}
fn curseforge_files(files: &[Value], dir: &Path, t: &Tracker, cancel: &Cancel) -> Res<Vec<String>> {
    t.begin("Загрузка модов сборки", 1.0);
    t.work(files.len() as u64, 0);
    let failed = Mutex::new(vec![]);
    pool(files, 5, cancel, |f| {
        let r = resolve_curseforge(f).and_then(|(url, name)| {
            let dest = dir.join(if name.to_lowercase().ends_with(".zip") { "resourcepacks" } else { "mods" }).join(&name);
            if net::file_valid(&dest, &Sum::None, 0, false) { return Ok(()) }
            net::download(&url, &dest, &Sum::None, cancel, false, &|n| t.bytes(n))
        });
        match r { Err(Error::Abort) => return Err(Error::Abort), Err(e) => failed.lock().unwrap().push(format!("{}/{}: {e}", f["projectID"], f["fileID"])), Ok(()) => {} }
        t.file();
        Ok(())
    })?;
    let failed = failed.into_inner().unwrap();
    // пара пропавших модов не повод бросать сборку, но если не скачалось много — это сбой
    if failed.len() > 3.max(files.len() / 10) { bail!("Не удалось скачать {} из {} файлов. Первая ошибка: {}", failed.len(), files.len(), failed[0]) }
    Ok(failed)
}

/* ---------- экспорт ---------- */
const MAX_OVERRIDES: u64 = 400 << 20;

fn walk(dir: &Path, rel: &str, out: &mut Vec<(PathBuf, String)>) {
    for n in ls(dir) {
        let (p, r) = (dir.join(&n), if rel.is_empty() { n.clone() } else { format!("{rel}/{n}") });
        if p.is_dir() { walk(&p, &r, out) } else { out.push((p, r)) }
    }
}
/// Закреплённая в сборке версия загрузчика, затем установленная, затем последняя стабильная.
pub fn loader_version(root: &Path, inst: &Value) -> Res<String> {
    let (loader, mc) = (st(inst, "loader"), st(inst, "mc"));
    if let Some(v) = inst["loaderVersion"].as_str() { return Ok(v.into()) }
    if let Some(v) = read_json(&loaders::mark_path(root, loader, mc)).and_then(|m| m["loaderVersion"].as_str().map(str::to_string)) { return Ok(v) }
    match loaders::best(&loaders::versions_for(loader, mc, &Cancel::default())?) { Some(v) => Ok(v.version.clone()), None => bail!("Не удалось определить версию загрузчика") }
}

/// Найденное на Modrinth идёт ссылками, остальное и config — в архив. Миры, логи и личные данные не включаются.
pub fn export(root: &Path, inst: &Value, o: &Value, out: &Path) -> Res<Value> {
    let dir = inst_dir(root, st(inst, "id"))?;
    if !dir.exists() { bail!("У сборки ещё нет файлов — сначала запустите игру или установите моды") }
    let mut subs = vec![("mods", ".jar")];
    if o["includeResources"] == true { subs.extend([("resourcepacks", ".zip"), ("shaderpacks", ".zip")]) }
    let mut found = vec![];
    for (sub, ext) in subs {
        for n in ls(&dir.join(sub)) { let p = dir.join(sub).join(&n); if n.to_lowercase().ends_with(ext) && p.is_file() { found.push((sub, n, net::sha1_file(&p)?, p)) } }
    }
    let known = modrinth::files_by_sha1(&found.iter().map(|f| f.2.clone()).collect::<Vec<_>>())?;
    let (mut links, mut pack) = (vec![], vec![]);
    for (sub, n, sha1, p) in found {
        let path = format!("{sub}/{n}");
        match known.get(&sha1) {
            Some(k) => links.push(json!({ "path": path, "hashes": { "sha1": sha1, "sha512": k["sha512"] }, "env": { "client": "required", "server": if sub == "mods" { "required" } else { "unsupported" } }, "downloads": [k["url"]], "fileSize": k["size"] })),
            None => pack.push((p, format!("overrides/{path}"))),
        }
    }
    let in_archive = pack.len();
    if o["includeConfig"] == true {
        let mut cfg = vec![];
        walk(&dir.join("config"), "", &mut cfg);
        pack.extend(cfg.into_iter().filter(|c| fs::metadata(&c.0).is_ok_and(|m| m.len() <= 8 << 20)).map(|(p, r)| (p, format!("overrides/config/{r}"))));
    }
    let total: u64 = pack.iter().filter_map(|x| fs::metadata(&x.0).ok()).map(|m| m.len()).sum();
    if total > MAX_OVERRIDES { bail!("Файлы, которых нет на Modrinth, весят {} МБ (предел 400 МБ). Снимите «ресурс-паки и шейдеры» или уберите лишнее.", total >> 20) }
    let mut deps = json!({ "minecraft": inst["mc"] });
    if let Some((k, _)) = LOADER_KEYS.iter().find(|x| x.1 == st(inst, "loader")) { deps[k] = loader_version(root, inst)?.into() }
    let text = |k: &str, d: &str| o[k].as_str().unwrap_or(d).to_string();
    let index = json!({ "formatVersion": 1, "game": "minecraft", "versionId": text("version", "1.0.0"), "name": text("name", st(inst, "name")), "summary": cut(&text("summary", ""), 300), "files": links, "dependencies": deps });

    let tmp = out.with_extension(format!("{}.part", short_id()));
    let write = || -> Res<()> {
        let mut z = ZipWriter::new(fs::File::create(&tmp)?);
        z.start_file("modrinth.index.json", SimpleFileOptions::default())?;
        z.write_all(serde_json::to_string_pretty(&index)?.as_bytes())?;
        for (p, name) in &pack { z.start_file(name.as_str(), SimpleFileOptions::default())?; std::io::copy(&mut fs::File::open(p)?, &mut z)?; }
        z.finish()?;
        Ok(fs::rename(&tmp, out)?)
    };
    if let Err(e) = write() { let _ = fs::remove_file(&tmp); return Err(e) }
    Ok(json!({ "linked": index["files"].as_array().map_or(0, Vec::len), "inArchive": in_archive, "config": pack.len() - in_archive, "size": fs::metadata(out)?.len() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;

    fn zip_of(files: &[(&str, &str)]) -> Pack {
        let mut z = ZipWriter::new(Cursor::new(vec![]));
        for (n, t) in files { z.start_file(*n, SimpleFileOptions::default()).unwrap(); z.write_all(t.as_bytes()).unwrap(); }
        inspect(Box::new(z.finish().unwrap())).unwrap()
    }
    const IX: &str = r#"{"name":"П","dependencies":{"minecraft":"1.21.1","fabric-loader":"0.16"},"files":[]}"#;

    #[test]
    fn modrinth_overrides() {
        let r = temp("pack");
        let p = zip_of(&[("modrinth.index.json", IX), ("overrides/config/a.toml", "x"), ("client-overrides/options.txt", "y"), ("server-overrides/z", "z")]);
        assert_eq!((p.mc.as_str(), p.loader.as_str(), p.loader_version.as_deref()), ("1.21.1", "fabric", Some("0.16")));
        assert_eq!(apply(p, &r, Box::new(|_| {}), &Cancel::default()).unwrap()["overrides"], 2);
        assert!(r.join("config/a.toml").exists() && !r.join("z").exists());
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn evil_paths_are_refused() {
        let r = temp("pack-evil");
        let p = zip_of(&[("modrinth.index.json", IX), ("overrides/../../evil.txt", "x")]);
        assert!(apply(p, &r.join("in"), Box::new(|_| {}), &Cancel::default()).is_err());
        let bad = IX.replace("\"files\":[]", r#""files":[{"path":"mods/a.jar","downloads":["https://evil.example/a.jar"]}]"#);
        assert!(apply(zip_of(&[("modrinth.index.json", &bad)]), &r, Box::new(|_| {}), &Cancel::default()).unwrap_err().to_string().contains("доверенного"));
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn curseforge_manifest() {
        let p = zip_of(&[("manifest.json", r#"{"manifestType":"minecraftModpack","name":"CF","minecraft":{"version":"1.20.1","modLoaders":[{"id":"forge-47.2.0","primary":true}]},"files":[{"projectID":1,"fileID":2,"required":false}]}"#)]);
        assert!(p.curseforge && p.files.is_empty());
        assert_eq!((p.loader.as_str(), p.loader_version.as_deref()), ("forge", Some("47.2.0")));
    }
    #[test]
    fn export_without_links() {
        let r = temp("pack-export");
        fs::create_dir_all(r.join("instances/a/config/sub")).unwrap();
        fs::write(r.join("instances/a/config/sub/c.json"), "{}").unwrap();
        let out = r.join("o.mrpack");
        let inst = json!({ "id": "a", "name": "А", "mc": "1.21.1", "loader": "vanilla" });
        assert_eq!(export(&r, &inst, &json!({ "includeConfig": true }), &out).unwrap()["config"], 1);
        assert_eq!(open(&out).unwrap().name, "А");
        fs::remove_dir_all(r).unwrap();
    }
}
