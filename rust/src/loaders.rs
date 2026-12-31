//! Загрузчики модов. Fabric и Quilt — готовый профиль с официального API, Forge и NeoForge — официальный установщик с проверкой SHA-1.
use crate::{bail, error::{Error, Res}, net::{self, Cancel, Sum}, progress::Tracker, re, util::{arr, cut, hidden, ls, read_json, st, write_atomic}, versions::{self, json_path}};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet, VecDeque}, io::{BufRead, BufReader, Read}, path::Path, process::Stdio, sync::{mpsc, LazyLock, Mutex}, time::Duration};

pub const ALL: [&str; 5] = ["vanilla", "fabric", "quilt", "forge", "neoforge"];

#[derive(Clone, Debug)]
pub struct Version { pub version: String, pub stable: bool, full: String }
pub struct Installed { pub id: String, pub version: String }

fn title(loader: &str) -> &str { match loader { "fabric" => "Fabric", "quilt" => "Quilt", "forge" => "Forge", "neoforge" => "NeoForge", l => l } }
fn meta(loader: &str) -> &'static str { if loader == "quilt" { "https://meta.quiltmc.org/v3/versions/loader" } else { "https://meta.fabricmc.net/v2/versions/loader" } }

/// NeoForge: 21.1.77 → 1.21.1, 26.3.0.113 → 26.3.
fn neo_mc(v: &str) -> Option<String> {
    let m = re!(r"^(\d+)\.(\d+)\.(\d+)").captures(v)?;
    let n = |i: usize| m[i].parse::<u32>().unwrap_or(0);
    let tail = |x: u32| if x > 0 { format!(".{x}") } else { String::new() };
    match n(1) { a if a >= 26 => Some(format!("{a}.{}{}", n(2), tail(n(3)))), a if a >= 20 => Some(format!("1.{a}{}", tail(n(2)))), _ => None }
}

type Catalog = Vec<(String, Version)>; // версия игры → версия загрузчика, от старых к новым
fn catalog(loader: &str, cancel: &Cancel) -> Res<Catalog> {
    static MEMO: LazyLock<Mutex<HashMap<String, Catalog>>> = LazyLock::new(Mutex::default);
    if let Some(c) = MEMO.lock().unwrap().get(loader) { return Ok(c.clone()) }
    let out: Catalog = if loader == "forge" {
        let xml = net::get_text("https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml", cancel)?;
        let promos = net::get_json("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json", cancel)?;
        re!(r"<version>([^<]+)</version>").captures_iter(&xml).filter_map(|m| {
            let full = m[1].to_string();
            let (mc, rest) = full.split_once('-')?;
            let version = rest.split('-').next()?.to_string();
            let stable = promos["promos"][format!("{mc}-recommended")] == version.as_str();
            Some((mc.to_string(), Version { version, stable, full: full.clone() }))
        }).collect()
    } else {
        let j = net::get_json("https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge", cancel)?;
        arr(&j, "versions").iter().filter_map(|v| {
            let v = v.as_str()?;
            Some((neo_mc(v)?, Version { version: v.into(), stable: !re!(r"(?i)-(beta|alpha|rc)").is_match(v), full: v.into() }))
        }).collect()
    };
    MEMO.lock().unwrap().insert(loader.into(), out.clone());
    Ok(out)
}

/// Версии загрузчика под версию игры, новые первыми; пусто — загрузчик её не поддерживает.
pub fn versions_for(loader: &str, mc: &str, cancel: &Cancel) -> Res<Vec<Version>> {
    versions::valid(mc)?;
    match loader {
        "fabric" | "quilt" => {
            // 400 и 404 значат «для этой версии загрузчика нет», а не сбой
            let j = match net::get_json(&format!("{}/{}", meta(loader), mc.replace(' ', "%20")), cancel) {
                Err(Error::Http(400 | 404, _)) => return Ok(vec![]),
                r => r?,
            };
            let mut profiles: Vec<Version> = j.as_array().into_iter().flatten().map(|x| {
                let v = st(&x["loader"], "version").to_string();
                Version { stable: if loader == "quilt" { !v.contains('-') } else { x["loader"]["stable"] == true }, full: v.clone(), version: v }
            }).collect();
            if loader == "quilt" { sort_quilt(&mut profiles); }
            Ok(profiles)
        }
        "forge" | "neoforge" => Ok(catalog(loader, cancel)?.into_iter().rev().filter(|x| x.0 == mc).map(|x| x.1).collect()),
        _ => bail!("Неизвестный загрузчик: {loader}"),
    }
}
// Quilt Meta does not guarantee chronological ordering of the returned profiles.
fn sort_quilt(profiles: &mut [Version]) {
    profiles.sort_by_cached_key(|v| {
        let numbers = v.version.split(|ch: char| !ch.is_ascii_digit())
            .filter_map(|s| s.parse::<u32>().ok()).collect::<Vec<_>>();
        std::cmp::Reverse((numbers.iter().take(3).copied().collect::<Vec<_>>(),v.stable,numbers))
    });
}
/// Последняя стабильная, а если таких нет — просто последняя.
pub fn best(list: &[Version]) -> Option<&Version> { list.iter().find(|v| v.stable).or(list.first()) }

fn pick(loader: &str, mc: &str, wanted: Option<&str>, cancel: &Cancel) -> Res<Version> {
    let list = versions_for(loader, mc, cancel)?;
    if list.is_empty() { bail!("{} недоступен для Minecraft {mc}", title(loader)) }
    match wanted {
        Some(w) => match list.into_iter().find(|v| v.version == w) { Some(v) => Ok(v), None => bail!("Версия {} {w} не найдена для {mc}", title(loader)) },
        None => Ok(best(&list).cloned().expect("список не пуст")),
    }
}

/// Fabric и Quilt: профиль кладётся в versions/<id>/. Закреплённая версия ставится и без сети, если уже скачана.
pub fn install_profile(root: &Path, loader: &str, mc: &str, wanted: Option<&str>, cancel: &Cancel) -> Res<Installed> {
    let v = match pick(loader, mc, wanted, cancel) {
        Ok(v) => v,
        Err(Error::Net(e)) => return offline_profile(root, loader, mc, wanted).ok_or(Error::Net(e)),
        Err(e) => return Err(e),
    };
    let prof = net::get_json(&format!("{}/{}/{}/profile/json", meta(loader), mc.replace(' ', "%20"), v.version), cancel)?;
    let id = versions::valid(st(&prof, "id"))?.to_string();
    write_atomic(&json_path(root, &id), prof.to_string().as_bytes())?;
    Ok(Installed { id, version: v.version })
}
/// Без интернета играем на том, что уже установлено.
fn offline_profile(root: &Path, loader: &str, mc: &str, wanted: Option<&str>) -> Option<Installed> {
    let m = read_json(&mark_path(root, loader, mc))?;
    let (id, version) = (st(&m, "id").to_string(), st(&m, "loaderVersion").to_string());
    (wanted.is_none_or(|w| w == version) && versions::valid(&id).is_ok() && json_path(root, &id).exists()).then_some(Installed { id, version })
}
/// Отметка «версия установлена».
pub fn mark_path(root: &Path, loader: &str, mc: &str) -> std::path::PathBuf { root.join("cache").join("installed").join(format!("{loader}-{mc}.json")) }

/// Forge и NeoForge: установщик сам докачивает библиотеки и собирает клиент.
#[allow(clippy::too_many_arguments)]
pub fn install_with_installer(root: &Path, loader: &str, mc: &str, wanted: Option<&str>, java: &Path, t: &Tracker, cancel: &Cancel, on_line: &dyn Fn(&str)) -> Res<Installed> {
    let v = match pick(loader, mc, wanted, cancel) {
        Ok(v) => v,
        Err(Error::Net(e)) => return offline_profile(root, loader, mc, wanted).ok_or(Error::Net(e)),
        Err(e) => return Err(e),
    };
    let (full, name) = (&v.full, title(loader));
    versions::valid(full)?;
    let mark = root.join("cache").join("loaders").join(format!("{loader}-{full}.json"));
    if let Some(m) = read_json(&mark) {
        let id = st(&m, "id").to_string();
        if versions::valid(&id).is_ok() && json_path(root, &id).exists() { return Ok(Installed { id, version: v.version }) }
    }
    t.begin(&format!("Установка {name} {}", v.version), 0.12);
    let base = if loader == "forge" { format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{full}/forge-{full}-installer.jar") }
        else { format!("https://maven.neoforged.net/releases/net/neoforged/neoforge/{full}/neoforge-{full}-installer.jar") };
    let jar = root.join("cache").join("installers").join(format!("{loader}-{full}-installer.jar"));
    let sha = net::get_text(&format!("{base}.sha1"), cancel)?;
    let sha = sha.split_whitespace().next().unwrap_or("");
    if sha.len() != 40 { bail!("Нет контрольной суммы установщика {name}") }
    t.work(1, 0);
    let sum = Sum::sha1(sha);
    if !net::file_valid(&jar, &sum, 0, true) { net::download(&base, &jar, &sum, cancel, false, &|_| {})? }
    t.file();

    let profiles = root.join("launcher_profiles.json"); // без этого файла установщик не работает
    if !profiles.exists() { write_atomic(&profiles, json!({ "profiles": {}, "version": 3 }).to_string().as_bytes())? }
    let vdir = root.join("versions");
    let before: HashSet<String> = ls(&vdir).into_iter().collect();
    run_installer(java, &jar, root, name, t, cancel, on_line)?;

    // «neoforge» содержит «forge», поэтому Forge ищем отдельно
    let ours = |n: &String| { let l = n.to_lowercase(); json_path(root, n).exists() && if loader == "forge" { l.contains("forge") && !l.contains("neoforge") } else { l.contains("neoforge") } };
    let now = ls(&vdir);
    let Some(id) = now.iter().find(|n| !before.contains(*n) && ours(n)).or_else(|| now.iter().find(|n| ours(n) && n.contains(&v.version))).cloned()
        else { bail!("Установщик отработал, но профиль версии не найден") };
    write_atomic(&mark, json!({ "id": id }).to_string().as_bytes())?;
    Ok(Installed { id, version: v.version })
}

fn run_installer(java: &Path, jar: &Path, root: &Path, name: &str, t: &Tracker, cancel: &Cancel, on_line: &dyn Fn(&str)) -> Res<()> {
    let mut p = hidden(java).arg("-jar").arg(jar).arg("--installClient").arg(root).current_dir(root)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let (tx, rx) = mpsc::channel::<String>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [p.stdout.take().map(|x| Box::new(x) as _), p.stderr.take().map(|x| Box::new(x) as _)];
    for pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || for l in BufReader::new(pipe).split(b'\n').map_while(Result::ok) { if tx.send(String::from_utf8_lossy(&l).trim_end().into()).is_err() { return } });
    }
    drop(tx);
    let mut tail: VecDeque<String> = VecDeque::new();
    loop {
        if cancel.is() { let _ = p.kill(); let _ = p.wait(); return Err(Error::Abort) }
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(l) if !l.is_empty() => {
                on_line(&l);
                t.label(&format!("Установка {name}: {}", cut(&l, 60)));
                tail.push_back(l);
                if tail.len() > 3 { tail.pop_front(); }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            _ => {}
        }
    }
    let code = p.wait()?;
    if !code.success() { bail!("Установщик {name} завершился с кодом {}: {}", code.code().unwrap_or(-1), tail.into_iter().collect::<Vec<_>>().join(" | ")) }
    Ok(())
}

/// Список для интерфейса.
pub fn list_json(loader: &str, mc: &str) -> Res<Value> {
    Ok(versions_for(loader, mc, &Cancel::default())?.into_iter().map(|v| json!({ "version": v.version, "stable": v.stable })).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quilt_newest_stable() {
        let mut versions = ["0.24.0","0.9.4","0.30.2","0.31.0-beta.1","0.30.1"].map(|v| Version {
            version: v.to_string(), full: v.to_string(), stable: !v.contains('-'),
        });
        sort_quilt(&mut versions);
        assert_eq!(best(&versions).unwrap().version,"0.30.2");
    }

    #[test]
    fn neoforge_names() {
        for (v, mc) in [("21.1.77", "1.21.1"), ("20.4.237", "1.20.4"), ("21.0.5", "1.21"), ("26.3.0.113", "26.3")] { assert_eq!(neo_mc(v).as_deref(), Some(mc)) }
        assert_eq!(neo_mc("19.0.1"), None);
    }
    #[test]
    fn stable_first() {
        let v = |s: &str, stable| Version { version: s.into(), stable, full: s.into() };
        assert_eq!(best(&[v("2-beta", false), v("1", true)]).unwrap().version, "1");
        assert_eq!(best(&[v("2-beta", false)]).unwrap().version, "2-beta");
        assert!(best(&[]).is_none());
    }
    #[test]
    fn offline_uses_installed() {
        let r = crate::util::temp("loader");
        write_atomic(&mark_path(&r, "fabric", "1.21.1"), br#"{"id":"fabric-loader-0.16-1.21.1","loaderVersion":"0.16"}"#).unwrap();
        assert!(offline_profile(&r, "fabric", "1.21.1", None).is_none());
        write_atomic(&json_path(&r, "fabric-loader-0.16-1.21.1"), b"{}").unwrap();
        assert!(offline_profile(&r, "fabric", "1.21.1", Some("0.16")).is_some());
        assert!(offline_profile(&r, "fabric", "1.21.1", Some("0.15")).is_none());
        std::fs::remove_dir_all(r).unwrap();
    }
}
