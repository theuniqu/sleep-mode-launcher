//! Проверка модов на вредоносное поведение по тексту внутри .class-файлов. Это не антивирус: ищет кражу токенов и паролей, майнеры, скрытую загрузку программ.
use crate::{error::Res, mods};
use serde_json::{json, Value};
use std::{fs, io::Read, path::Path};

type Rule = (&'static str, &'static str, fn(&str) -> bool);
fn any(s: &str, n: &[&str]) -> bool { n.iter().any(|x| s.contains(x)) }

/// Правила применяются к строкам одного .class-файла в нижнем регистре.
const RULES: [Rule; 9] = [
    ("danger", "отправляет данные на Discord-вебхук", |s| any(s, &["discord.com/api/webhooks", "discordapp.com/api/webhooks"])),
    ("danger", "ищет токены Discord на компьютере", |s| s.contains("leveldb") && s.contains("discord")),
    ("danger", "читает пароли и куки из браузеров", |s| any(s, &["login data", "cookies.sqlite", "logins.json"]) && any(s, &["chrome", "firefox", "yandex", "opera", "user data"])),
    ("danger", "читает сохранённые входы Minecraft и других лаунчеров", |s| any(s, &["launcher_accounts", "launcher_profiles.json", "usercache.json"]) && any(s, &["accesstoken", "webhook", "http"])),
    ("danger", "майнер криптовалюты", |s| any(s, &["stratum+tcp", "xmrig", "cryptonight"])),
    ("warn", "запускает внешние программы (cmd/PowerShell/exe)", |s| any(s, &["java/lang/processbuilder", "runtime.exec", "java/lang/runtime"]) && any(s, &["powershell", "cmd.exe", "wscript", "mshta", "certutil", "bitsadmin"])),
    ("warn", "скачивает и запускает код из интернета", |s| s.contains("urlclassloader") && any(s, &["http://", "https://"])),
    ("warn", "качает файлы с paste-сервисов или чужих хостингов и исполняет их", |s| any(s, &["pastebin.com/raw", "hastebin.com/raw", "transfer.sh", "anonfiles", "cdn.discordapp.com/attachments"]) && any(s, &["defineclass", "processbuilder", "runtime.exec", "urlclassloader"])),
    ("warn", "прячется: меняет автозапуск Windows", |s| any(s, &["currentversion\\run", "currentversion/run", "startup\\", "schtasks"])),
];

const MAX_CLASS: u64 = 3 << 20;
const MAX_CLASSES: usize = 6000;

/// Печатные строки из байтов класса; всё остальное схлопывается в пробел.
fn strings(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len());
    for &c in b { if (0x20..0x7f).contains(&c) { s.push(c.to_ascii_lowercase() as char) } else if !s.ends_with(' ') { s.push(' ') } }
    s
}

pub fn jar(file: &Path) -> Res<(&'static str, Vec<&'static str>)> {
    let mut zip = zip::ZipArchive::new(fs::File::open(file)?)?;
    let mut hit = [false; RULES.len()];
    let mut seen = 0;
    for i in 0..zip.len() {
        let e = zip.by_index(i)?;
        if !e.name().ends_with(".class") || e.size() > MAX_CLASS { continue }
        seen += 1;
        if seen > MAX_CLASSES { break }
        let mut b = Vec::new();
        e.take(MAX_CLASS).read_to_end(&mut b)?;
        let s = strings(&b);
        for (h, r) in hit.iter_mut().zip(&RULES) { *h = *h || r.2(&s) }
    }
    let found: Vec<&Rule> = RULES.iter().zip(hit).filter(|x| x.1).map(|x| x.0).collect();
    let level = if found.iter().any(|r| r.0 == "danger") { "danger" } else if found.is_empty() { "ok" } else { "warn" };
    Ok((level, found.iter().map(|r| r.1).collect()))
}

/// Все моды сборки, включая отключённые.
pub fn run(root: &Path, id: &str, on_file: &dyn Fn(usize, usize)) -> Res<Vec<Value>> {
    let (dir, files) = (mods::mods_dir(root, id)?, mods::files(root, id));
    Ok(files.iter().enumerate().map(|(i, f)| {
        let (level, reasons) = jar(&dir.join(f)).unwrap_or(("warn", vec!["файл повреждён или не читается как архив"]));
        on_file(i + 1, files.len());
        json!({ "file": f, "level": level, "reasons": reasons })
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn levels() {
        let r = crate::util::temp("scan");
        let d = mods::mods_dir(&r, "a").unwrap();
        fs::create_dir_all(&d).unwrap();
        let mk = |n: &str, body: &[u8]| { let mut z = zip::ZipWriter::new(fs::File::create(d.join(n)).unwrap()); z.start_file("A.class", zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(body).unwrap(); z.finish().unwrap(); };
        mk("1ok.jar", b"\x01hello https://x");
        mk("2bad.jar", b"\x00https://Discord.com/api/webhooks/1");
        mk("3warn.jar.disabled", b"java/net/URLClassLoader\x01https://x");
        fs::write(d.join("4broken.jar"), "no").unwrap();
        let rows = run(&r, "a", &|_, t| assert_eq!(t, 4)).unwrap();
        assert_eq!(rows.iter().map(|r| r["level"].as_str().unwrap()).collect::<Vec<_>>(), ["ok", "danger", "warn", "warn"]);
        fs::remove_dir_all(r).unwrap();
    }
}
