//! Обновление через GitHub Releases. Версии на Electron заканчиваются на 3.x, поэтому установщик новее текущей версии — всегда этот.
use crate::{bail, error::Res, net::{self, Cancel, Sum}, re, store::Store, util::{arr, cut, now_ms, st}};
use serde_json::{json, Value};
use std::{path::PathBuf, process::Command, sync::{atomic::{AtomicI64, AtomicU64, Ordering}, Mutex}};

#[derive(Default)]
pub struct Updates { ready: Mutex<Option<(PathBuf, String, Sum)>> }

/// Сравнение версий вида 1.2.3, префикс v допускается.
fn newer(a: &str, b: &str) -> bool {
    let p = |v: &str| { let mut n: Vec<u32> = v.trim_start_matches(['v', 'V']).split('.').map(|x| x.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)).collect(); n.resize(4, 0); n };
    p(a) > p(b)
}
/// (версия, описание, файл или null)
fn choose(rel: &Value) -> Res<(String, String, Value)> {
    let version = st(rel, "tag_name").trim_start_matches(['v', 'V']).to_string();
    if version.is_empty() { bail!("В релизе нет тега версии") }
    let file = arr(rel, "assets").iter().find(|a| re!(r"(?i)^[\w. -]*setup[\w. -]*\.exe$").is_match(st(a, "name"))).cloned().unwrap_or(Value::Null);
    Ok((version, cut(st(rel, "body"), 800), file))
}
fn latest(s: &Store) -> Res<(String, String, Value)> {
    let set = s.settings();
    let repo = st(&set, "updateRepo");
    if !re!(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$").is_match(repo) { bail!("Укажите репозиторий в формате владелец/имя") }
    choose(&net::get_json(&format!("https://api.github.com/repos/{repo}/releases/latest"), &Cancel::default())?)
}
const CURRENT: &str = env!("CARGO_PKG_VERSION");

pub fn check(s: &Store) -> Res<Value> {
    let (version, notes, f) = latest(s)?;
    let yes = f.is_object() && newer(&version, CURRENT);
    Ok(json!({ "available": yes, "version": if yes { version } else { CURRENT.into() }, "notes": if yes { notes } else { String::new() }, "kind": if yes { "exe".into() } else { Value::Null }, "size": f["size"].as_u64().unwrap_or(0) }))
}

impl Updates {
    pub fn download(&self, s: &Store, emit: &(dyn Fn(&str, Value) + Sync)) -> Res<Value> {
        let (version, _, f) = latest(s)?;
        if !f.is_object() || !newer(&version, CURRENT) { bail!("Установлена последняя версия") }
        let mut ready = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        if ready.as_ref().is_some_and(|r| r.1 == version && r.0.exists()) { return Ok(json!({ "version": version })) }
        let sha = st(&f, "digest").strip_prefix("sha256:").unwrap_or("").to_lowercase();
        if sha.len() != 64 { bail!("У релиза нет контрольной суммы SHA-256 — установка отклонена") }
        let url = st(&f, "browser_download_url");
        if !url.starts_with("https://github.com/") { bail!("Недоверенный источник обновления") }
        let file = s.dir().join("updates").join(format!("setup-{}.exe", version.replace(|c: char| !c.is_ascii_alphanumeric() && c != '.', "")));
        let (total, got, last, sum) = (f["size"].as_u64().unwrap_or(0), AtomicI64::new(0), AtomicU64::new(0), Sum::Sha256(sha));
        net::download(url, &file, &sum, &Cancel::default(), true, &|n| {
            let g = got.fetch_add(n, Ordering::Relaxed) + n;
            if now_ms() - last.load(Ordering::Relaxed) > 150 { last.store(now_ms(), Ordering::Relaxed); emit("upd:progress", json!({ "got": g.max(0), "total": total, "pct": (g.max(0) as u64 * 100).checked_div(total).unwrap_or(0).min(99) })) }
        })?;
        emit("upd:progress", json!({ "got": total, "total": total, "pct": 100 }));
        *ready = Some((file, version.clone(), sum));
        Ok(json!({ "version": version }))
    }
    /// Перед запуском файл проверяется ещё раз. После успеха лаунчер нужно закрыть.
    pub fn apply(&self) -> Res<Value> {
        let mut ready = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        let Some((file, version, sum)) = ready.clone().filter(|r| r.0.exists()) else { bail!("Обновление ещё не загружено") };
        if !sum.matches(&file) { let _ = std::fs::remove_file(file); *ready = None; bail!("Файл обновления повреждён, нажмите «Обновить» ещё раз") }
        Command::new(file).args(["/S", "/UPDATE", "/R"]).spawn()?; // без окон, поверх старой, затем запустить лаунчер
        Ok(json!({ "version": version }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare() {
        assert!(newer("v3.10.0", "3.9.9") && newer("1.0.1", "1.0") && !newer("1.0", "1.0.0") && !newer("0.1.9", "0.2.0"));
    }
    #[test]
    fn changelog_starts_with_this_version() {
        let log = include_str!("../../next/src/renderer/src/changelog.ts");
        assert_eq!(re!(r"version: '([\d.]+)'").captures(log).unwrap()[1], *CURRENT, "добавьте запись в changelog.ts");
        assert!(include_str!("../tauri.conf.json").contains(&format!("\"version\": \"{CURRENT}\"")));
    }
    #[test]
    fn installer_is_chosen() {
        let a = |n: &str| json!({ "tag_name": "v9.0.0", "assets": [{ "name": n }] });
        assert!(choose(&a("Sleep.Mode.Launcher-Setup-9.0.0.exe")).unwrap().2.is_object());
        assert!(choose(&a("app-3.2.4-electron33.asar")).unwrap().2.is_null());
        assert!(!newer("3.2.4", CURRENT)); // последняя версия на Electron не предлагается
        assert!(choose(&json!({})).is_err());
        assert!(Updates::default().apply().is_err());
    }
}
