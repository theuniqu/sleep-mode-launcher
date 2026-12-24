//! Диагностика: связь с сервисами, диск, память, Java, целостность установленных версий.
use crate::{install, java, loaders, net::{self, Cancel}, util::{cut, free_space, memory, read_json, short_id, st}, versions};
use serde_json::{json, Value};
use std::{fs, path::Path, time::Instant};

fn item(id: &str, name: &str, status: &str, detail: String) -> Value { json!({ "id": id, "name": name, "status": status, "detail": detail }) }
fn gb(n: u64) -> String { format!("{:.1} ГБ", n as f64 / (1u64 << 30) as f64).replace('.', ",") }

fn ping(name: &str, url: &str) -> Value {
    let t = Instant::now();
    let (status, detail) = match net::ping(url) {
        Ok(c) if c >= 500 => ("err", format!("ошибка сервера {c}")),
        Ok(_) => { let ms = t.elapsed().as_millis(); (if ms > 2500 { "warn" } else { "ok" }, format!("доступен, {ms} мс")) }
        Err(_) if t.elapsed().as_secs() >= 6 => ("err", "нет ответа за 6 с".into()),
        Err(e) => ("err", format!("недоступен ({e})")),
    };
    item(&format!("net:{name}"), &format!("Связь: {name}"), status, detail)
}

pub fn run(root: &Path, instances: &[Value], network: bool) -> Vec<Value> {
    let mut out = vec![];
    if network {
        const SITES: [(&str, &str); 4] = [("Mojang (версии)", "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"), ("Modrinth", "https://api.modrinth.com/v2/"),
            ("Java (Adoptium)", "https://api.adoptium.net/v3/info/available_releases"), ("Ресурсы игры", "https://resources.download.minecraft.net/")];
        std::thread::scope(|s| { let t: Vec<_> = SITES.iter().map(|x| s.spawn(|| ping(x.0, x.1))).collect(); out.extend(t.into_iter().filter_map(|t| t.join().ok())) });
    }
    let probe = root.join(format!(".write-test-{}", short_id()));
    out.push(match fs::create_dir_all(root).and_then(|_| fs::write(&probe, "x")) {
        Ok(()) => { let _ = fs::remove_file(probe); item("dir", "Папка данных", "ok", root.display().to_string()) }
        Err(e) => item("dir", "Папка данных", "err", format!("нет прав на запись: {e}")),
    });
    if let Some(f) = free_space(root) { out.push(item("disk", "Свободное место", if f < 1_000_000_000 { "err" } else if f < 5_000_000_000 { "warn" } else { "ok" }, gb(f) + if f < 5_000_000_000 { " — маловато для игры и ресурсов" } else { "" })) }
    let (total, free) = memory();
    let low = free < 2_000_000_000;
    out.push(item("ram", "Оперативная память", if low { "warn" } else { "ok" }, format!("свободно {} из {}{}", gb(free), gb(total), if low { " — закройте лишние программы" } else { "" })));

    let mut all = java::installed(root);
    all.extend(java::system());
    out.push(item("java", "Установленные Java", "ok", if all.is_empty() { "нет — нужная скачается автоматически при первом запуске".into() } else { all.iter().map(|j| format!("Java {}", j.major)).collect::<Vec<_>>().join(", ") }));

    let mut checked = false;
    for i in instances {
        let (id, name, mc, loader) = (st(i, "id"), st(i, "name"), st(i, "mc"), i["loader"].as_str().unwrap_or("vanilla"));
        let Some(mark) = read_json(&loaders::mark_path(root, loader, mc)) else { continue }; // не устанавливалась
        let fix = json!({ "type": "repair", "versionId": mc, "loader": loader, "instanceId": id });
        let (fid, title) = (format!("files:{id}"), format!("Файлы «{name}»"));
        let mut row = match versions::resolve(root, st(&mark, "id"), &Cancel::default()).and_then(|vj| Ok((install::plan(root, &vj)?, vj))) {
            Ok((plan, vj)) => {
                checked = true;
                let need = java::required(&vj);
                if java::pick(&all, need, matches!(loader, "forge" | "neoforge")).is_none() { out.push(item(&format!("jv:{id}"), &format!("Java для «{name}»"), "warn", format!("нужна Java {need}, подходящей нет — будет скачана при запуске"))) }
                let bad = plan.items.iter().filter(|x| fs::metadata(&x.dest).map_or(true, |m| x.size > 0 && m.len() != x.size)).count() + !versions::jar_path(root, st(&vj, "_base")).exists() as usize;
                if bad > 0 { item(&fid, &title, "err", format!("повреждено или отсутствует файлов: {bad}")) } else { item(&fid, &title, "ok", format!("{} файлов в порядке", plan.items.len() + 1)) }
            }
            Err(e) => item(&fid, &title, "err", format!("не удалось прочитать данные версии: {}", cut(&e.to_string(), 80))),
        };
        if row["status"] == "err" { row["fix"] = fix }
        out.push(row);
    }
    if !checked { out.push(item("files", "Файлы игры", "ok", "установленных сборок пока нет".into())) }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broken_version_offers_repair() {
        let r = crate::util::temp("diag");
        assert_eq!(st(run(&r, &[], false).last().unwrap(), "id"), "files");
        crate::util::write_atomic(&loaders::mark_path(&r, "vanilla", "1.0"), br#"{"id":"../evil"}"#).unwrap();
        let rows = run(&r, &[json!({ "id": "a", "name": "А", "mc": "1.0", "loader": "vanilla" })], false);
        assert!(rows.iter().any(|x| x["id"] == "files:a" && x["fix"]["type"] == "repair"));
        fs::remove_dir_all(r).unwrap();
    }
}
