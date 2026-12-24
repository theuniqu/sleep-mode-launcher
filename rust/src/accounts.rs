//! Аккаунты: лицензия Microsoft и ники. Сессии Minecraft живут в памяти, refresh-токен хранится зашифрованным.
use crate::{auth::{self, Loopback, Pkce, Profile}, bail, error::{Error, Res}, launch::Auth, net::Cancel, secret, skins, store::{Store, ACCOUNTS, SKINS}, util::{cut, now_ms, open_url, st, uuid}};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex, time::Duration};

pub const NEED_LICENSE: &str = "Нужна лицензия Minecraft: войдите через Microsoft в аккаунт, где куплена игра. После этого можно играть и по нику";

#[derive(Default)]
pub struct Accounts { sessions: Mutex<HashMap<String, Profile>>, login: Mutex<Option<Cancel>> }

fn client_id(s: &Store) -> String { match st(&s.settings(), "msClientId").trim() { "" => auth::CLIENT_ID.into(), id => id.into() } }

/// Список для интерфейса, без токенов.
pub fn public(s: &Store) -> Value {
    let mut list = s.list(ACCOUNTS);
    for a in &mut list { if let Some(o) = a.as_object_mut() { o.shift_remove("refresh"); } }
    json!({ "active": s.settings()["activeAccount"], "list": list })
}
pub fn active(s: &Store) -> Option<Value> { s.find(ACCOUNTS, st(&s.settings(), "activeAccount")) }

/// Аккаунт с купленной игрой: такая запись появляется только после ответа Minecraft Services, что лицензия есть.
fn licensed(s: &Store) -> Option<Value> {
    s.list(ACCOUNTS).into_iter().find(|a| a["type"] == "microsoft" && !st(a, "uuid").is_empty() && !secret::unseal(st(a, "refresh")).is_empty())
}

pub fn add_offline(s: &Store, name: &str) -> Res<Value> {
    if licensed(s).is_none() { bail!("{NEED_LICENSE}") }
    let n = cut(&name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect::<String>(), 16);
    if n.len() < 3 { bail!("Ник: от 3 до 16 символов (латиница, цифры, _)") }
    let id = uuid();
    s.update(ACCOUNTS, |l| { l.push(json!({ "id": id, "type": "offline", "name": n })); Ok(()) })?;
    if !s.settings()["activeAccount"].is_string() { s.patch_settings(json!({ "activeAccount": id }))?; }
    Ok(public(s))
}
pub fn set_active(s: &Store, id: &str) -> Res<Value> { if s.find(ACCOUNTS, id).is_none() { bail!("Аккаунт не найден") } s.patch_settings(json!({ "activeAccount": id }))?; Ok(public(s)) }
pub fn set_skin(s: &Store, id: &str, skin: Value) -> Res<Value> {
    s.update(ACCOUNTS, |l| { for a in l.iter_mut().filter(|a| a["id"] == id) { a["skinId"] = skin.clone() } Ok(()) })?;
    Ok(public(s))
}

impl Accounts {
    pub fn remove(&self, s: &Store, id: &str) -> Res<Value> {
        let left = s.update(ACCOUNTS, |l| { l.retain(|a| a["id"] != id); Ok(()) })?;
        self.sessions.lock().unwrap().remove(id);
        if s.settings()["activeAccount"] == id { s.patch_settings(json!({ "activeAccount": left.first().map(|a| a["id"].clone()) }))?; }
        Ok(public(s))
    }

    /// Сессия Minecraft: из памяти или по refresh-токену.
    fn session(&self, s: &Store, acc: &Value) -> Res<Profile> {
        let id = st(acc, "id");
        if let Some(p) = self.sessions.lock().unwrap().get(id).filter(|p| p.expires > now_ms()) { return Ok(p.clone()) }
        let refresh = secret::unseal(st(acc, "refresh"));
        if refresh.is_empty() { bail!("Сессия истекла, войдите в аккаунт заново") }
        let t = auth::refresh(&client_id(s), &refresh)?;
        // новый токен сохраняем сразу: старый мог уже перестать действовать
        if !t.refresh.is_empty() {
            let sealed = secret::seal(&t.refresh)?;
            s.update(ACCOUNTS, |l| { for a in l.iter_mut().filter(|a| a["id"] == id) { a["refresh"] = sealed.clone().into() } Ok(()) })?;
        }
        let p = auth::minecraft_login(&t.access)?;
        self.sessions.lock().unwrap().insert(id.into(), p.clone());
        Ok(p)
    }

    /// Допуск к запуску: (ник, сессия). Игра по нику требует лицензии: она перепроверяется на серверах Minecraft,
    /// и только без интернета хватает прошлого входа. Любой отказ сервера запуск останавливает.
    pub fn for_launch(&self, s: &Store) -> Res<(String, Option<Auth>)> {
        let acc = active(s);
        if let Some(a) = acc.as_ref().filter(|a| a["type"] == "microsoft") {
            let p = self.session(s, a)?;
            return Ok((p.name.clone(), Some(Auth { uuid: p.uuid, token: p.token })));
        }
        let (Some(a), Some(owner)) = (acc, licensed(s)) else { bail!("{NEED_LICENSE}") };
        match self.session(s, &owner) {
            Ok(_) | Err(Error::Net(_)) => Ok((st(&a, "name").into(), None)),
            Err(e) => bail!("Не удалось подтвердить лицензию ({}): {e}", st(&owner, "name")),
        }
    }

    pub fn cancel_login(&self) { if let Some(c) = self.login.lock().unwrap().take() { c.cancel() } }

    /// Первая половина входа: открывает страницу Microsoft и отдаёт её адрес. Вторая — `finish_login` в своём потоке.
    pub fn start_login(&self, s: &Store) -> Res<(String, Login)> {
        self.cancel_login();
        let (cancel, pkce, back, client) = (Cancel::default(), Pkce::new(), Loopback::open()?, client_id(s));
        *self.login.lock().unwrap() = Some(cancel.clone());
        let url = auth::auth_url(&client, &back.redirect, &pkce);
        open_url(&url);
        Ok((url, Login { cancel, pkce, back, client }))
    }
    pub fn finish_login(&self, s: &Store, l: Login) -> Res<Value> {
        let redirect = l.back.redirect.clone();
        let code = l.back.wait(&l.pkce, &l.cancel, Duration::from_secs(300))?;
        let t = auth::exchange(&l.client, &code, &redirect, &l.pkce)?;
        let p = auth::minecraft_login(&t.access)?;
        l.cancel.check()?;
        self.save_license(s, p, &t.refresh)
    }
    fn save_license(&self, s: &Store, p: Profile, refresh: &str) -> Res<Value> {
        // сбой со скином входу не мешает
        let skin = p.skin.as_deref().and_then(|u| skins::download(u).ok()).map(|data| json!({ "data": data, "slim": p.slim }));
        if let Some(k) = &skin { s.update(SKINS, |l| { skins::upsert_license(l, &p.uuid, &p.name, k); Ok(()) })?; }
        let id = uuid();
        let acc = json!({ "id": id, "type": "microsoft", "name": p.name, "uuid": p.uuid, "skinId": skin.map(|_| skins::license_id(&p.uuid)), "refresh": secret::seal(refresh)? });
        s.update(ACCOUNTS, |l| { l.retain(|a| a["uuid"] != p.uuid.as_str()); l.push(acc); Ok(()) })?;
        self.sessions.lock().unwrap().insert(id.clone(), p);
        s.patch_settings(json!({ "activeAccount": id }))?;
        Ok(public(s))
    }
}
pub struct Login { cancel: Cancel, pkce: Pkce, back: Loopback, client: String }

/// Скин могли сменить на minecraft.net: обновляем его у активного аккаунта. true — картинка изменилась.
pub fn sync_license_skin(s: &Store) -> bool {
    let Some(a) = active(s).filter(|a| a["type"] == "microsoft" && a["skinId"] == skins::license_id(st(a, "uuid")).as_str()) else { return false };
    let Ok(fresh) = skins::by_uuid(st(&a, "uuid")) else { return false };
    if s.find(SKINS, st(&a, "skinId")).is_some_and(|o| o["data"] == fresh["data"] && o["slim"] == fresh["slim"]) { return false }
    s.update(SKINS, |l| { skins::upsert_license(l, st(&a, "uuid"), st(&a, "name"), &fresh); Ok(()) }).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(expires: u64) -> Profile { Profile { token: "T".into(), expires, uuid: "u1".into(), name: "Owner".into(), skin: None, slim: false } }

    #[test]
    fn nick_only_after_license() {
        let s = Store::at(crate::util::temp("acc"));
        let a = Accounts::default();
        assert_eq!(add_offline(&s, "Steve").unwrap_err().to_string(), NEED_LICENSE);
        assert_eq!(a.for_launch(&s).err().unwrap().to_string(), NEED_LICENSE);
        // запись с ником, вписанная в файл руками, без лицензии не запускается
        s.update(ACCOUNTS, |l| { l.push(json!({ "id": "x", "type": "offline", "name": "Hacker" })); Ok(()) }).unwrap();
        s.patch_settings(json!({ "activeAccount": "x" })).unwrap();
        assert_eq!(a.for_launch(&s).err().unwrap().to_string(), NEED_LICENSE);
        // как и поддельная «лицензия» без настоящего токена
        s.update(ACCOUNTS, |l| { l.push(json!({ "id": "m", "type": "microsoft", "name": "F", "uuid": "u", "refresh": "fake" })); Ok(()) }).unwrap();
        assert!(a.for_launch(&s).is_err());

        let l = a.save_license(&s, profile(now_ms() + 60_000), "секрет").unwrap();
        assert!(!l.to_string().contains("refresh") && !std::fs::read_to_string(s.dir().join(ACCOUNTS)).unwrap().contains("секрет"));
        let (name, au) = a.for_launch(&s).unwrap();
        assert!(name == "Owner" && au.unwrap().token == "T");
        let list = add_offline(&s, "St eve!").unwrap();
        let id = st(list["list"].as_array().unwrap().last().unwrap(), "id").to_string();
        set_active(&s, &id).unwrap();
        s.update(ACCOUNTS, |l| { l.retain(|a| a["id"] != "m"); Ok(()) }).unwrap();
        let (name, au) = a.for_launch(&s).unwrap();
        assert!(name == "Steve" && au.is_none());
        a.remove(&s, &id).unwrap();
        assert_ne!(s.settings()["activeAccount"], id.as_str());
        std::fs::remove_dir_all(s.dir()).unwrap();
    }
}
