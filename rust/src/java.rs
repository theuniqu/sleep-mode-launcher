//! Java: поиск, проверка, установка Eclipse Temurin с проверкой SHA-256, рекомендации по памяти.
use crate::{bail, error::Res, net::{self, Cancel, Sum}, progress::Tracker, re, util::{self, hidden, ls, memory, short_id, st}};
use serde_json::Value;
use std::{fs, io::Read, path::{Path, PathBuf}, process::Stdio, sync::Mutex, time::{Duration, Instant}};

#[derive(Clone, Debug, PartialEq)]
pub struct Java { pub id: String, pub path: PathBuf, pub managed: bool, pub major: u32, pub version: String, pub is64: bool }

pub fn runtimes(root: &Path) -> PathBuf { root.join("runtimes") }

/// "1.8.0_402" → 8, "21.0.4" → 21.
fn parse_major(v: &str) -> u32 {
    let mut n = v.split(|c: char| !c.is_ascii_digit()).map(|x| x.parse().unwrap_or(0));
    match n.next().unwrap_or(0) { 1 => n.next().unwrap_or(0), m => m }
}

/// Запускает `java -version` и проверяет, что среда работает.
pub fn probe(path: &Path) -> Res<Java> {
    let mut child = hidden(path).arg("-version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn()?;
    let mut err = child.stderr.take().ok_or("нет вывода")?;
    let reader = std::thread::spawn(move || { let mut s = Vec::new(); let _ = err.read_to_end(&mut s); String::from_utf8_lossy(&s).into_owned() });
    let end = Instant::now() + Duration::from_secs(8);
    while child.try_wait()?.is_none() {
        if Instant::now() > end { let _ = child.kill(); let _ = child.wait(); bail!("таймаут") }
        std::thread::sleep(Duration::from_millis(15));
    }
    let out = reader.join().unwrap_or_default();
    let Some(m) = re!(r#"version "([^"]+)""#).captures(&out) else { bail!("{}", if out.trim().is_empty() { "не похоже на Java".into() } else { util::cut(out.trim(), 200) }) };
    Ok(Java { id: String::new(), path: path.into(), managed: false, major: parse_major(&m[1]), version: m[1].into(), is64: out.contains("64-Bit") })
}

/// Среды лаунчера: runtimes/<имя>/bin/java.exe.
pub fn installed(root: &Path) -> Vec<Java> {
    let dir = runtimes(root);
    ls(&dir).into_iter().filter_map(|name| {
        let exe = dir.join(&name).join("bin").join("java.exe");
        if !exe.is_file() { return None }
        Some(Java { id: name, managed: true, ..probe(&exe).ok()? })
    }).collect()
}
/// Системные: JAVA_HOME и java из PATH.
pub fn system() -> Vec<Java> {
    let home = std::env::var_os("JAVA_HOME").map(|h| PathBuf::from(h).join("bin").join("java.exe"));
    home.into_iter().chain([PathBuf::from("java.exe")]).filter_map(|p| Some(Java { id: format!("system:{}", p.display()), ..probe(&p).ok()? })).collect()
}

/// Какая Java нужна версии; без поля — 8, а 16 заменяется на 17.
pub fn required(vj: &Value) -> u32 { match vj["javaVersion"]["majorVersion"].as_u64() { Some(16) => 17, Some(m) => m as u32, None => 8 } }
/// 8 — строго 8 (старый запускатель ломается на новых), 17 и выше — не ниже нужной.
pub fn compatible(have: u32, need: u32) -> bool { if need <= 8 { have == 8 } else { have >= need } }

/// Точное совпадение, затем среда лаунчера, затем меньшая версия. `exact` — для Forge и NeoForge.
pub fn pick(list: &[Java], need: u32, exact: bool) -> Option<Java> {
    list.iter().filter(|j| j.is64 && if exact { j.major == need } else { compatible(j.major, need) })
        .min_by_key(|j| (j.major != need, !j.managed, j.major)).cloned()
}

/// Скачивает и ставит Temurin нужной версии.
pub fn install(root: &Path, major: u32, t: &Tracker, cancel: &Cancel) -> Res<Java> {
    static ONE: Mutex<()> = Mutex::new(()); // две установки одной среды мешали бы друг другу
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let id = format!("temurin-{major}");
    let dest = runtimes(root).join(&id);
    let exe = dest.join("bin").join("java.exe");
    let ready = |p: &Path| probe(p).map(|j| Java { id: id.clone(), managed: true, ..j });
    if exe.is_file() { if let Ok(j) = ready(&exe) { if j.major == major { return Ok(j) } } }

    t.begin(&format!("Загрузка Java {major}"), 0.2);
    let arch = if cfg!(target_arch = "aarch64") { "aarch64" } else { "x64" };
    let found = net::get_json(&format!("https://api.adoptium.net/v3/assets/latest/{major}/hotspot?architecture={arch}&image_type=jre&os=windows&vendor=eclipse"), cancel)?;
    let Some(p) = found.as_array().and_then(|a| a.first()).map(|a| &a["binary"]["package"]).filter(|p| p.is_object()) else { bail!("Java {major} недоступна для этого компьютера") };
    let sum = st(p, "checksum").to_lowercase();
    if sum.len() != 64 { bail!("У Java нет контрольной суммы — установка отклонена") }

    let dl = runtimes(root).join("_download");
    let tmp = dl.join(short_id());
    fs::create_dir_all(&tmp)?;
    let r = (|| {
        let zip = tmp.join("java.zip");
        t.work(1, p["size"].as_u64().unwrap_or(0));
        net::download(st(p, "link"), &zip, &Sum::Sha256(sum), cancel, true, &|n| t.bytes(n))?;
        t.file();
        t.label(&format!("Распаковка Java {major}"));
        let stage = tmp.join("x");
        zip::ZipArchive::new(fs::File::open(&zip)?)?.extract(&stage)?; // пути за пределы папки библиотека не пропускает
        let Some(top) = ls(&stage).into_iter().map(|n| stage.join(n)).find(|p| p.is_dir()) else { bail!("Архив Java пуст") };
        util::remove(&dest)?;
        fs::rename(top, &dest)?;
        match ready(&exe) {
            Ok(j) if j.major == major => Ok(j),
            bad => { let _ = util::remove(&dest); bail!("Установленная Java не запускается: {}", bad.map_or_else(|e| e.to_string(), |_| "версия не совпала".into())) }
        }
    })();
    let _ = util::remove(&tmp);
    let _ = fs::remove_dir(&dl); // удалится, только если пуста
    r
}

pub struct Recommend { pub min_mb: u64, pub rec_mb: u64, pub jvm: Vec<String>, pub total_mb: u64 }

/// Память и флаги JVM; потолок — 60 % ОЗУ и свободная память минус 1 ГБ.
pub fn recommend(vj: &Value, loader: &str, mods: u64) -> Recommend {
    let (total, free) = memory();
    recommend_for(required(vj), loader, mods, total >> 20, free >> 20)
}
fn recommend_for(need: u32, loader: &str, mods: u64, total_mb: u64, free_mb: u64) -> Recommend {
    let min_mb = if need <= 8 { 1024 } else { 2048 };
    let bump = (mods * 24 / 512 * 512).min(4096);
    let want = if need <= 8 { 2048 + bump.min(1024) } else if loader != "vanilla" { 4096 + bump } else { 4096 };
    let cap = (total_mb * 6 / 10).min(free_mb.saturating_sub(1024)) / 512 * 512;
    let jvm: &[&str] = if need >= 17 {
        &["-XX:+UseG1GC", "-XX:+ParallelRefProcEnabled", "-XX:MaxGCPauseMillis=200", "-XX:+UnlockExperimentalVMOptions", "-XX:+DisableExplicitGC", "-XX:G1NewSizePercent=30", "-XX:G1ReservePercent=20"]
    } else {
        &["-XX:+UseG1GC", "-XX:+UnlockExperimentalVMOptions", "-XX:G1NewSizePercent=20", "-XX:G1ReservePercent=20", "-XX:MaxGCPauseMillis=50"]
    };
    Recommend { min_mb, rec_mb: want.min(cap.max(min_mb)), jvm: jvm.iter().map(|s| s.to_string()).collect(), total_mb }
}

/// Число файлов модов: с ними нужно больше памяти.
pub fn mod_count(dir: &Path) -> u64 { ls(dir).iter().filter(|n| n.ends_with(".jar")).count() as u64 }

/// Список для интерфейса.
pub fn list_json(root: &Path) -> Value {
    installed(root).into_iter().map(|j| serde_json::json!({ "id": j.id, "path": j.path, "managed": j.managed, "major": j.major, "version": j.version, "is64": j.is64 })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn j(major: u32, managed: bool, is64: bool) -> Java { Java { id: format!("j{major}{managed}"), path: "j".into(), managed, major, version: String::new(), is64 } }

    #[test]
    fn majors() {
        assert_eq!((parse_major("1.8.0_402"), parse_major("21.0.4"), parse_major("17")), (8, 21, 17));
        assert_eq!((required(&json!({})), required(&json!({ "javaVersion": { "majorVersion": 16 } }))), (8, 17));
        assert!(!compatible(17, 8) && compatible(21, 17) && !compatible(11, 17));
    }
    #[test]
    fn picks_exact_and_managed() {
        assert_eq!(pick(&[j(21, false, true), j(17, true, true), j(17, false, true)], 17, false).unwrap().id, "j17true");
        assert!(pick(&[j(21, true, true)], 17, true).is_none());
        assert!(pick(&[j(17, true, false)], 17, false).is_none());
    }
    #[test]
    fn memory_is_capped() {
        assert_eq!(recommend_for(21, "fabric", 100, 32768, 20000).rec_mb, 6144);
        assert_eq!(recommend_for(21, "fabric", 100, 8192, 4096).rec_mb, 3072);
        assert_eq!(recommend_for(8, "vanilla", 0, 32768, 20000).rec_mb, 2048);
        assert_eq!(recommend_for(21, "vanilla", 0, 4096, 500).rec_mb, 2048);
    }
}
