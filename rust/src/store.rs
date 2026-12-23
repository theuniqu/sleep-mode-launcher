//! Хранилище: те же JSON-файлы, что у версии на Electron. Прототип держит их в своей папке и данные игрока не трогает.
use serde_json::{json, Value};
use std::{env, fs, path::PathBuf, sync::Mutex};

pub struct Store {
    dir: PathBuf,
    lock: Mutex<()>,
}

fn defaults() -> Value {
    serde_json::from_str(include_str!("defaults.json")).expect("defaults.json")
}

impl Store {
    pub fn open() -> Self {
        let dir = env::var_os("SML_USERDATA").map(PathBuf::from).unwrap_or_else(|| {
            PathBuf::from(env::var_os("APPDATA").unwrap_or_default()).join("Sleep Mode Launcher Rust")
        });
        Store { dir, lock: Mutex::new(()) }
    }

    pub fn dir(&self) -> String {
        self.dir.to_string_lossy().into_owned()
    }

    fn read(&self, name: &str) -> Option<Value> {
        serde_json::from_str(&fs::read_to_string(self.dir.join(name)).ok()?).ok()
    }

    pub fn list(&self, name: &str) -> Value {
        self.read(name).filter(Value::is_array).unwrap_or_else(|| json!([]))
    }

    pub fn settings(&self) -> Value {
        let mut all = defaults();
        if let (Some(all), Some(Value::Object(saved))) = (all.as_object_mut(), self.read("settings.json")) {
            all.extend(saved);
        }
        all
    }

    /// Меняет только известные настройки; запись через временный файл, чтобы не потерять данные при сбое.
    pub fn patch_settings(&self, patch: &Value) -> Result<Value, String> {
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        let known = defaults();
        let mut all = self.settings();
        for (key, value) in patch.as_object().ok_or("Ожидались настройки")? {
            if known.get(key).is_some() {
                all[key] = value.clone();
            }
        }
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join("settings.json.tmp");
        fs::write(&tmp, all.to_string()).map_err(|e| e.to_string())?;
        fs::rename(&tmp, self.dir.join("settings.json")).map_err(|e| e.to_string())?;
        Ok(all)
    }

    /// Токены в интерфейс не попадают: отдаются только публичные поля.
    pub fn accounts(&self) -> Value {
        let mut list = self.list("accounts.json");
        for acc in list.as_array_mut().into_iter().flatten() {
            if let Some(acc) = acc.as_object_mut() {
                acc.retain(|k, _| matches!(k.as_str(), "id" | "type" | "name" | "uuid" | "skinId"));
            }
        }
        json!({ "active": self.settings()["activeAccount"], "list": list })
    }

    pub fn game_root(&self) -> String {
        match self.settings()["gameDir"].as_str() {
            Some(d) if !d.is_empty() => d.to_string(),
            _ => self.dir.join("game").to_string_lossy().into_owned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> Store {
        let dir = env::temp_dir().join(format!("sml-rust-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Store { dir, lock: Mutex::new(()) }
    }

    #[test]
    fn settings_keep_defaults_and_drop_unknown() {
        let s = temp("settings");
        s.patch_settings(&json!({ "ramMb": 6144, "evil": 1 })).unwrap();
        let all = s.settings();
        assert_eq!(all["ramMb"], 6144);
        assert_eq!(all["language"], "ru");
        assert!(all.get("evil").is_none());
    }

    #[test]
    fn tokens_never_leave_store() {
        let s = temp("accounts");
        fs::write(s.dir.join("accounts.json"), r#"[{"id":"1","type":"microsoft","name":"A","refresh":"enc:SECRET"}]"#).unwrap();
        assert!(!s.accounts().to_string().contains("SECRET"));
    }
}
