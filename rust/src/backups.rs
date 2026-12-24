//! Резервные копии миров в zip. Файлы идут потоком, мир целиком в память не загружается.
use crate::{bail, error::Res, mods::inst_dir, re, util::{self, inside, ls, mtime_ms, safe_name, short_id, st, stamp}};
use serde_json::{json, Value};
use std::{fs, io, path::{Path, PathBuf}, time::Duration};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

fn saves(root: &Path, id: &str) -> Res<PathBuf> { Ok(inst_dir(root, id)?.join("saves")) }
fn dir(root: &Path, id: &str) -> Res<PathBuf> { Ok(inst_dir(root, id)?.join("backups")) }
/// «Мир__20261224-031500.zip» → «Мир».
fn world_of(file: &str) -> Option<&str> { re!(r"^(.+)__\d{8}-\d{6}\.zip$").captures(file).map(|c| c.get(1).unwrap().as_str()) }
fn newest_first(mut v: Vec<Value>, key: &str) -> Vec<Value> { v.sort_by_key(|x| std::cmp::Reverse(x[key].as_u64())); v }

pub fn worlds(root: &Path, id: &str) -> Res<Vec<Value>> {
    let d = saves(root, id)?;
    Ok(newest_first(ls(&d).into_iter().filter_map(|n| { let m = fs::metadata(d.join(&n).join("level.dat")).ok()?; Some(json!({ "name": n, "modified": mtime_ms(&m) })) }).collect(), "modified"))
}
pub fn list(root: &Path, id: &str) -> Res<Vec<Value>> {
    let d = dir(root, id)?;
    Ok(newest_first(ls(&d).into_iter().filter_map(|f| { let m = fs::metadata(d.join(&f)).ok()?; Some(json!({ "world": world_of(&f)?, "time": mtime_ms(&m), "size": m.len(), "file": f })) }).collect(), "time"))
}

fn add(z: &mut ZipWriter<fs::File>, from: &Path, rel: &str) -> Res<()> {
    for n in ls(from) {
        let (p, r) = (from.join(&n), format!("{rel}{n}"));
        if n == "session.lock" { continue } // занят игрой и в копии не нужен
        if p.is_dir() { z.add_directory(r.as_str(), SimpleFileOptions::default())?; add(z, &p, &format!("{r}/"))?; continue }
        let mut f = fs::File::open(&p)?;
        z.start_file(r.as_str(), SimpleFileOptions::default().large_file(f.metadata()?.len() >= u32::MAX as u64))?;
        io::copy(&mut f, z)?;
    }
    Ok(())
}

pub fn create(root: &Path, id: &str, world: &str, keep: usize) -> Res<String> {
    let from = saves(root, id)?.join(safe_name(world)?);
    if !from.join("level.dat").exists() { bail!("Мир не найден: {world}") }
    let d = dir(root, id)?;
    fs::create_dir_all(&d)?;
    let tmp = d.join(format!("bk-{}.part", short_id()));
    let write = || -> Res<String> {
        let mut z = ZipWriter::new(fs::File::create(&tmp)?);
        add(&mut z, &from, "")?;
        z.finish()?;
        // имя с точностью до секунды: соседнюю копию не затираем
        let mut file = format!("{world}__{}.zip", stamp());
        while d.join(&file).exists() { std::thread::sleep(Duration::from_millis(200)); file = format!("{world}__{}.zip", stamp()) }
        fs::rename(&tmp, d.join(&file))?;
        Ok(file)
    };
    let file = write().inspect_err(|_| { let _ = fs::remove_file(&tmp); })?;
    for old in list(root, id)?.iter().filter(|b| b["world"] == world && b["file"] != file.as_str()).skip(keep.max(1) - 1) { let _ = fs::remove_file(d.join(st(old, "file"))); }
    Ok(file)
}

/// Сначала страховочная копия текущего мира, затем замена. Старый мир удаляется, только когда новый уже на месте.
pub fn restore(root: &Path, id: &str, file: &str) -> Res<String> {
    let d = dir(root, id)?;
    let zip = d.join(safe_name(file)?);
    let (Some(world), true) = (world_of(file).map(str::to_string), zip.exists()) else { bail!("Копия не найдена") };
    let (stage, old) = (d.join(format!(".restore-{}", short_id())), d.join(format!(".old-{}", short_id())));
    let run = || -> Res<()> {
        let mut z = ZipArchive::new(fs::File::open(&zip)?)?;
        for i in 0..z.len() {
            let mut e = z.by_index(i)?;
            if e.name() == "./" { continue }
            let p = inside(&stage, e.name())?;
            if e.is_dir() { fs::create_dir_all(p)?; continue }
            if let Some(q) = p.parent() { fs::create_dir_all(q)? }
            io::copy(&mut e, &mut fs::File::create(p)?)?;
        }
        if !stage.join("level.dat").exists() { bail!("Архив повреждён: нет level.dat") }
        let to = saves(root, id)?.join(&world);
        if to.join("level.dat").exists() { create(root, id, &world, 10)?; }
        fs::create_dir_all(saves(root, id)?)?;
        if to.exists() { fs::rename(&to, &old)? }
        if let Err(e) = fs::rename(&stage, &to) { let _ = fs::rename(&old, &to); return Err(e.into()) }
        Ok(())
    };
    let r = run();
    let _ = util::remove(&stage);
    let _ = util::remove(&old);
    r.map(|_| world)
}
pub fn remove(root: &Path, id: &str, file: &str) -> Res<()> {
    if world_of(safe_name(file)?).is_none() { bail!("Копия не найдена") }
    util::remove(&dir(root, id)?.join(file))
}

/// Копии миров, изменившихся с прошлой копии. Повреждённый мир пропускается.
pub fn auto(root: &Path, id: &str, keep: usize) -> Res<Vec<String>> {
    let have = list(root, id)?;
    let changed = |w: &Value| have.iter().find(|b| b["world"] == w["name"]).is_none_or(|b| w["modified"].as_u64() > b["time"].as_u64());
    Ok(worlds(root, id)?.iter().filter(|w| changed(w)).filter_map(|w| create(root, id, st(w, "name"), keep).ok()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_restore_prune() {
        let r = util::temp("backup");
        let w = r.join("instances/a/saves/Мой мир");
        fs::create_dir_all(w.join("region")).unwrap();
        fs::write(w.join("level.dat"), "one").unwrap();
        fs::write(w.join("region/r.mca"), "data").unwrap();
        fs::write(w.join("session.lock"), "x").unwrap();
        let file = create(&r, "a", "Мой мир", 5).unwrap();
        assert!(auto(&r, "a", 5).unwrap().is_empty());
        fs::write(w.join("level.dat"), "two").unwrap();
        fs::write(w.join("new.txt"), "").unwrap();
        assert_eq!(restore(&r, "a", &file).unwrap(), "Мой мир");
        assert_eq!(fs::read_to_string(w.join("level.dat")).unwrap(), "one");
        assert!(w.join("region/r.mca").exists() && !w.join("new.txt").exists() && !w.join("session.lock").exists());
        assert_eq!(list(&r, "a").unwrap().len(), 2); // исходная и страховочная
        create(&r, "a", "Мой мир", 1).unwrap();
        assert_eq!(list(&r, "a").unwrap().len(), 1);
        assert!(restore(&r, "a", "../x.zip").is_err() && remove(&r, "a", "level.dat").is_err());
        fs::remove_dir_all(r).unwrap();
    }
}
