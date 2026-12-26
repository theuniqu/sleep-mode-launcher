//! Хранилище: те же JSON-файлы, что у версии на Electron, но в своей папке, поэтому данные игрока не затрагиваются.
use crate::{bail, error::Res, util::{read_json, write_atomic}};
use serde_json::{json, Map, Value};
use std::{env, fs, path::{Path, PathBuf}, sync::{LazyLock, Mutex, MutexGuard}};

pub struct Store { dir: PathBuf, lock: Mutex<()> }

static DEFAULTS: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("defaults.json")).expect("defaults.json"));

pub const INSTANCES: &str = "instances.json";
pub const ACCOUNTS: &str = "accounts.json";
pub const SKINS: &str = "skins.json";

impl Store {
    pub fn open() -> Self {
        Self::at(env::var_os("SML_USERDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(env::var_os("APPDATA").unwrap_or_default()).join("Sleep Mode Launcher Rust")))
    }
    pub fn at(dir: PathBuf) -> Self { Store { dir, lock: Mutex::new(()) } }
    pub fn dir(&self) -> &Path { &self.dir }
    fn hold(&self) -> MutexGuard<'_, ()> { self.lock.lock().unwrap_or_else(|e| e.into_inner()) }

    /// Повреждённый файл не теряется: рядом остаётся копия .broken.
    fn read(&self, name: &str) -> Option<Value> {
        let file = self.dir.join(name);
        let v = read_json(&file);
        if v.is_none() && file.exists() { let _ = fs::copy(&file, file.with_extension("json.broken")); }
        v
    }
    fn write(&self, name: &str, v: &Value) -> Res<()> { write_atomic(&self.dir.join(name), serde_json::to_string_pretty(v)?.as_bytes()) }

    pub fn list(&self, name: &str) -> Vec<Value> { match self.read(name) { Some(Value::Array(a)) => a, _ => vec![] } }
    /// Чтение, правка и запись под одним замком: параллельные изменения не затирают друг друга.
    pub fn update(&self, name: &str, f: impl FnOnce(&mut Vec<Value>) -> Res<()>) -> Res<Vec<Value>> {
        let _g = self.hold();
        let mut v = self.list(name);
        f(&mut v)?;
        let v = Value::Array(v);
        self.write(name, &v)?;
        match v { Value::Array(v) => Ok(v), _ => unreachable!() }
    }
    pub fn find(&self, name: &str, id: &str) -> Option<Value> { self.list(name).into_iter().find(|x| x["id"] == id) }
    pub fn instance(&self, id: &str) -> Res<Value> { self.find(INSTANCES, id).ok_or_else(|| "Сборка не найдена".into()) }
    /// Меняет поля сборки; null убирает поле.
    pub fn patch_instance(&self, id: &str, patch: Value) -> Res<Vec<Value>> {
        self.update(INSTANCES, |l| {
            if let Some(o) = l.iter_mut().find(|x| x["id"] == id).and_then(Value::as_object_mut) {
                for (k, v) in patch.as_object().into_iter().flatten() { if v.is_null() && k != "lastPlayed" { o.shift_remove(k); } else { o.insert(k.clone(), v.clone()); } }
            }
            Ok(())
        })
    }

    pub fn settings(&self) -> Value {
        let mut all = DEFAULTS.clone();
        if let (Some(all), Some(Value::Object(saved))) = (all.as_object_mut(), self.read("settings.json")) {
            for (k, v) in saved { if DEFAULTS.get(&k).is_some_and(|d| same_kind(&k, d, &v)) { all.insert(k, v); } }
        }
        all
    }
    pub fn patch_settings(&self, patch: Value) -> Res<Value> {
        let patch = sanitize(patch)?;
        let _g = self.hold();
        let mut all = self.settings();
        for (k, v) in patch { all[&k] = v }
        self.write("settings.json", &all)?;
        Ok(all)
    }
    pub fn flag(&self, key: &str) -> bool { self.settings()[key] == true }

    pub fn ai(&self) -> Value {
        let mut v = json!({ "baseUrl": "https://openrouter.ai/api/v1", "model": "", "proxy": "", "key": "" });
        if let Some(Value::Object(s)) = self.read("ai.json") { for (k, x) in s { if v.get(&k).is_some() && x.is_string() { v[&k] = x } } }
        v
    }
    pub fn set_ai(&self, v: &Value) -> Res<()> { let _g = self.hold(); self.write("ai.json", v) }

    pub fn game_root(&self) -> PathBuf {
        match self.settings()["gameDir"].as_str() { Some(d) if !d.is_empty() => d.into(), _ => self.dir.join("game") }
    }
}

/// Тип значения такой же, как у настройки по умолчанию; пустые по умолчанию — строка или null.
fn same_kind(key: &str, def: &Value, v: &Value) -> bool {
    match def {
        Value::Null => v.is_null() || v.is_string(),
        Value::Bool(_) => v.is_boolean(),
        Value::Number(_) => v.is_number(),
        _ => v.is_string() || (v.is_null() && key == "themePreset"),
    }
}

fn sanitize(patch: Value) -> Res<Map<String, Value>> {
    let Value::Object(mut p) = patch else { bail!("Ожидались настройки") };
    p.retain(|k, v| DEFAULTS.get(k).is_some_and(|d| same_kind(k, d, v)));
    let trim = |p: &mut Map<String, Value>, k: &str| -> Option<String> { let s = p.get(k)?.as_str()?.trim().to_string(); p.insert(k.into(), s.clone().into()); Some(s) };
    if p.get("accent").and_then(Value::as_str).is_some_and(|a| !crate::re!(r"^#[0-9a-fA-F]{6}$").is_match(a)) { p.remove("accent"); }
    if p.get("festive").and_then(Value::as_str).is_some_and(|f| !matches!(f, "auto" | "on" | "off")) { p.remove("festive"); }
    for (k, lo, hi) in [("bgHue", 0.0, 360.0), ("bgSat", 0.0, 45.0), ("backupKeep", 1.0, 30.0), ("ramMb", 512.0, 65536.0)] {
        if let Some(n) = p.get(k).and_then(Value::as_f64) { p.insert(k.into(), (n.clamp(lo, hi).round() as u64).into()); }
    }
    if trim(&mut p, "discordAppId").is_some_and(|s| !s.is_empty() && !crate::discord::valid_app_id(&s)) { bail!("Application ID в Discord — число из 17–20 цифр") }
    if trim(&mut p, "gameDir").is_some_and(|s| !s.is_empty() && !Path::new(&s).is_absolute()) { bail!("Укажите полный путь к папке, например D:\\Games\\Minecraft") }
    if let Some(s) = trim(&mut p, "javaPath") {
        if s.is_empty() { p.insert("javaPath".into(), Value::Null); }
        else if !crate::re!(r"(?i)java(w)?(\.exe)?$").is_match(&s) { bail!("Укажите путь к java.exe") }
    }
    if let Some(s) = trim(&mut p, "jvmArgs") { p.insert("jvmArgs".into(), crate::util::cut(&s, 1000).into()); }
    if trim(&mut p, "updateRepo").is_some_and(|s| !s.is_empty() && !crate::re!(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$").is_match(&s)) { bail!("Репозиторий в формате владелец/имя") }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;

    #[test]
    fn settings_keep_defaults_and_drop_unknown() {
        let s = Store::at(temp("settings"));
        s.patch_settings(json!({ "ramMb": 6144, "evil": 1, "theme": 5, "accent": "red", "festive": "party", "backupKeep": 99 })).unwrap();
        let all = s.settings();
        assert_eq!((&all["ramMb"], &all["language"], &all["theme"], &all["backupKeep"]), (&json!(6144), &json!("ru"), &json!("dark"), &json!(30)));
        assert!(all.get("evil").is_none() && all["festive"] == "auto");
        assert!(s.patch_settings(json!({ "gameDir": "abc" })).is_err());
        assert!(s.patch_settings(json!({ "javaPath": "C:\\cmd.exe" })).is_err());
        assert!(s.patch_settings(json!({ "javaPath": " " })).unwrap()["javaPath"].is_null());
        fs::remove_dir_all(s.dir).unwrap();
    }
    #[test]
    fn broken_file_is_kept_aside() {
        let s = Store::at(temp("broken"));
        fs::write(s.dir.join(INSTANCES), "{oops").unwrap();
        assert!(s.list(INSTANCES).is_empty());
        assert_eq!(fs::read_to_string(s.dir.join("instances.json.broken")).unwrap(), "{oops");
        fs::remove_dir_all(s.dir).unwrap();
    }
    #[test]
    fn parallel_updates_do_not_get_lost() {
        let s = Store::at(temp("parallel"));
        std::thread::scope(|t| for i in 0..8 { let s = &s; t.spawn(move || s.update(INSTANCES, |l| { l.push(json!({ "id": i })); Ok(()) }).unwrap()); });
        assert_eq!(s.list(INSTANCES).len(), 8);
        fs::remove_dir_all(s.dir).unwrap();
    }
}
