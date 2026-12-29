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
pub fn open_workshop(root: &Path, mc: &str) -> Res<()> {
    use sha2::{Digest, Sha256};
    let mc = crate::versions::valid(mc)?;
    const JAR: &[u8] = include_bytes!("../../next/src/main/bundled/houseguide-workshop.jar");
    let file = root.join("cache/houseguide").join(format!("{:x}.jar", Sha256::digest(JAR)));
    if fs::read(&file).as_deref().ok() != Some(JAR) {
        util::write_atomic(&file, JAR)?;
    }
    let runtime = crate::java::installed(root).into_iter().filter(|j| j.major >= 8).max_by_key(|j| j.major)
        .or_else(|| crate::java::system().into_iter().filter(|j| j.major >= 8).max_by_key(|j| j.major));
    let java = match runtime {
        Some(j) => j,
        None => crate::java::install(root, 21, &crate::progress::Tracker::new(Box::new(|_| {})), &Cancel::default())?,
    };
    let mut child = util::hidden(java.path).args(["-Xmx512m", "-jar"]).arg(file).arg(mc).spawn()?;
    std::thread::sleep(std::time::Duration::from_millis(650));
    if let Some(status) = child.try_wait()? {
        bail!("Не удалось открыть мастерскую HouseGuide ({status})")
    }
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

pub fn author_pack(name: &str) -> Res<(&'static [u8], &'static str)> {
    match name {
        "HouseGuide Fabric 1.21.1" => Ok((include_bytes!("../../next/src/main/bundled/houseguide-fabric.mrpack"), "houseguide")),
        "HouseGuide Forge 1.12.2" => Ok((include_bytes!("../../next/src/main/bundled/houseguide-forge.mrpack"), "houseguide")),
        "SleepFX" => Ok((include_bytes!("../../next/src/main/bundled/sleepfx.mrpack"), "bolt")),
        "Sleep Atmosphere" => Ok((include_bytes!("../../next/src/main/bundled/sleep-atmosphere.mrpack"), "forest")),
        "Sleep Adventures" => Ok((include_bytes!("../../next/src/main/bundled/sleep-adventures.mrpack"), "trail")),
        _ => bail!("Неизвестная авторская сборка"),
    }
}

/* ---------- обновление установленной сборки SleepFX ---------- */
/// Прежние выпуски мода: заменяется только файл, который игрок не менял.
const OLD_SLEEPFX: [(&str, &str); 2] = [
    ("sleepfx-0.8.2.jar", "cbafa5b416e2608d2a12702534c304d2a931d075a12ecb921566e622d86150fb"),
    ("sleepfx-0.8.3.jar", "e4b8356512f980af0afa17e4e29fd8ba8443b621f2986bc414139c0591c50629"),
];

/// Новые файлы сначала собираются в соседней папке; сборка меняется, только когда всё скачано и проверено.
pub fn update_sleepfx(dir: &Path, check: &dyn Fn() -> Res<()>, emit: crate::progress::Emit) -> Res<Value> {
    let stage = dir.with_file_name(format!(".sleepfx-{}", util::short_id()));
    let r = (|| {
        let r = crate::packs::apply(crate::packs::bundled(author_pack("SleepFX")?.0)?, &stage, emit, &Cancel::default())?;
        check()?;
        merge_update(dir, &stage, &OLD_SLEEPFX)?;
        Ok(r)
    })();
    let _ = fs::remove_dir_all(&stage);
    r
}

/// Чужие и изменённые вручную файлы не трогает: при первом расхождении останавливается и убирает уже добавленное.
fn merge_update(dir: &Path, stage: &Path, old: &[(&str, &str)]) -> Res<()> {
    let mods = dir.join("mods");
    let names = util::ls(&mods);
    let prev = names.iter().find_map(|n| old.iter().find(|o| o.0 == n));
    if let Some((n, sum)) = prev { if !crate::net::Sum::Sha256((*sum).into()).matches(&mods.join(n)) { bail!("Файл изменён вручную: {n}") } }
    let mut copies = vec![];
    for sub in ["mods", "shaderpacks", "config"] {
        let (from, to) = (stage.join(sub), dir.join(sub));
        fs::create_dir_all(&to)?;
        if fs::symlink_metadata(&to)?.is_symlink() { bail!("Папка является ссылкой: {sub}") }
        for file in util::ls(&from) {
            if sub == "mods" {
                let prefix = if file.starts_with("fabric-api-") { "fabric-api-".into() } else { format!("{}-", file.split('-').next().unwrap_or("")).to_lowercase() };
                if let Some(n) = names.iter().find(|n| mods::is_jar(n) && n.to_lowercase().starts_with(&prefix) && **n != file && prev.is_none_or(|p| p.0 != n.as_str())) { bail!("Обнаружена другая версия мода: {n}") }
            }
            let (src, dest) = (from.join(&file), to.join(&file));
            if !dest.exists() { copies.push((src, dest)) }
            else if sub != "config" && fs::read(&src)? != fs::read(&dest)? { bail!("Файл изменён вручную: {file}") }
        }
    }
    let r = (|| -> Res<()> {
        for (src, dest) in &copies { fs::copy(src, dest)?; }
        if let Some((n, _)) = prev { fs::rename(mods.join(n), dir.join(format!("{n}.{}.bak", util::now_ms())))? }
        Ok(())
    })();
    if r.is_err() { for (_, dest) in &copies { let _ = fs::remove_file(dest); } }
    r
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
        for n in ["SleepFX", "Sleep Atmosphere", "Sleep Adventures"] { assert_eq!(crate::packs::bundled(author_pack(n).unwrap().0).unwrap().loader, "fabric") }
        assert!(author_pack("x").is_err());
    }
    #[test]
    fn houseguide_packs_install_side_by_side() {
        let root = util::temp("houseguide");
        for (name, mc, loader, version) in [
            ("HouseGuide Fabric 1.21.1", "1.21.1", "fabric", "0.20.1"),
            ("HouseGuide Forge 1.12.2", "1.12.2", "forge", "14.23.5.2860"),
        ] {
            let (bytes, icon) = author_pack(name).unwrap();
            assert_eq!(icon, "houseguide");
            let pack = crate::packs::bundled(bytes).unwrap();
            assert_eq!(pack.name, name);
            assert_eq!(pack.mc, mc);
            assert_eq!(pack.loader, loader);
            assert_eq!(pack.loader_version.as_deref(), Some(version));
            let dir = root.join(loader);
            let result = crate::packs::apply(pack, &dir, Box::new(|_| {}), &Cancel::default()).unwrap();
            assert_eq!(result["failed"], json!([]));
            let mods = dir.join("mods");
            assert_eq!(util::ls(&mods).len(), if loader == "fabric" { 2 } else { 1 });
            assert_eq!(mods.join("fabric-api-0.116.15+1.21.1.jar").is_file(), loader == "fabric");
            let jar = fs::File::open(mods.join(format!("houseguide-{loader}-{mc}-1.1.0.jar"))).unwrap();
            let zip = zip::ZipArchive::new(jar).unwrap();
            assert_eq!(zip.file_names().any(|n| n == "fabric.mod.json"), loader == "fabric");
            assert!(zip.file_names().any(|n| n.ends_with("/studio/Studio.class")));
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn sleepfx_update_keeps_player_files() {
        let r = util::temp("sleepfx");
        let (dir, stage) = (r.join("a"), r.join("stage"));
        let put = |p: std::path::PathBuf, s: &str| { fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, s).unwrap() };
        for (f, s) in [("mods/sleepfx-0.8.4.jar", "new"), ("mods/iris-2.jar", "iris"), ("shaderpacks/a.zip", "sh"), ("config/x.json", "from pack")] { put(stage.join(f), s) }
        put(dir.join("mods/sleepfx-0.8.3.jar"), "old");
        put(dir.join("config/x.json"), "mine");
        let sum = |s: &str| { use sha2::Digest; util::hex(&sha2::Sha256::digest(s)) };
        let (good, bad) = (sum("old"), sum("other"));
        assert!(merge_update(&dir, &stage, &[("sleepfx-0.8.3.jar", &bad)]).is_err()); // старый файл меняли
        put(dir.join("mods/iris-1.jar"), "x");
        assert!(merge_update(&dir, &stage, &[("sleepfx-0.8.3.jar", &good)]).unwrap_err().to_string().contains("iris-1.jar"));
        assert!(!dir.join("mods/sleepfx-0.8.4.jar").exists());
        fs::remove_file(dir.join("mods/iris-1.jar")).unwrap();
        merge_update(&dir, &stage, &[("sleepfx-0.8.3.jar", &good)]).unwrap();
        assert_eq!(util::ls(&dir.join("mods")).len(), 2);
        assert_eq!(fs::read_to_string(dir.join("config/x.json")).unwrap(), "mine");
        assert!(util::ls(&dir).iter().any(|n| n.starts_with("sleepfx-0.8.3.jar.") && n.ends_with(".bak")));
        merge_update(&dir, &stage, &[("sleepfx-0.8.3.jar", &good)]).unwrap(); // повтор ничего не ломает
        fs::remove_dir_all(r).unwrap();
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
