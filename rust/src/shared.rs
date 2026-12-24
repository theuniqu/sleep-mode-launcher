//! Одинаковые моды, ресурс-паки и шейдеры разных сборок хранятся на диске один раз (жёсткие ссылки NTFS).
//! Файлы не меняются «на месте»: загрузка идёт во временный файл и переименовывается, поэтому общие данные безопасны.
use crate::{error::Res, net::sha1_file, re, util::{ls, short_id}};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, os::windows::io::AsRawHandle, path::{Path, PathBuf}};

const SUBS: [&str; 3] = ["mods", "resourcepacks", "shaderpacks"];
const MIN_SIZE: u64 = 16 << 10;
fn shareable(n: &str) -> bool { re!(r"(?i)\.(jar|zip)(\.disabled)?$").is_match(n) }

struct Entry { file: PathBuf, size: u64 }

/// Номер данных на диске: у жёстких ссылок он общий.
fn identity(file: &Path) -> Option<(u32, u32, u32)> {
    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
    let f = fs::File::open(file).ok()?;
    // SAFETY: дескриптор открыт до конца функции, структура из чисел заполняется целиком
    let mut i: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    (unsafe { GetFileInformationByHandle(f.as_raw_handle() as _, &mut i) } != 0).then_some((i.dwVolumeSerialNumber, i.nFileIndexHigh, i.nFileIndexLow))
}

/// (всего файлов, группы одинаковых). К хэшу идём, только когда совпал размер.
fn groups(root: &Path) -> (usize, Vec<Vec<Entry>>) {
    let base = root.join("instances");
    let mut by_size: HashMap<u64, Vec<Entry>> = HashMap::new();
    let mut total = 0;
    for i in ls(&base) { for s in SUBS {
        let dir = base.join(&i).join(s);
        for n in ls(&dir).into_iter().filter(|n| shareable(n)) {
            let file = dir.join(n);
            let Ok(m) = fs::metadata(&file) else { continue };
            if m.is_file() && m.len() >= MIN_SIZE { total += 1; by_size.entry(m.len()).or_default().push(Entry { file, size: m.len() }) }
        }
    } }
    let mut out = vec![];
    for same in by_size.into_values().filter(|v| v.len() > 1) {
        let mut by_hash: HashMap<String, Vec<Entry>> = HashMap::new();
        for e in same { if let Ok(h) = sha1_file(&e.file) { by_hash.entry(h).or_default().push(e) } }
        out.extend(by_hash.into_values().filter(|v| v.len() > 1));
    }
    (total, out)
}

/// Сколько места можно освободить.
pub fn scan(root: &Path) -> Value {
    let (files, gs) = groups(root);
    let (mut dup, mut saveable, mut shared) = (0, 0, 0);
    for g in gs {
        let main = identity(&g[0].file);
        for e in &g[1..] { dup += 1; if main.is_some() && identity(&e.file) == main { shared += e.size } else { saveable += e.size } }
    }
    json!({ "files": files, "duplicates": dup, "saveable": saveable, "alreadyShared": shared })
}

/// Заменяет повторы ссылками: сначала ссылка под временным именем, потом переименование.
pub fn share(root: &Path) -> Value {
    let (mut linked, mut saved, mut failed) = (0, 0, 0);
    for g in groups(root).1 {
        let main = identity(&g[0].file);
        for e in &g[1..] {
            if main.is_some() && identity(&e.file) == main { continue }
            let tmp = e.file.with_file_name(format!("{}.sml-link", short_id()));
            if fs::hard_link(&g[0].file, &tmp).and_then(|_| fs::rename(&tmp, &e.file)).is_ok() { linked += 1; saved += e.size } else { failed += 1; let _ = fs::remove_file(&tmp); }
        }
    }
    json!({ "linked": linked, "saved": saved, "failed": failed })
}

/// Копия папки сборки: моды и ресурсы — ссылками (мгновенно и без места), логи и скриншоты не берутся.
pub fn clone_dir(from: &Path, to: &Path) -> Res<()> { clone_in(from, to, false) }
fn clone_in(from: &Path, to: &Path, link: bool) -> Res<()> {
    fs::create_dir_all(to)?;
    for n in ls(from) {
        if ["logs", "crash-reports", "screenshots"].contains(&n.as_str()) { continue }
        let (s, d) = (from.join(&n), to.join(&n));
        if s.is_dir() { clone_in(&s, &d, link || SUBS.contains(&n.as_str()))? }
        else if !(link && shareable(&n) && fs::hard_link(&s, &d).is_ok()) { fs::copy(&s, &d)?; }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_duplicates_once() {
        let r = crate::util::temp("shared");
        for i in ["a", "b"] { let d = r.join("instances").join(i).join("mods"); fs::create_dir_all(&d).unwrap(); fs::write(d.join("m.jar"), vec![7u8; 20000]).unwrap(); }
        assert_eq!(scan(&r)["saveable"], 20000);
        assert_eq!(share(&r)["linked"], 1);
        assert_eq!((&scan(&r)["saveable"], &scan(&r)["alreadyShared"]), (&json!(0), &json!(20000)));
        let c = r.join("instances/c");
        fs::create_dir_all(r.join("instances/a/logs")).unwrap();
        clone_dir(&r.join("instances/a"), &c).unwrap();
        assert!(!c.join("logs").exists());
        assert_eq!(identity(&c.join("mods/m.jar")), identity(&r.join("instances/a/mods/m.jar")));
        fs::remove_dir_all(r).unwrap();
    }
}
