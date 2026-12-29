//! Первый запуск: сборки, аккаунты, скины и настройки из версии на Electron.
//! Старая папка только читается. Игра (сборки, миры, версии) остаётся на месте: новый лаунчер работает с той же папкой.
use crate::{bail, error::Res, instances, secret, skins, store::{Store, ACCOUNTS, INSTANCES, SKINS}, util::{cut, now_ms, st, valid_id, write_atomic}};
use aes_gcm::{aead::{Aead, KeyInit}, Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{env, fs, io::ErrorKind, path::{Path, PathBuf}};

/// Отметка незаконченного переноса: если лаунчер закрыли посередине, следующий запуск начнёт заново.
const PENDING: &str = "migrate.pending";
const OWN_FILES: [&str; 5] = ["settings.json", INSTANCES, ACCOUNTS, SKINS, "ai.json"];

/// Папка данных версии на Electron. С подменной папкой данных (проверки) настоящая не читается, только указанная явно.
pub fn old_dir() -> Option<PathBuf> {
    if let Some(d) = env::var_os("SML_OLDDATA") { return Some(d.into()) }
    if env::var_os("SML_USERDATA").is_some() { return None }
    Some(PathBuf::from(env::var_os("APPDATA")?).join("Sleep Mode Launcher"))
}

/// Папка данных старой версии, если установщик заменил саму программу: тогда данные принадлежат нам.
pub fn replaced() -> Option<PathBuf> { old_dir().filter(|d| d.join("replaced-by-rust").exists()) }

/// Нет файла — null; файл есть, но не читается — ошибка: иначе сборки пропали бы молча.
fn load(dir: &Path, name: &str) -> Res<Value> {
    match fs::read(dir.join(name)) {
        Ok(b) => serde_json::from_slice(b.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&b)).map_err(|_| format!("Файл {name} старого лаунчера повреждён").into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e.into()),
    }
}
fn items(v: Value) -> Vec<Value> { match v { Value::Array(a) => a, _ => vec![] } }

/// Ключ, которым Electron шифрует токены: лежит в «Local State», защищён учётной записью Windows.
fn electron_key(dir: &Path) -> Option<Vec<u8>> {
    let v = load(dir, "Local State").ok()?;
    let k = B64.decode(st(&v["os_crypt"], "encrypted_key")).ok()?;
    secret::unprotect(k.strip_prefix(b"DPAPI")?).filter(|k| k.len() == 32)
}
fn open_secret(s: &str, key: Option<&[u8]>) -> String {
    let run = || -> Option<Vec<u8>> {
        if let Some(x) = s.strip_prefix("raw:") { return B64.decode(x).ok() }
        let b = B64.decode(s.strip_prefix("enc:")?).ok()?;
        let b = b.strip_prefix(b"v10")?;
        if b.len() < 12 { return None }
        Aes256Gcm::new_from_slice(key?).ok()?.decrypt(Nonce::from_slice(&b[..12]), &b[12..]).ok()
    };
    run().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default()
}

fn instance(old: &Value) -> Option<Value> {
    let id = valid_id(st(old, "id")).ok()?;
    let mut v = old.clone();
    if st(&v, "mc").is_empty() { v["mc"] = old["version"].clone() } // выпуски 2.x
    if st(&v, "name").trim().is_empty() { v["name"] = cut(id, 8).into() }
    if !v["created"].is_u64() { v["created"] = now_ms().into() }
    if !v["playedMs"].is_u64() { v["playedMs"] = 0.into() }
    if !v["lastPlayed"].is_u64() { v["lastPlayed"] = Value::Null }
    instances::normalize(&v, Some(&v)).ok()
}
fn account(old: &Value, key: Option<&[u8]>) -> Option<Value> {
    let kind = st(old, "type");
    if st(old, "id").is_empty() || st(old, "name").is_empty() || !matches!(kind, "offline" | "microsoft") { return None }
    let mut v = json!({ "id": old["id"], "type": kind, "name": cut(st(old, "name"), 16) });
    for k in ["uuid", "skinId"] { if old[k].is_string() { v[k] = old[k].clone() } }
    // токен не открылся — аккаунт остаётся, лаунчер попросит войти ещё раз
    if kind == "microsoft" { v["refresh"] = secret::seal(&open_secret(st(old, "refresh"), key)).unwrap_or_default().into() }
    Some(v)
}

/// Переносит данные, если у нового лаунчера ещё нет своих. Возвращает число сборок или None, если переносить нечего.
pub fn run(s: &Store, old: &Path) -> Res<Option<usize>> {
    let own = |n: &str| s.dir().join(n);
    if !own(PENDING).exists() && OWN_FILES.iter().any(|f| own(f).exists()) { return Ok(None) }
    if old == s.dir() || !["settings.json", INSTANCES, ACCOUNTS].iter().any(|f| old.join(f).exists()) { return Ok(None) }
    // сначала всё читаем: при ошибке у нового лаунчера ничего не появится
    let (set, inst, acc, skin, ai) = (load(old, "settings.json")?, load(old, INSTANCES)?, load(old, ACCOUNTS)?, load(old, SKINS)?, load(old, "ai.json")?);
    if !inst.is_null() && !inst.is_array() { bail!("Файл {INSTANCES} старого лаунчера повреждён") }
    let key = electron_key(old);
    let key = key.as_deref();
    let inst: Vec<Value> = items(inst).iter().filter_map(instance).collect();
    let acc: Vec<Value> = items(acc).iter().filter_map(|a| account(a, key)).collect();
    let skin: Vec<Value> = items(skin).into_iter().filter(|x| !st(x, "id").is_empty() && skins::parse(st(x, "data")).is_ok()).collect();

    write_atomic(&own(PENDING), b"")?;
    let n = inst.len();
    for (name, v) in [(INSTANCES, inst), (ACCOUNTS, acc), (SKINS, skin)] { s.update(name, |l| { *l = v; Ok(()) })?; }
    if ai.is_object() {
        let mut a = s.ai();
        for k in ["baseUrl", "model"] { if !st(&ai, k).is_empty() { a[k] = ai[k].clone() } }
        for k in ["proxy", "key"] { a[k] = secret::seal(&open_secret(st(&ai, k), key))?.into() }
        s.set_ai(&a)?;
    }
    // по одной: негодное значение не отменяет остальные; журнал «что нового» у новой программы свой
    for (k, v) in set.as_object().into_iter().flatten() { if k != "gameDir" && k != "lastSeenVersion" { let _ = s.patch_settings(json!({ k: v })); } }
    let game = match st(&set, "gameDir").trim() { "" => old.join("game"), d => d.into() };
    s.patch_settings(json!({ "gameDir": game }))?;
    fs::remove_file(own(PENDING))?;
    Ok(Some(n))
}

/// Папка игры принадлежит ещё установленному старому лаунчеру: удаление нового её не трогает.
pub fn shared_with_old(game: &Path, old: Option<PathBuf>) -> bool {
    let Some(old) = old.filter(|o| o.join("settings.json").exists()) else { return false };
    let theirs = match load(&old, "settings.json") { Ok(v) if !st(&v, "gameDir").trim().is_empty() => st(&v, "gameDir").trim().into(), Ok(_) => old.join("game"), Err(_) => return true };
    let same = |a: &Path, b: &Path| match (fs::canonicalize(a), fs::canonicalize(b)) { (Ok(a), Ok(b)) => a == b, _ => a == b };
    same(game, &theirs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::temp;

    fn seal_like_electron(key: &[u8], s: &str) -> String {
        let n = [7u8; 12];
        let mut b = b"v10".to_vec();
        b.extend(n);
        b.extend(Aes256Gcm::new_from_slice(key).unwrap().encrypt(Nonce::from_slice(&n), s.as_bytes()).unwrap());
        format!("enc:{}", B64.encode(b))
    }
    fn put(d: &Path, name: &str, v: &Value) { fs::create_dir_all(d).unwrap(); fs::write(d.join(name), v.to_string()).unwrap() }
    fn snapshot(d: &Path) -> Vec<(String, Vec<u8>)> { crate::util::ls(d).into_iter().filter(|n| d.join(n).is_file()).map(|n| { let b = fs::read(d.join(&n)).unwrap(); (n, b) }).collect() }

    #[test]
    fn moves_everything_once_and_keeps_old_files() {
        let r = temp("migrate-тест");
        let (old, s) = (r.join("old"), Store::at(r.join("new")));
        let key = [9u8; 32];
        let mut wrapped = b"DPAPI".to_vec();
        wrapped.extend(secret::protect(&key).unwrap());
        put(&old, "Local State", &json!({ "os_crypt": { "encrypted_key": B64.encode(wrapped) } }));
        put(&old, "settings.json", &json!({ "accent": "#123456", "ramMb": 6144, "backupKeep": "плохо", "selectedInstance": "a1", "activeAccount": "n", "lastSeenVersion": "3.2.4", "wallpaper": "x", "gameDir": "" }));
        put(&old, INSTANCES, &json!([{ "id": "a1", "name": "Мир", "mc": "1.21.1", "loader": "fabric", "loaderVersion": "0.16", "created": 5, "lastPlayed": 6, "playedMs": 7, "favorite": true }, { "id": "b2", "version": "1.8.9" }, { "id": "../evil", "mc": "1.8.9" }]));
        put(&old, ACCOUNTS, &json!([{ "id": "m", "type": "microsoft", "name": "Lic", "uuid": "u", "refresh": seal_like_electron(&key, "токен") }, { "id": "n", "type": "offline", "name": "Nick", "skinId": "s" }]));
        put(&old, SKINS, &json!([{ "id": "s", "name": "С", "data": skins::sample(64, 64), "slim": true }, { "id": "bad", "data": "x" }]));
        put(&old, "ai.json", &json!({ "baseUrl": "https://ai.test/v1", "model": "m", "proxy": "", "key": seal_like_electron(&key, "ключ") }));
        fs::create_dir_all(old.join("game/instances/a1/saves/World")).unwrap();
        let before = snapshot(&old);

        assert_eq!(run(&s, &old).unwrap(), Some(2));
        let l = s.list(INSTANCES);
        assert_eq!((&l[0]["name"], &l[0]["created"], &l[0]["playedMs"], &l[0]["loaderVersion"], &l[1]["mc"], &l[1]["loader"]), (&json!("Мир"), &json!(5), &json!(7), &json!("0.16"), &json!("1.8.9"), &json!("vanilla")));
        let a = s.list(ACCOUNTS);
        assert!(st(&a[0], "refresh").starts_with("dpapi:") && secret::unseal(st(&a[0], "refresh")) == "токен");
        assert!(a[1].get("refresh").is_none() && a[1]["skinId"] == "s");
        assert_eq!(s.list(SKINS).len(), 1);
        assert_eq!((secret::unseal(st(&s.ai(), "key")), s.ai()["model"].clone()), ("ключ".into(), json!("m")));
        let set = s.settings();
        assert_eq!((&set["accent"], &set["ramMb"], &set["backupKeep"], &set["selectedInstance"], &set["activeAccount"], &set["lastSeenVersion"]), (&json!("#123456"), &json!(6144), &json!(5), &json!("a1"), &json!("n"), &Value::Null));
        assert!(s.game_root().join("instances/a1/saves/World").is_dir());
        assert_eq!(snapshot(&old), before);

        s.update(INSTANCES, |l| { l.clear(); Ok(()) }).unwrap();
        assert_eq!(run(&s, &old).unwrap(), None); // второй раз не затирает то, что игрок уже изменил
        assert!(s.list(INSTANCES).is_empty());
        fs::write(s.dir().join(PENDING), "").unwrap();
        assert_eq!(run(&s, &old).unwrap(), Some(2)); // прерванный перенос начинается заново
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn broken_or_missing_data() {
        let r = temp("migrate-broken");
        let (old, s) = (r.join("old"), Store::at(r.join("new")));
        assert_eq!(run(&s, &old).unwrap(), None);
        put(&old, "settings.json", &json!({}));
        fs::write(old.join(INSTANCES), "[{").unwrap();
        assert!(run(&s, &old).is_err() && !s.dir().exists());
        fs::remove_file(old.join(INSTANCES)).unwrap();
        put(&old, ACCOUNTS, &json!([{ "id": "m", "type": "microsoft", "name": "Lic", "uuid": "u", "refresh": "enc:AAAA" }]));
        assert_eq!(run(&s, &old).unwrap(), Some(0)); // без ключа: аккаунт есть, но нужен новый вход
        assert_eq!((s.list(ACCOUNTS).len(), st(&s.list(ACCOUNTS)[0], "refresh")), (1, ""));
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn game_folder_of_old_launcher_is_kept() {
        let r = temp("migrate-shared");
        let old = r.join("old");
        fs::create_dir_all(old.join("game")).unwrap();
        assert!(!shared_with_old(&old.join("game"), Some(old.clone()))); // старого лаунчера уже нет
        put(&old, "settings.json", &json!({}));
        assert!(shared_with_old(&old.join("game"), Some(old.clone())) && !shared_with_old(&r.join("mine"), Some(old.clone())) && !shared_with_old(&old.join("game"), None));
        put(&old, "settings.json", &json!({ "gameDir": r.join("mine") }));
        assert!(shared_with_old(&r.join("mine"), Some(old)));
        fs::remove_dir_all(r).unwrap();
    }
}
