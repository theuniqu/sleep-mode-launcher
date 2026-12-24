//! Разбор аварийного завершения: ищет причину в crash-report и логе, подсказывает, что делать.
use crate::{re, util::{cut, ls, mtime_ms}};
use serde_json::{json, Map, Value};
use std::{fs, path::Path};

fn java_by_class(v: &str) -> Option<u32> { let n: u32 = v.parse().ok()?; matches!(n, 52..=69).then_some(n - 44) }
fn norm(s: &str) -> String { s.to_lowercase().chars().filter(char::is_ascii_alphanumeric).collect() }
const IGNORE: [&str; 10] = ["minecraft", "java", "fabricloader", "fabric", "forge", "neoforge", "fml", "mixin", "main", "client"];

/// `t` — отчёт о падении и хвост лога, `files` — имена файлов модов.
pub fn analyze(t: &str, code: Option<i32>, files: &[String]) -> Value {
    let mut hints: Vec<String> = vec![];
    let mut add = |yes: bool, h: &str| if yes { hints.push(h.into()) };
    add(re!("OutOfMemoryError|Java heap space|GC overhead limit").is_match(t), "Игре не хватило памяти. Увеличьте оперативную память в настройках сборки или уберите часть модов.");
    if let Some(c) = re!(r"UnsupportedClassVersionError[^\n]*?class file version (\d+)").captures(t) {
        add(true, &format!("Мод или игра требуют более новую Java{}. Выберите подходящую Java в настройках сборки или оставьте автоматический выбор.", java_by_class(&c[1]).map(|n| format!(" (Java {n})")).unwrap_or_default()));
    }
    let broken = re!(r"Could not find or load main class|NoClassDefFoundError: net/minecraft|ClassNotFoundException: net\.minecraft").is_match(t);
    add(broken, "Повреждены файлы игры. Запустите диагностику и нажмите «Восстановить файлы».");
    add(re!("GLFW error|EXCEPTION_ACCESS_VIOLATION|OpenGL|GL_INVALID|Pixel format not accelerated|WGL").is_match(t), "Похоже на проблему видеодрайвера или графики. Обновите драйвер видеокарты, отключите шейдеры и моды-оптимизаторы графики.");
    add(re!("(?i)Incompatible mods found|requires version|Mod resolution failed|Unmet dependency|Missing or unsupported mandatory dependencies|Mod .* requires").is_match(t), "Найдены несовместимые моды или не хватает зависимостей. Проверьте версии модов и их требования (часто нужен Fabric API).");
    add(re!("Mixin apply failed|InvalidMixinException|MixinTransformerError|Mixin transformation of").is_match(t), "Ошибка внедрения мода (Mixin): обычно конфликт двух модов или мод не для этой версии игры.");
    add(!broken && re!("NoSuchMethodError|NoSuchFieldError|NoClassDefFoundError|ClassNotFoundException").is_match(t), "Не найден класс или метод: мод не подходит под эту версию игры или нужен другой мод-библиотека.");
    add(re!(r#"Exception in thread "main"[^\n]*\n[^\n]*(LoaderException|ModResolutionException|FormattedException)"#).is_match(t), "Загрузчик модов не смог собрать набор модов (см. строки об ошибке ниже).");

    let mut sus: Vec<(String, String)> = vec![]; // (название, id)
    let mut suspect = |name: &str, id: &str| if !sus.iter().any(|s| norm(&s.1) == norm(id)) { sus.push((name.into(), id.into())) };
    // Fabric: «Mod 'X' (id) 1.0 requires version ... of Y»
    for m in re!(r"Mod '([^']+)' \(([\w.-]+)\)[^\n]*?(?:requires|conflicts|breaks)").captures_iter(t) { suspect(&m[1], &m[2]) }
    for m in re!(r"\bfrom mod ([\w.-]+)|mod=([\w.-]+)|\[([\w.-]+)\.mixins\.json\]").captures_iter(t) { if let Some(x) = m.iter().skip(1).flatten().next() { suspect(x.as_str(), x.as_str()) } }
    // Forge и NeoForge: «Suspected Mods:\n  Name (modid)»
    if let Some(b) = re!(r"Suspected Mods?:\s*\n((?:[ \t]+[^\n]+\n?)+)").captures(t) {
        for l in b[1].lines() { if let Some(m) = re!(r"^(.+?)\s*\(([\w.-]+)\)").captures(l.trim()) { if !m[1].eq_ignore_ascii_case("none") { suspect(&m[1], &m[2]) } } }
    }
    let suspects: Vec<Value> = sus.iter().filter(|s| !IGNORE.contains(&norm(&s.1).as_str())).take(8).map(|(name, id)| {
        let (i, n) = (norm(id), norm(name));
        let file = files.iter().find(|f| { let x = norm(re!(r"\.jar(\.disabled)?$").replace(f, "").as_ref()); (!i.is_empty() && x.contains(&i)) || (n.len() > 3 && x.contains(&n)) });
        let mut o = Map::from_iter([("name".into(), json!(name)), ("id".into(), json!(id))]);
        if let Some(f) = file { o.insert("file".into(), json!(f)); }
        o.into()
    }).collect();

    let desc = re!(r"Description:\s*([^\n]+)").captures(t).map(|c| c[1].trim().to_string());
    let exc = re!(r"(?m)^(?:Caused by: )?((?:[\w$]+\.)+[\w$]*(?:Exception|Error))(?::[ \t]*([^\n]*))?").captures(t).map(|c| {
        let text = c.get(2).map(|m| m.as_str().trim()).filter(|x| !x.is_empty()).map(|x| format!(": {}", cut(x, 160))).unwrap_or_default();
        format!("{}{text}", c[1].rsplit('.').next().unwrap_or(""))
    });
    if hints.is_empty() { if let Some(c) = code.filter(|c| *c != 0) { hints.push(format!("Игра завершилась с кодом {c}. Попробуйте отключить недавно добавленные моды или проверить файлы игры.")) } }
    let summary = [desc, exc].into_iter().flatten().collect::<Vec<_>>().join(" · ");
    json!({ "summary": summary, "hints": hints, "suspects": suspects })
}

/// Свежий отчёт о падении (не старше начала игры) и хвост latest.log.
pub fn collect(dir: &Path, started: u64) -> String {
    let reports = dir.join("crash-reports");
    let last = ls(&reports).into_iter().filter(|n| n.ends_with(".txt")).filter_map(|n| { let p = reports.join(n); let t = mtime_ms(&fs::metadata(&p).ok()?); (t + 2000 >= started).then_some((t, p)) }).max();
    let read = |p: &Path| fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let mut text = last.map(|(_, p)| cut(&read(&p), 60000) + "\n").unwrap_or_default();
    let log = read(&dir.join("logs").join("latest.log"));
    let lines: Vec<&str> = log.lines().collect();
    text += &lines[lines.len().saturating_sub(250)..].join("\n");
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_mod_and_file() {
        let t = "Description: Initializing game\njava.lang.RuntimeException: oops\nMod 'Sodium Extra' (sodium-extra) 0.5 requires version 0.6 of sodium\n";
        let a = analyze(t, Some(1), &["sodium-extra-0.5.jar".into()]);
        assert_eq!(a["summary"], "Initializing game · RuntimeException: oops");
        assert_eq!(a["suspects"][0]["file"], "sodium-extra-0.5.jar");
        assert!(a["hints"][0].as_str().unwrap().contains("несовместимые"));
    }
    #[test]
    fn typical_causes() {
        let hint = |t: &str| analyze(t, Some(1), &[])["hints"][0].as_str().unwrap().to_string();
        assert!(hint("java.lang.OutOfMemoryError: Java heap space").contains("памяти"));
        assert!(hint("java.lang.UnsupportedClassVersionError: X (class file version 65.0)").contains("Java 21"));
        assert!(hint("Could not find or load main class").contains("Повреждены"));
        assert!(hint("ничего").contains("кодом 1"));
        let f = analyze("Suspected Mods:\n\tCreate (create)\n\tNONE (none)\n", None, &[]);
        assert_eq!((f["suspects"].as_array().unwrap().len(), &f["suspects"][0]["id"]), (1, &json!("create")));
    }
}
