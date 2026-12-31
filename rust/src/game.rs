//! Подготовка игры: метаданные → Java → файлы → загрузчик → команда запуска.
use crate::{bail, error::Res, install, java::{self, Java, Recommend}, launch::{self, Auth}, loaders, net::Cancel, progress::Tracker, util::{now_ms, read_json, st, write_atomic}, versions::{self, json_path}};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

#[derive(Default)]
pub struct Play {
    pub version: String, pub loader: String, pub loader_version: Option<String>, pub instance: Option<String>,
    pub username: String, pub auth: Option<Auth>, pub ram_mb: Option<u64>, pub java_path: Option<PathBuf>, pub jvm: Vec<String>,
    pub disable_menu: bool,
    pub repair: bool, pub demo: bool,
    /// Сервер, на который игра зайдёт сразу после запуска.
    pub server: Option<String>,
}

pub struct Prepared { pub vj: Value, pub java: Java, pub rec: Recommend }

pub fn dir_of(root: &Path, instance: Option<&str>) -> PathBuf { root.join("instances").join(instance.unwrap_or("default")) }

fn choose_java(root: &Path, p: &Play, need: u32, t: &Tracker, cancel: &Cancel) -> Res<Java> {
    if let Some(path) = &p.java_path {
        let j = match java::probe(path) { Ok(j) => j, Err(e) => bail!("Указанная Java не запускается: {e}") };
        if !java::compatible(j.major, need) { bail!("Для Minecraft {} нужна Java {need}{}, указана {}", p.version, if need <= 8 { "" } else { "+" }, j.major) }
        return Ok(j);
    }
    let exact = matches!(p.loader.as_str(), "forge" | "neoforge" | "quilt");
    match java::pick(&java::installed(root), need, exact) { Some(j) => Ok(j), None => java::install(root, need, t, cancel) }
}

pub fn prepare(root: &Path, p: &Play, t: &Tracker, cancel: &Cancel, log: &dyn Fn(&str)) -> Res<Prepared> {
    if !loaders::ALL.contains(&p.loader.as_str()) { bail!("Неизвестный загрузчик: {}", p.loader) }
    t.begin("Получение метаданных", 0.02);
    let (mc, wanted) = (p.version.as_str(), p.loader_version.as_deref());
    let base = versions::resolve(root, mc, cancel)?;
    let j = choose_java(root, p, java::required(&base), t, cancel)?;
    let done = match p.loader.as_str() {
        "vanilla" => None,
        "fabric" | "quilt" => Some(loaders::install_profile(root, &p.loader, mc, wanted, cancel)?),
        _ => {
            install::game(root, &base, t, cancel, p.repair)?; // установщику нужен обычный клиент
            Some(loaders::install_with_installer(root, &p.loader, mc, wanted, &j.path, t, cancel, log)?)
        }
    };
    let id = done.as_ref().map_or(mc, |d| &d.id);
    let vj = if done.is_some() { versions::resolve(root, id, cancel)? } else { base };
    install::game(root, &vj, t, cancel, p.repair)?;
    t.finish();
    let mut mark = json!({ "id": id, "at": now_ms() });
    if let Some(d) = &done { mark["loaderVersion"] = d.version.clone().into() }
    write_atomic(&loaders::mark_path(root, &p.loader, mc), mark.to_string().as_bytes())?;
    let rec = java::recommend(&vj, &p.loader, java::mod_count(&dir_of(root, p.instance.as_deref()).join("mods")));
    Ok(Prepared { vj, java: j, rec })
}

/// Что показать на кнопке: «Установить», «Играть» или «Обновить».
pub fn status(root: &Path, mc: &str, loader: &str, pinned: Option<&str>) -> Value {
    let none = json!({ "state": "install" });
    if versions::valid(mc).is_err() || !loaders::ALL.contains(&loader) { return none }
    let Some(m) = read_json(&loaders::mark_path(root, loader, mc)) else { return none };
    if versions::valid(st(&m, "id")).is_err() || !json_path(root, st(&m, "id")).exists() { return none }
    let have = st(&m, "loaderVersion");
    // Метка общая на пару Minecraft/загрузчик. Для закреплённой сборки сравниваем
    // её с версией из манифеста, даже если на сайте рекомендуют другую.
    if let Some(want) = pinned.filter(|v| loader != "vanilla" && !v.is_empty()) {
        return if want == have { json!({ "state": "play", "installed": have }) } else { none };
    }
    if loader != "vanilla" && !have.is_empty() {
        // нет сети — считаем, что обновлений нет
        if let Some(l) = loaders::versions_for(loader, mc, &Cancel::default()).ok().and_then(|l| loaders::best(&l).map(|v| v.version.clone())) {
            if l != have { return json!({ "state": "update", "installed": have, "latest": l }) }
        }
        return json!({ "state": "play", "installed": have });
    }
    json!({ "state": "play" })
}

pub struct Ram { pub mb: u64, pub note: Option<String> }

/// Явно заданная память важнее рекомендуемой; затем ограничения компьютера и 32-битной Java.
pub fn resolve_ram(asked: Option<u64>, rec: &Recommend, is64: bool) -> Ram {
    let gb = |mb: u64| format!("{:.1}", mb as f64 / 1024.0).replace('.', ",");
    let hard = ((rec.total_mb * 85 / 100) / 256 * 256).saturating_sub(512).max(1024); // системе нужно место
    let max = if is64 { hard } else { hard.min(1536) };
    let mut mb = asked.unwrap_or(rec.rec_mb);
    let mut note = None;
    if mb > max { note = Some(format!("Память уменьшена с {} до {} ГБ: {}", gb(mb), gb(max), if max < hard { "у 32-битной Java предел" } else { "столько нет в системе" })); mb = max }
    if mb < 512 { note = Some("Память увеличена до минимума 512 МБ".into()); mb = 512 }
    if let (None, Some(a)) = (&note, asked) { if a < rec.min_mb { note = Some(format!("Выделено {} ГБ — меньше минимума для этой версии ({} ГБ), возможны вылеты", gb(a), gb(rec.min_mb))) } }
    Ram { mb: (mb + 32) / 64 * 64, note }
}

pub fn command(root: &Path, p: &Play, prep: &Prepared) -> Res<(launch::Cmd, Ram)> {
    let ram = resolve_ram(p.ram_mb, &prep.rec, prep.java.is64);
    // свои флаги заменяют рекомендуемые, иначе конфликтуют сборщики мусора
    let mut jvm = if p.jvm.is_empty() { prep.rec.jvm.clone() } else { p.jvm.clone() };
    if let Err(e) = crate::menu::prepare(root, &dir_of(root, p.instance.as_deref()), p, &mut jvm) {
        eprintln!("Sleep Mode menu skipped: {e}");
    }
    let cmd = launch::build(root, &prep.vj, launch::Options { username: p.username.clone(), java: prep.java.path.clone(), game_dir: dir_of(root, p.instance.as_deref()), ram_mb: ram.mb, jvm, auth: p.auth.clone(), demo: p.demo, server: p.server.clone() })?;
    Ok((cmd, ram))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::{Arc, Mutex}, time::{Duration, Instant}};

    fn rec() -> Recommend { Recommend { min_mb: 2048, rec_mb: 4096, jvm: vec![], total_mb: 16384 } }

    #[test]
    fn houseguide_status_respects_pack_loader() {
        let root = crate::util::temp("pinned-loader");
        let mc = "1.12.2";
        let id = "1.12.2-forge-14.23.5.2860";
        let version = "14.23.5.2860";
        let path = loaders::mark_path(&root, "forge", mc);
        write_atomic(&path, json!({"id": id, "loaderVersion": version}).to_string().as_bytes()).unwrap();
        assert_eq!(status(&root, mc, "forge", Some(version))["state"], "install");
        write_atomic(&json_path(&root, id), b"{}").unwrap();
        assert_eq!(status(&root, mc, "forge", Some(version))["state"], "play");
        assert_eq!(status(&root, mc, "forge", Some("14.23.5.2859"))["state"], "install");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ram_rules() {
        assert_eq!(resolve_ram(None, &rec(), true).mb, 4096);
        assert_eq!(resolve_ram(Some(6144), &rec(), true).mb, 6144);
        let big = resolve_ram(Some(32768), &rec(), true);
        assert!(big.mb < 16384 && big.note.unwrap().contains("уменьшена"));
        assert_eq!(resolve_ram(Some(4096), &rec(), false).mb, 1536);
        assert!(resolve_ram(Some(1024), &rec(), true).note.unwrap().contains("меньше минимума"));
    }

    /// Живая проверка: скачивает игру, запускает её в официальном демо-режиме, ждёт окно и закрывает.
    /// SML_LIVE_ROOT=<папка> SML_LIVE="1.21.1 fabric;1.8.9 vanilla" cargo test live -- --ignored --nocapture
    /// После загрузчика через пробел: borya, switch, skin, pack:Sleep_Atmosphere или путь к своему .jar.
    /// SML_LIVE_WAIT — что ещё должно появиться в журнале игры. Полный журнал: <папка>/live-<сборка>.log
    #[test]
    #[ignore = "качает игру и открывает её окно"]
    fn live_launch() {
        let root = PathBuf::from(std::env::var("SML_LIVE_ROOT").expect("SML_LIVE_ROOT"));
        for spec in std::env::var("SML_LIVE").unwrap_or("1.21.1 fabric".into()).split(';') {
            let mut words = spec.split_whitespace();
            let (mc, loader) = (words.next().expect("версия"), words.next().expect("загрузчик"));
            let extra: Vec<&str> = words.collect();
            let tag: String = extra.iter().map(|x| Path::new(x).file_stem().unwrap().to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>()).collect();
            let id = format!("live-{}-{loader}{tag}", mc.replace('.', "_"));
            let heavy = extra.iter().any(|x| x.starts_with("pack:"));
            let mut p = Play { version: mc.into(), loader: loader.into(), instance: Some(id.clone()), username: "Player".into(), ram_mb: Some(if heavy { 3072 } else { 2048 }), demo: true, ..Default::default() };
            let inst = json!({ "id": id, "mc": mc, "loader": loader });
            for x in &extra {
                let dir = dir_of(&root, Some(&id));
                match *x {
                    "borya" => crate::addons::BORYA.install(&root, &inst).unwrap(),
                    "switch" => crate::addons::MOD_SWITCH.install(&root, &inst).unwrap(),
                    "skin" => crate::addons::skin::install(&root, &inst).unwrap(),
                    x if x.starts_with("server:") => p.server = Some(x[7..].into()),
                    x if x.starts_with("pack:") => {
                        let pack = crate::packs::bundled(crate::addons::author_pack(&x[5..].replace('_', " ")).unwrap().0).unwrap();
                        assert_eq!((pack.mc.as_str(), pack.loader.as_str()), (mc, loader));
                        p.loader_version = pack.loader_version.clone();
                        crate::packs::apply(pack, &dir, Box::new(|_| {}), &Cancel::default()).unwrap();
                    }
                    jar => { std::fs::create_dir_all(dir.join("mods")).unwrap(); std::fs::copy(jar, dir.join("mods").join(Path::new(jar).file_name().unwrap())).unwrap(); }
                }
            }
            let t0 = Instant::now();
            let stage = Mutex::new(String::new());
            let t = Tracker::new(Box::new(|v| { let s = st(&v, "stage").to_string(); let mut l = stage.lock().unwrap(); if *l != s && !s.starts_with("Установка") { eprintln!("  {:>3}% {s}", v["percent"]); *l = s } }));
            let prep = prepare(&root, &p, &t, &Cancel::default(), &|_| {}).unwrap_or_else(|e| panic!("{spec}: {e}"));
            let ready = t0.elapsed();
            let (cmd, _) = command(&root, &p, &prep).unwrap();
            let log = Arc::new(Mutex::new(Vec::<String>::new()));
            let l2 = log.clone();
            let t1 = Instant::now();
            let (mut child, _) = launch::start(&cmd, Arc::new(move |l| l2.lock().unwrap().push(l.into()))).unwrap();
            // звук и атлас текстур загружаются последними, прямо перед главным меню
            let shown = |l: &[String]| l.iter().any(|x| x.contains("Sound engine started") || x.contains("textures-atlas") || x.contains("gui.png-atlas"));
            let (limit, want) = (Duration::from_secs(if heavy { 420 } else { 180 }), std::env::var("SML_LIVE_WAIT").unwrap_or_default());
            while t1.elapsed() < limit && child.try_wait().unwrap().is_none() && !shown(&log.lock().unwrap()) { std::thread::sleep(Duration::from_millis(200)) }
            let menu = t1.elapsed();
            let seen = || want.is_empty() || log.lock().unwrap().iter().any(|l| l.contains(&want));
            while shown(&log.lock().unwrap()) && t1.elapsed() < limit && child.try_wait().unwrap().is_none() && !seen() { std::thread::sleep(Duration::from_millis(300)) }
            let ok = shown(&log.lock().unwrap()) && seen() && { std::thread::sleep(Duration::from_secs(6)); child.try_wait().unwrap().is_none() };
            let _ = child.kill();
            let _ = child.wait();
            let lines = log.lock().unwrap();
            std::fs::write(root.join(format!("{id}.log")), lines.join("\n")).unwrap();
            assert!(ok, "{spec}: игра не дошла до меню\n{}", lines.iter().rev().take(40).rev().cloned().collect::<Vec<_>>().join("\n"));
            assert_eq!(status(&root, mc, loader, p.loader_version.as_deref())["state"], "play");
            eprintln!("OK {spec}: Java {}, подготовка {:.1} с, до меню {:.1} с", prep.java.major, ready.as_secs_f32(), menu.as_secs_f32());
        }
    }
}
