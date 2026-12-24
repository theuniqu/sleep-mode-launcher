//! Вход через Microsoft: страница в браузере с возвратом на локальный адрес (authorization code + PKCE) → Xbox Live → XSTS → Minecraft.
use crate::{bail, error::{Error, Res}, net::{self, Cancel}, re, util::{arr, cut, now_ms, random, st}};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{io::{Read, Write}, net::{TcpListener, TcpStream}, sync::mpsc, time::{Duration, Instant}};

/// Публичный идентификатор приложения Azure, не секрет: виден в адресе страницы входа.
pub const CLIENT_ID: &str = "4048918a-6a66-4917-82e5-f511219d5b3f";
const TENANT: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPE: &str = "XboxLive.signin offline_access";

/// Понятные сообщения для частых ошибок Azure (код AADSTS).
fn friendly(msg: &str) -> String {
    let code = re!(r"AADSTS(\d+)").captures(msg).map(|c| c[1].to_string()).unwrap_or_default();
    match code.as_str() {
        "700016" => "Microsoft не нашёл приложение с таким Client ID. Проверьте, что скопировали «Application (client) ID» (а не Object ID) именно из вашего приложения.".into(),
        "70002" => "Приложение не настроено как публичный клиент: в Azure откройте Authentication и включите «Allow public client flows».".into(),
        "70011" => "Не хватает прав у приложения: убедитесь, что для приложения разрешён доступ «XboxLive.signin».".into(),
        "90002" => "Microsoft не распознал арендатора приложения. Выберите тип учётных записей «Personal Microsoft accounts».".into(),
        "700025" => "Приложение создано как конфиденциальное. Включите «Allow public client flows» в разделе Authentication.".into(),
        "50059" => "Не удалось определить арендатора. Для приложения нужен тип учётных записей «Personal Microsoft accounts».".into(),
        _ => cut(msg.lines().next().unwrap_or(""), 220),
    }
}
fn problem(j: &Value, default: &str) -> Error {
    Error::Msg(friendly(j["error_description"].as_str().or(j["error"].as_str()).unwrap_or(default)))
}

pub struct Pkce { verifier: String, challenge: String, state: String }
impl Pkce {
    pub fn new() -> Self {
        let verifier = B64.encode(random::<48>());
        Pkce { challenge: B64.encode(Sha256::digest(&verifier)), verifier, state: B64.encode(random::<16>()) }
    }
}
pub fn auth_url(client: &str, redirect: &str, p: &Pkce) -> String {
    url::Url::parse_with_params(&format!("{TENANT}/authorize"), [("client_id", client), ("response_type", "code"), ("redirect_uri", redirect), ("scope", SCOPE),
        ("code_challenge", &p.challenge), ("code_challenge_method", "S256"), ("state", &p.state), ("prompt", "select_account")]).expect("постоянный адрес").into()
}

pub struct Token { pub access: String, pub refresh: String }
fn token(params: &[(&str, &str)], default: &str) -> Res<Token> {
    let (_, j) = net::post_form(&format!("{TENANT}/token"), params)?;
    match j["access_token"].as_str() { Some(a) => Ok(Token { access: a.into(), refresh: st(&j, "refresh_token").into() }), None => Err(problem(&j, default)) }
}
pub fn exchange(client: &str, code: &str, redirect: &str, p: &Pkce) -> Res<Token> {
    token(&[("grant_type", "authorization_code"), ("client_id", client), ("code", code), ("redirect_uri", redirect), ("code_verifier", &p.verifier), ("scope", SCOPE)], "Microsoft не выдал токен")
}
pub fn refresh(client: &str, refresh: &str) -> Res<Token> {
    match token(&[("grant_type", "refresh_token"), ("client_id", client), ("refresh_token", refresh), ("scope", SCOPE)], "") { Err(Error::Msg(_)) => bail!("Сессия истекла, войдите заново"), r => r }
}
/// Знает ли Microsoft такое приложение.
pub fn check_client(id: &str) -> Res<()> {
    if !re!(r"^[0-9a-fA-F-]{36}$").is_match(id) { bail!("Client ID выглядит как GUID: 8-4-4-4-12 символов (например, 1a2b3c4d-…)") }
    let (_, j) = net::post_form(&format!("{TENANT}/devicecode"), &[("client_id", id), ("scope", SCOPE)])?;
    // 70002: приложение есть, но вход по коду устройства в нём выключен. Наш вход идёт через браузер, ему это не мешает
    if j["device_code"].is_string() || st(&j, "error_description").contains("AADSTS70002:") { Ok(()) } else { Err(problem(&j, "Не удалось начать вход: проверьте Client ID")) }
}

/// Локальный адрес для возврата из браузера: только этот компьютер, свободный порт.
pub struct Loopback { listeners: Vec<TcpListener>, pub redirect: String }
impl Loopback {
    pub fn open() -> Res<Self> {
        let v4 = TcpListener::bind("127.0.0.1:0")?;
        let port = v4.local_addr()?.port();
        let mut listeners = vec![v4];
        // браузер может открыть localhost и как ::1; без IPv6 хватит первого
        if let Ok(v6) = TcpListener::bind(format!("[::1]:{port}")) { listeners.push(v6) }
        for l in &listeners { l.set_nonblocking(true)? }
        Ok(Loopback { listeners, redirect: format!("http://localhost:{port}") })
    }
    /// Ждёт код входа. Чужие и пустые соединения браузера ответу не мешают: у каждого свой поток.
    pub fn wait(self, p: &Pkce, cancel: &Cancel, timeout: Duration) -> Res<String> {
        let (tx, rx) = mpsc::channel();
        let end = Instant::now() + timeout;
        loop {
            cancel.check()?;
            if Instant::now() > end { bail!("Время входа истекло") }
            for l in &self.listeners {
                while let Ok((s, _)) = l.accept() { let (tx, state) = (tx.clone(), p.state.clone()); std::thread::spawn(move || if let Some(r) = answer(s, &state) { let _ = tx.send(r); }); }
            }
            if let Ok(r) = rx.recv_timeout(Duration::from_millis(60)) { return r }
        }
    }
}

fn answer(mut s: TcpStream, state: &str) -> Option<Res<String>> {
    s.set_nonblocking(false).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    let mut buf = vec![];
    let mut part = [0u8; 2048];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < 16384 { let n = s.read(&mut part).ok()?; if n == 0 { return None } buf.extend_from_slice(&part[..n]) }
    let head = String::from_utf8_lossy(&buf);
    let path = head.strip_prefix("GET ")?.split_whitespace().next()?;
    let u = url::Url::parse("http://localhost").ok()?.join(path).ok()?;
    let q = |k: &str| u.query_pairs().find(|x| x.0 == k).map(|x| x.1.into_owned());
    let mut page = |code: &str, title: &str, text: &str| {
        let html = format!(r#"<!doctype html><html lang="ru"><meta charset="utf-8"><title>Sleep Mode Launcher</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#161316;color:#fff;font:16px system-ui,sans-serif"><div style="text-align:center;max-width:420px;padding:24px"><h1 style="font-size:24px;margin:0 0 10px">{title}</h1><p style="color:#b9b0b9;margin:0">{text}</p></div></body></html>"#);
        let _ = write!(s, "HTTP/1.1 {code}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len());
        let _ = s.flush();
    };
    if u.path() != "/" { page("404 Not Found", "Нет такой страницы", ""); return None }
    // без нашего state ответ чужой: ни код, ни ошибка из него не принимаются
    if q("state").as_deref() != Some(state) { page("400 Bad Request", "Неверный ответ", "Запустите вход в лаунчере заново."); return None }
    match (q("code"), q("error")) {
        (Some(code), None) if !code.is_empty() => { page("200 OK", "Вход выполнен", "Можно закрыть вкладку и вернуться в Sleep Mode Launcher."); Some(Ok(code)) }
        (_, e) => { page("400 Bad Request", "Вход не выполнен", "Можно закрыть вкладку и вернуться в лаунчер."); Some(Err(Error::Msg(friendly(&q("error_description").or(e).unwrap_or("Microsoft не вернул код входа".into()))))) }
    }
}

/// Сессия Minecraft и профиль лицензии.
#[derive(Clone)]
pub struct Profile { pub token: String, pub expires: u64, pub uuid: String, pub name: String, pub skin: Option<String>, pub slim: bool }

pub fn minecraft_login(ms_access: &str) -> Res<Profile> {
    let (_, xbl) = net::post_reply("https://user.auth.xboxlive.com/user/authenticate", &json!({ "Properties": { "AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={ms_access}") }, "RelyingParty": "http://auth.xboxlive.com", "TokenType": "JWT" }))?;
    let Some(user) = xbl["Token"].as_str() else { bail!("Xbox Live отклонил вход") };
    let (_, xsts) = net::post_reply("https://xsts.auth.xboxlive.com/xsts/authorize", &json!({ "Properties": { "SandboxId": "RETAIL", "UserTokens": [user] }, "RelyingParty": "rp://api.minecraftservices.com/", "TokenType": "JWT" }))?;
    let Some(x) = xsts["Token"].as_str() else {
        match xsts["XErr"].as_u64() {
            Some(2148916233) => bail!("У этой учётной записи Microsoft нет профиля Xbox"),
            Some(2148916238) => bail!("Детская учётная запись: нужно добавить её в семью"),
            e => bail!("XSTS: ошибка {}", e.unwrap_or(0)),
        }
    };
    let uhs = st(&xbl["DisplayClaims"]["xui"][0], "uhs");
    let (code, mc) = net::post_reply("https://api.minecraftservices.com/authentication/login_with_xbox", &json!({ "identityToken": format!("XBL3.0 x={uhs};{x}") }))?;
    let Some(token) = mc["access_token"].as_str() else { bail!("{}", if code == 403 { "Mojang не одобрила это приложение Azure для Minecraft API (нужна заявка Mojang)" } else { "Minecraft: вход отклонён" }) };
    let (code, p) = net::get_auth("https://api.minecraftservices.com/minecraft/profile", token)?;
    if code == 404 { bail!("На этой учётной записи нет Minecraft Java Edition") }
    let (id, name) = (st(&p, "id"), st(&p, "name"));
    if id.is_empty() || name.is_empty() { bail!("Minecraft не вернул профиль (код {code})") }
    let skin = arr(&p, "skins").iter().find(|s| s["state"] == "ACTIVE");
    Ok(Profile { token: token.into(), expires: now_ms() + mc["expires_in"].as_u64().unwrap_or(0).saturating_sub(60) * 1000, uuid: id.into(), name: name.into(),
        skin: skin.map(|s| st(s, "url").into()), slim: skin.is_some_and(|s| s["variant"] == "SLIM") })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(port: &str, path: &str) -> String {
        let mut s = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
        let mut o = String::new();
        s.read_to_string(&mut o).unwrap();
        o
    }
    #[test]
    fn loopback_accepts_only_our_state() {
        let p = Pkce::new();
        let l = Loopback::open().unwrap();
        let port = l.redirect.rsplit(':').next().unwrap().to_string();
        let good = format!("/?code=OK&state={}", p.state);
        let t = std::thread::spawn(move || {
            let _idle = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap(); // браузер любит открывать пустые соединения
            assert!(get(&port, "/favicon.ico").starts_with("HTTP/1.1 404"));
            assert!(get(&port, "/?code=EVIL&state=x").starts_with("HTTP/1.1 400"));
            assert!(get(&port, "/?error=denied").starts_with("HTTP/1.1 400"));
            assert!(get(&port, &good).starts_with("HTTP/1.1 200"));
        });
        assert_eq!(l.wait(&p, &Cancel::default(), Duration::from_secs(10)).unwrap(), "OK");
        t.join().unwrap();
    }
    #[test]
    fn cancel_and_timeout() {
        let c = Cancel::default();
        assert!(Loopback::open().unwrap().wait(&Pkce::new(), &c, Duration::from_millis(50)).unwrap_err().to_string().contains("истекло"));
        c.cancel();
        assert!(matches!(Loopback::open().unwrap().wait(&Pkce::new(), &c, Duration::from_secs(9)), Err(Error::Abort)));
    }
    #[test]
    fn page_address() {
        let p = Pkce::new();
        let u = auth_url(CLIENT_ID, "http://localhost:5", &p);
        assert!(u.contains("code_challenge_method=S256") && u.contains("redirect_uri=http%3A%2F%2Flocalhost%3A5") && !u.contains(&p.verifier));
        assert!(friendly("AADSTS700016: x").contains("Client ID"));
        assert!(check_client("нет").is_err());
    }
}
