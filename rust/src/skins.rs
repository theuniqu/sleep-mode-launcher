//! Скины: проверка PNG и официальный скин игрока (Mojang → textures.minecraft.net).
use crate::{bail, error::Res, net::{self, Cancel}, re, util::{arr, st}};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};

const PNG: &str = "data:image/png;base64,";

/// Байты картинки, если это PNG 64×64 или 64×32 до 300 КБ.
pub fn parse(data: &str) -> Res<Vec<u8>> {
    let Some(b) = data.strip_prefix(PNG).filter(|x| x.len() <= 400_000).and_then(|x| B64.decode(x).ok()) else { bail!("Нужен PNG-файл скина (до 300 КБ)") };
    if b.len() < 24 || !b.starts_with(b"\x89PNG") { bail!("Это не PNG") }
    let int = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    if !matches!((int(16), int(20)), (64, 64 | 32)) { bail!("Скин должен быть 64×64 или 64×32 пикселя") }
    Ok(b)
}

/// None — такого нет (404 или пустой ответ).
fn lookup(url: &str) -> Res<Option<Value>> {
    match net::get_reply(url)? { (404 | 204, _) => Ok(None), (200, v) => Ok(Some(v)), (c, _) => bail!("Mojang вернул {c}") }
}

pub fn by_nick(nick: &str) -> Res<Value> {
    let name = nick.trim();
    if !re!(r"^[A-Za-z0-9_]{3,16}$").is_match(name) { bail!("Ник: 3–16 символов, латиница, цифры, _") }
    let Some(p) = lookup(&format!("https://api.minecraftservices.com/minecraft/profile/lookup/name/{name}"))? else { bail!("Игрок «{name}» не найден") };
    let mut s = by_uuid(st(&p, "id"))?;
    s["name"] = name.into();
    Ok(s)
}
/// Текущий скин лицензионного профиля: {slim, data}.
pub fn by_uuid(id: &str) -> Res<Value> {
    if !re!(r"^[0-9a-fA-F]{32}$").is_match(id) { bail!("Неверный UUID профиля") }
    let Some(p) = lookup(&format!("https://sessionserver.mojang.com/session/minecraft/profile/{id}"))? else { bail!("Профиль игрока недоступен") };
    let Some(prop) = arr(&p, "properties").iter().find(|x| x["name"] == "textures") else { bail!("У игрока нет скина") };
    let tex: Value = B64.decode(st(prop, "value")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let skin = &tex["textures"]["SKIN"];
    if !skin.is_object() { bail!("У игрока стандартный скин") }
    Ok(json!({ "slim": skin["metadata"]["model"] == "slim", "data": download(st(skin, "url"))? }))
}
/// Картинка только с сервера текстур Mojang и только по https.
pub fn download(url: &str) -> Res<String> {
    let Some(path) = re!(r"^https?://textures\.minecraft\.net/(.+)$").captures(url) else { bail!("Неизвестный адрес скина") };
    let b = net::get_bytes(&format!("https://textures.minecraft.net/{}", &path[1]), 300_000, &Cancel::default())?;
    let data = format!("{PNG}{}", B64.encode(b));
    parse(&data)?;
    Ok(data)
}

/// Скин с лицензии хранится одной записью на аккаунт и обновляется на месте.
pub fn license_id(uuid: &str) -> String { format!("ms:{uuid}") }
pub fn upsert_license(list: &mut Vec<Value>, uuid: &str, name: &str, s: &Value) {
    let skin = json!({ "id": license_id(uuid), "name": name, "data": s["data"], "slim": s["slim"] });
    match list.iter_mut().find(|x| x["id"] == skin["id"]) { Some(x) => *x = skin, None => list.push(skin) }
}

#[cfg(test)]
pub fn sample(w: u32, h: u32) -> String {
    let mut out = std::io::Cursor::new(vec![]);
    image::RgbaImage::new(w, h).write_to(&mut out, image::ImageFormat::Png).unwrap();
    format!("{PNG}{}", B64.encode(out.get_ref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_rules() {
        assert!(parse(&sample(64, 64)).is_ok() && parse(&sample(64, 32)).is_ok());
        for bad in [sample(32, 32), "data:image/jpeg;base64,AAAA".into(), format!("{PNG}AAAA"), String::new()] { assert!(parse(&bad).is_err()) }
        assert!(download("https://evil.example/skin").is_err());
        assert!(by_nick("a b").is_err());
    }
    #[test]
    fn license_skin_is_one_record() {
        let mut l = vec![json!({ "id": "x" })];
        upsert_license(&mut l, "u", "A", &json!({ "data": "1", "slim": false }));
        upsert_license(&mut l, "u", "B", &json!({ "data": "2", "slim": true }));
        assert_eq!((l.len(), st(&l[1], "name"), &l[1]["slim"]), (2, "B", &json!(true)));
    }
}
