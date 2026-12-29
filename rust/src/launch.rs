//! Команда запуска и процесс игры.
use crate::{servers, bail, error::Res, install::{self, rule_ok, Native}, re, util::{arr, dashed, hidden, read_json, st}, versions::jar_path};
use md5::{Digest, Md5};
use serde_json::Value;
use std::{fs, io::{BufRead, BufReader, Read}, path::{Path, PathBuf}, process::{Child, Stdio}, sync::Arc, thread::JoinHandle};

/// Сессия лицензионного аккаунта.
#[derive(Clone)]
pub struct Auth { pub uuid: String, pub token: String }

pub struct Options { pub username: String, pub java: PathBuf, pub game_dir: PathBuf, pub ram_mb: u64, pub jvm: Vec<String>, pub auth: Option<Auth>, pub demo: bool, pub server: Option<String> }
pub struct Cmd { pub java: PathBuf, pub args: Vec<String>, pub cwd: PathBuf }

/// UUID игрока без лицензии: так его считает сам Minecraft.
pub fn offline_uuid(name: &str) -> String {
    let mut h: [u8; 16] = Md5::digest(format!("OfflinePlayer:{name}")).into();
    h[6] = (h[6] & 0x0f) | 0x30;
    h[8] = (h[8] & 0x3f) | 0x80;
    dashed(&h)
}

fn extract_natives(list: &[Native], dir: &Path) -> Res<()> {
    fs::create_dir_all(dir)?;
    for n in list {
        if !n.file.exists() { continue }
        let mut zip = zip::ZipArchive::new(fs::File::open(&n.file)?)?;
        for i in 0..zip.len() {
            let mut e = zip.by_index(i)?;
            let name = e.name().to_string();
            if e.is_dir() || name.starts_with("META-INF") || n.exclude.iter().any(|x| name.starts_with(x)) { continue }
            let Some(base) = Path::new(&name).file_name() else { continue };
            let out = dir.join(base);
            if !out.exists() { std::io::copy(&mut e, &mut fs::File::create(out)?)?; }
        }
    }
    Ok(())
}

fn flat(list: &[Value], feats: &[&str]) -> Vec<String> {
    let mut out = vec![];
    for a in list {
        match a {
            Value::String(s) => out.push(s.clone()),
            _ if rule_ok(&a["rules"], feats) => match &a["value"] {
                Value::String(s) => out.push(s.clone()),
                v => out.extend(v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string))),
            },
            _ => {}
        }
    }
    out
}

pub fn build(root: &Path, vj: &Value, o: Options) -> Res<Cmd> {
    let plan = install::plan(root, vj)?;
    let base = st(vj, "_base");
    let natives = root.join("versions").join(base).join(format!("natives-{}", st(vj, "id")));
    extract_natives(&plan.natives, &natives)?;
    let assets = root.join("assets");
    let idx = vj["assetIndex"]["id"].as_str().unwrap_or("");
    let game_assets = match read_json(&assets.join("indexes").join(format!("{idx}.json"))) {
        Some(j) if j["map_to_resources"] == true => o.game_dir.join("resources"),
        Some(j) if j["virtual"] == true => assets.join("virtual").join(idx),
        _ => assets.clone(),
    };
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let cp = plan.cp.iter().map(|p| s(p)).chain([s(&jar_path(root, base))]).collect::<Vec<_>>().join(";");
    let (uuid, token, kind) = match &o.auth { Some(a) => (a.uuid.clone(), a.token.clone(), "msa"), None => (offline_uuid(&o.username), "0".into(), "legacy") };
    let var = |k: &str| -> Option<String> {
        Some(match k {
            "auth_player_name" => o.username.clone(), "version_name" => base.into(), "game_directory" => s(&o.game_dir), "assets_root" => s(&assets), "assets_index_name" => idx.into(),
            "auth_uuid" => uuid.clone(), "auth_access_token" | "auth_session" => token.clone(), "clientid" | "auth_xuid" => "0".into(), "user_type" => kind.into(), "user_properties" => "{}".into(),
            "version_type" => vj["type"].as_str().unwrap_or("release").into(), "natives_directory" => s(&natives), "launcher_name" => "SleepModeLauncher".into(), "launcher_version" => env!("CARGO_PKG_VERSION").into(),
            "classpath" => cp.clone(), "classpath_separator" => ";".into(), "library_directory" => s(&root.join("libraries")), "game_assets" => s(&game_assets),
            "quickPlayMultiplayer" => o.server.clone()?,
            "resolution_width" => "854".into(), "resolution_height" => "480".into(),
            _ => return None,
        })
    };
    let sub = |x: &String| re!(r"\$\{(\w+)\}").replace_all(x, |c: &regex::Captures| var(&c[1]).unwrap_or_else(|| c[0].to_string())).into_owned();

    let mut feats = vec![];
    if o.demo { feats.push("is_demo_user") }
    if o.server.is_some() { feats.push("is_quick_play_multiplayer") }
    let feats = feats.as_slice();
    let modern = vj["arguments"].is_object();
    let mut jvm = if modern { flat(arr(&vj["arguments"], "jvm"), feats) } else { vec![] };
    if !jvm.iter().any(|a| a.contains("java.library.path")) { jvm.insert(0, "-Djava.library.path=${natives_directory}".into()) }
    if !jvm.iter().any(|a| a.contains("${classpath}")) { jvm.extend(["-cp".into(), "${classpath}".into()]) }
    let mut game: Vec<String> = if modern { flat(arr(&vj["arguments"], "game"), feats) } else { st(vj, "minecraftArguments").split_whitespace().map(str::to_string).collect() };
    if o.demo && !game.iter().any(|a| a == "--demo") { game.push("--demo".into()) }
    if let Some(s) = o.server.as_ref().filter(|_| !game.iter().any(|a| a.contains("${quickPlayMultiplayer}"))) {
        let (host, port) = servers::direct(s)?; // до 1.20 игра сама не узнаёт порт хостинга
        game.extend(["--server".into(), host, "--port".into(), port.to_string()]);
    }
    let main = st(vj, "mainClass");
    if main.is_empty() { bail!("В файле версии нет главного класса: проверьте файлы игры") }

    let mut args = vec![format!("-Xmx{}M", o.ram_mb), format!("-Xms{}M", o.ram_mb.min(512))];
    args.extend(o.jvm.iter().cloned());
    args.extend(jvm.iter().map(sub));
    args.push(main.into());
    args.extend(game.iter().map(sub));
    Ok(Cmd { java: o.java, args, cwd: o.game_dir })
}

/// Запускает игру; строки вывода приходят в `on_line`. Потоки чтения закончатся вместе с игрой.
pub fn start(cmd: &Cmd, on_line: Arc<dyn Fn(&str) + Send + Sync>) -> Res<(Child, Vec<JoinHandle<()>>)> {
    fs::create_dir_all(&cmd.cwd)?;
    let mut p = match hidden(&cmd.java).args(&cmd.args).current_dir(&cmd.cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(p) => p,
        Err(e) if e.raw_os_error() == Some(206) => bail!("Слишком длинный путь к игре: выберите папку покороче, например D:\\Games"),
        Err(e) => bail!("Не удалось запустить Java: {e}"),
    };
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [p.stdout.take().map(|x| Box::new(x) as _), p.stderr.take().map(|x| Box::new(x) as _)];
    let threads = pipes.into_iter().flatten().map(|pipe| {
        let f = on_line.clone();
        std::thread::spawn(move || for l in BufReader::new(pipe).split(b'\n').map_while(Result::ok) { f(String::from_utf8_lossy(&l).trim_end_matches('\r')) })
    }).collect();
    Ok((p, threads))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;
    use serde_json::json;

    fn opts(dir: &Path) -> Options { Options { username: "Notch".into(), java: "java".into(), game_dir: dir.join("game"), ram_mb: 3072, jvm: vec!["-XX:+UseG1GC".into()], auth: None, demo: false, server: None } }

    #[test]
    fn uuid_matches_minecraft() { assert_eq!(offline_uuid("Notch"), "b50ad385-829d-3141-a216-7e7d7539ba7f") }

    #[test]
    fn modern_command() {
        let r = temp("launch");
        let vj = json!({ "id": "fabric-1.21", "_base": "1.21", "mainClass": "Knot", "assetIndex": { "id": "17" }, "libraries": [],
            "arguments": { "jvm": ["-Djava.library.path=${natives_directory}", "-cp", "${classpath}"], "game": ["--username", "${auth_player_name}", "--uuid", "${auth_uuid}", "--version", "${version_name}", "${unknown}",
                { "rules": [{ "action": "allow", "features": { "is_demo_user": true } }], "value": "--demo" },
                { "rules": [{ "action": "allow", "features": { "is_quick_play_multiplayer": true } }], "value": ["--quickPlayMultiplayer", "${quickPlayMultiplayer}"] }] } });
        let c = build(&r, &vj, Options { server: Some("a.aternos.me".into()), ..opts(&r) }).unwrap();
        assert_eq!(c.args[c.args.len() - 2..], ["--quickPlayMultiplayer", "a.aternos.me"]);
        let c = build(&r, &vj, opts(&r)).unwrap();
        assert_eq!(c.args[..3], ["-Xmx3072M", "-Xms512M", "-XX:+UseG1GC"]);
        let at = c.args.iter().position(|a| a == "Knot").unwrap();
        assert_eq!(c.args[at + 1..], ["--username", "Notch", "--uuid", "b50ad385-829d-3141-a216-7e7d7539ba7f", "--version", "1.21", "${unknown}"]);
        assert!(c.args.iter().any(|a| a.starts_with("-Djava.library.path=") && a.contains("natives-fabric-1.21")));
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn old_command() {
        let r = temp("launch-old");
        let vj = json!({ "id": "1.8.9", "_base": "1.8.9", "mainClass": "Main", "libraries": [], "minecraftArguments": "--username ${auth_player_name} --accessToken ${auth_access_token}" });
        let mut o = opts(&r);
        o.auth = Some(Auth { uuid: "u".into(), token: "t".into() });
        let c = build(&r, &vj, o).unwrap();
        assert!(c.args.iter().any(|a| a == "-cp") && c.args.iter().any(|a| a.starts_with("-Djava.library.path=")));
        assert_eq!(c.args[c.args.len() - 4..], ["--username", "Notch", "--accessToken", "t"]);
        let c = build(&r, &vj, Options { server: Some("26.1.2.3:5000".into()), ..opts(&r) }).unwrap();
        assert_eq!(c.args[c.args.len() - 4..], ["--server", "26.1.2.3", "--port", "5000"]);
        fs::remove_dir_all(r).unwrap();
    }
}
