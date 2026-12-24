//! Моды, которые лаунчер ставит одной кнопкой: скины по сети (CustomSkinLoader), «Боря» и SleepSwitch из самого лаунчера.
use crate::{bail, error::Res, modrinth, mods::{self, inst_dir, install_quiet, mods_dir}, net::Cancel, re, skins, util::{self, read_json, st}};
use regex::Regex;
use serde_json::{json, Value};
use std::{collections::HashSet, fs, path::Path};

fn find(root: &Path, inst: &Value, jar: &Regex) -> Option<String> { mods::files(root, st(inst, "id")).into_iter().find(|f| jar.is_match(f)) }
fn state(file: Option<String>, supported: bool) -> Value {
    json!({ "supported": supported, "installed": file.is_some(), "enabled": file.as_ref().is_some_and(|f| !f.ends_with(".disabled")), "file": file })
}

/* ---------- скины по сети ---------- */
pub mod skin {
    use super::*;
    fn jar() -> &'static Regex { re!(r"(?i)customskinloader.*\.jar(\.disabled)?$") }

    pub fn status(root: &Path, inst: &Value) -> Value { state(find(root, inst, jar()), st(inst, "loader") != "vanilla") }
    pub fn install(root: &Path, inst: &Value) -> Res<()> {
        let loader = match st(inst, "loader") { "quilt" => "fabric", l @ ("fabric" | "forge" | "neoforge") => l, _ => bail!("Для этого загрузчика мод скинов недоступен: нужен Fabric, Quilt, Forge или NeoForge") };
        if find(root, inst, jar()).is_some() { return Ok(()) }
        let plan = modrinth::plan("customskinloader", loader, st(inst, "mc"), HashSet::new(), &Cancel::default())?;
        install_quiet(root, st(inst, "id"), &plan).map(|_| ())
    }
    pub fn remove(root: &Path, inst: &Value) -> Res<()> { match find(root, inst, jar()) { Some(f) => mods::remove(root, st(inst, "id"), &f), None => Ok(()) } }

    const SOURCE: &str = "SleepModeLocal";
    fn source(slim: bool) -> Value { json!({ "name": SOURCE, "type": "Legacy", "checkPNG": false, "skin": "LocalSkin/skins/{USERNAME}.png", "model": if slim { "slim" } else { "default" } }) }

    /// Перед запуском: кладёт выбранный в лаунчере скин в папку мода и ставит этот источник первым.
    /// Так свой скин виден в игре даже с ником, которого нет ни на Mojang, ни на Ely.by. Без мода ничего не делает.
    pub fn prepare(root: &Path, id: &str, username: &str, skin: Option<&Value>) -> Res<()> {
        if status(root, &json!({ "id": id, "loader": "fabric" }))["enabled"] != true || !re!(r"^[A-Za-z0-9_]{1,16}$").is_match(username) { return Ok(()) }
        let base = inst_dir(root, id)?.join("CustomSkinLoader");
        let dir = base.join("LocalSkin").join("skins");
        let (png, mark) = (dir.join(format!("{username}.png")), dir.join(format!("{username}.sleepmode")));
        let Some((skin, bytes)) = skin.and_then(|s| Some((s, skins::parse(st(s, "data")).ok()?))) else {
            if mark.exists() { util::remove(&png)?; util::remove(&mark)? } // убираем только то, что клали сами
            return Ok(());
        };
        util::write_atomic(&png, &bytes)?;
        fs::write(&mark, "")?;
        let mine = source(skin["slim"] == true);
        let cfg_file = base.join("CustomSkinLoader.json");
        match read_json(&cfg_file).filter(|c| c["loadlist"].is_array()) {
            Some(mut cfg) => {
                let list = cfg["loadlist"].as_array_mut().unwrap();
                if list.first() == Some(&mine) { return Ok(()) }
                list.retain(|x| x["name"] != SOURCE);
                list.insert(0, mine);
                util::write_atomic(&cfg_file, serde_json::to_string_pretty(&cfg)?.as_bytes())
            }
            // мод ещё не запускался: сам возьмёт источник отсюда при первом запуске
            None => util::write_atomic(&base.join("ExtraList").join(format!("{SOURCE}.json")), serde_json::to_string_pretty(&mine)?.as_bytes()),
        }
    }
}

/* ---------- моды из лаунчера (Fabric 1.21.1) ---------- */
pub struct Bundled { jar: fn() -> &'static Regex, file: &'static str, bytes: &'static [u8] }
pub static BORYA: Bundled = Bundled { jar: || re!(r"(?i)^mcfriend.*\.jar(\.disabled)?$"), file: "mcfriend.jar", bytes: include_bytes!("../../next/src/main/bundled/borya.jar") };
pub static MOD_SWITCH: Bundled = Bundled { jar: || re!(r"(?i)^sleepswitch.*\.jar(\.disabled)?$"), file: "sleepswitch.jar", bytes: include_bytes!("../../next/src/main/bundled/sleepswitch.jar") };
const MC: &str = "1.21.1";

impl Bundled {
    pub fn status(&self, root: &Path, inst: &Value) -> Value {
        let reason = if !matches!(st(inst, "loader"), "fabric" | "quilt") { Some("Нужен Fabric (или Quilt)".into()) } else if st(inst, "mc") != MC { Some(format!("Мод сделан под Minecraft {MC}")) } else { None };
        let mut s = state(find(root, inst, (self.jar)()), reason.is_none());
        s["reason"] = reason.map_or(Value::Null, Value::String);
        s
    }
    /// Нужен Fabric API; если его нет в сборке, докачивается с Modrinth.
    pub fn install(&self, root: &Path, inst: &Value) -> Res<()> {
        let s = self.status(root, inst);
        if let Some(r) = s["reason"].as_str() { bail!("{r}") }
        if s["installed"] == true { return Ok(()) }
        let id = st(inst, "id");
        if find(root, inst, re!(r"(?i)^fabric-api.*\.jar(\.disabled)?$")).is_none() {
            install_quiet(root, id, &modrinth::plan("fabric-api", "fabric", MC, HashSet::new(), &Cancel::default())?)?;
        }
        util::write_atomic(&mods_dir(root, id)?.join(self.file), self.bytes)
    }
    /// Fabric API остаётся: им могут пользоваться другие моды.
    pub fn remove(&self, root: &Path, inst: &Value) -> Res<()> { match find(root, inst, (self.jar)()) { Some(f) => mods::remove(root, st(inst, "id"), &f), None => Ok(()) } }
}

/// Авторские сборки внутри лаунчера: (файл, значок).
pub fn author_pack(name: &str) -> Res<(&'static [u8], &'static str)> {
    match name {
        "Sleep Atmosphere" => Ok((include_bytes!("../../next/src/main/bundled/sleep-atmosphere.mrpack"), "forest")),
        "Sleep Adventures" => Ok((include_bytes!("../../next/src/main/bundled/sleep-adventures.mrpack"), "trail")),
        _ => bail!("Неизвестная авторская сборка"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_mod_life() {
        let r = util::temp("addons");
        let inst = json!({ "id": "a", "loader": "fabric", "mc": MC });
        assert!(BORYA.install(&r, &json!({ "id": "a", "loader": "forge", "mc": MC })).is_err());
        assert!(BORYA.status(&r, &json!({ "id": "a", "loader": "fabric", "mc": "1.20" }))["reason"].is_string());
        let d = mods_dir(&r, "a").unwrap();
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("fabric-api-1.jar"), "").unwrap(); // есть API — сеть не нужна
        BORYA.install(&r, &inst).unwrap();
        assert_eq!(BORYA.status(&r, &inst)["enabled"], true);
        BORYA.remove(&r, &inst).unwrap();
        assert!(d.join("fabric-api-1.jar").exists() && BORYA.status(&r, &inst)["installed"] == false);
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn author_packs_open() {
        for n in ["Sleep Atmosphere", "Sleep Adventures"] { assert_eq!(crate::packs::bundled(author_pack(n).unwrap().0).unwrap().loader, "fabric") }
        assert!(author_pack("x").is_err());
    }
    #[test]
    fn local_skin() {
        let r = util::temp("skinmod");
        let d = mods_dir(&r, "a").unwrap();
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("CustomSkinLoader_Fabric-14.jar"), "").unwrap();
        let s = json!({ "data": skins::sample(64, 64), "slim": true });
        let base = r.join("instances/a/CustomSkinLoader");
        skin::prepare(&r, "a", "Steve", Some(&s)).unwrap();
        assert!(base.join("LocalSkin/skins/Steve.png").exists() && base.join("ExtraList/SleepModeLocal.json").exists());
        fs::write(base.join("CustomSkinLoader.json"), r#"{"v":1,"loadlist":[{"name":"Mojang"}]}"#).unwrap();
        skin::prepare(&r, "a", "Steve", Some(&s)).unwrap();
        skin::prepare(&r, "a", "Steve", Some(&s)).unwrap();
        let c = read_json(&base.join("CustomSkinLoader.json")).unwrap();
        assert_eq!((c["loadlist"].as_array().unwrap().len(), &c["loadlist"][0]["model"], &c["v"]), (2, &json!("slim"), &json!(1)));
        skin::prepare(&r, "a", "Steve", None).unwrap();
        assert!(!base.join("LocalSkin/skins/Steve.png").exists());
        fs::remove_dir_all(r).unwrap();
    }
}
