//! Сеть: JSON, скачивание с проверкой хэша, повторы, отмена.
use crate::{bail, error::{Error, Res}, util::{hex, short_id}};
use serde_json::Value;
use sha1::Digest;
use std::{fs, io::{Read, Write}, path::Path, sync::{atomic::{AtomicBool, Ordering}, Arc, LazyLock}, thread::sleep, time::Duration};

pub const UA: &str = "SleepModeLauncher/3.0";

static AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::AgentBuilder::new().user_agent(UA).https_only(true)
        .timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(30))
        .max_idle_connections(64).max_idle_connections_per_host(16).build()
});

/// Флаг отмены, общий для всех потоков одной операции.
#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);
impl Cancel {
    pub fn cancel(&self) { self.0.store(true, Ordering::Relaxed) }
    pub fn is(&self) -> bool { self.0.load(Ordering::Relaxed) }
    pub fn check(&self) -> Res<()> { if self.is() { Err(Error::Abort) } else { Ok(()) } }
}

fn host(url: &str) -> String { url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_else(|| "сервер".into()) }

pub fn map_err(e: ureq::Error, url: &str) -> Error {
    match e {
        ureq::Error::Status(code, _) => Error::Http(code, host(url)),
        ureq::Error::Transport(t) => Error::Net(format!("{} ({})", host(url), t.kind())),
    }
}
/// 4xx повторять бессмысленно, кроме «слишком часто».
fn retryable(e: &Error) -> bool { match e { Error::Abort => false, Error::Http(c, _) => *c >= 500 || *c == 429, _ => true } }

fn retry<T>(tries: u64, cancel: &Cancel, mut f: impl FnMut() -> Res<T>) -> Res<T> {
    let mut n = 0;
    loop {
        cancel.check()?;
        match f() {
            Ok(v) => return Ok(v),
            Err(e) => {
                cancel.check()?;
                n += 1;
                if n >= tries || !retryable(&e) { return Err(e) }
                sleep(Duration::from_millis(400 * n));
            }
        }
    }
}

fn body(r: ureq::Response, max: u64, url: &str) -> Res<Vec<u8>> {
    let mut b = Vec::new();
    r.into_reader().take(max + 1).read_to_end(&mut b).map_err(|e| Error::Net(format!("{} ({e})", host(url))))?;
    if b.len() as u64 > max { bail!("Слишком большой ответ: {}", host(url)) }
    Ok(b)
}

pub fn get_bytes(url: &str, max: u64, cancel: &Cancel) -> Res<Vec<u8>> {
    retry(3, cancel, || body(AGENT.get(url).call().map_err(|e| map_err(e, url))?, max, url))
}
pub fn get_text(url: &str, cancel: &Cancel) -> Res<String> { Ok(String::from_utf8_lossy(&get_bytes(url, 64 << 20, cancel)?).trim().to_string()) }
pub fn get_json(url: &str, cancel: &Cancel) -> Res<Value> { Ok(serde_json::from_slice(&get_bytes(url, 64 << 20, cancel)?)?) }

/// GET с токеном: ответ с кодом, без повторов.
pub fn get_auth(url: &str, token: &str) -> Res<(u16, Value)> { reply(AGENT.get(url).set("Authorization", &format!("Bearer {token}")).call(), url) }

/// GET, где важен код ответа (404 и 204 — не сбой), без повторов.
pub fn get_reply(url: &str) -> Res<(u16, Value)> { reply(AGENT.get(url).call(), url) }

fn reply(r: Result<ureq::Response, ureq::Error>, url: &str) -> Res<(u16, Value)> {
    let r = match r { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(e) => return Err(map_err(e, url)) };
    let code = r.status();
    Ok((code, serde_json::from_slice(&body(r, 64 << 20, url)?).unwrap_or(Value::Null)))
}
/// POST, где важен и ответ с ошибкой (вход Microsoft).
pub fn post_reply(url: &str, data: &Value) -> Res<(u16, Value)> {
    reply(AGENT.post(url).set("Content-Type", "application/json").set("Accept", "application/json").send_string(&data.to_string()), url)
}
pub fn post_form(url: &str, params: &[(&str, &str)]) -> Res<(u16, Value)> { reply(AGENT.post(url).send_form(params), url) }
pub fn post_json(url: &str, data: &Value, cancel: &Cancel) -> Res<Value> {
    retry(3, cancel, || match post_reply(url, data)? { (c, v) if c < 300 => Ok(v), (c, _) => Err(Error::Http(c, host(url))) })
}
/// Адрес переадресации без перехода по нему.
pub fn location(url: &str) -> Res<(u16, Option<String>)> {
    static NO_REDIRECT: LazyLock<ureq::Agent> = LazyLock::new(|| ureq::AgentBuilder::new().user_agent(UA).https_only(true).redirects(0).timeout(Duration::from_secs(30)).build());
    match NO_REDIRECT.get(url).call() {
        Ok(r) | Err(ureq::Error::Status(_, r)) => Ok((r.status(), r.header("location").map(str::to_string))),
        Err(e) => Err(map_err(e, url)),
    }
}
/// Код ответа: для диагностики связи.
pub fn ping(url: &str) -> Res<u16> {
    match AGENT.get(url).timeout(Duration::from_secs(6)).call() {
        Ok(r) | Err(ureq::Error::Status(_, r)) => Ok(r.status()),
        Err(e) => Err(map_err(e, url)),
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub enum Sum { #[default] None, Sha1(String), Sha256(String) }
impl Sum {
    pub fn sha1(s: &str) -> Sum { if s.is_empty() { Sum::None } else { Sum::Sha1(s.to_lowercase()) } }
    fn hasher(&self) -> Option<Hasher> { match self { Sum::None => None, Sum::Sha1(_) => Some(Hasher::S1(Default::default())), Sum::Sha256(_) => Some(Hasher::S2(Default::default())) } }
    fn want(&self) -> &str { match self { Sum::None => "", Sum::Sha1(s) | Sum::Sha256(s) => s } }
    /// Совпадает ли файл с эталоном; без эталона — да.
    pub fn matches(&self, file: &Path) -> bool { match self.hasher() { None => true, Some(h) => hash_with(h, file).is_ok_and(|x| x == self.want()) } }
}
enum Hasher { S1(sha1::Sha1), S2(sha2::Sha256) }
impl Hasher {
    fn update(&mut self, b: &[u8]) { match self { Hasher::S1(h) => h.update(b), Hasher::S2(h) => h.update(b) } }
    fn done(self) -> String { match self { Hasher::S1(h) => hex(&h.finalize()), Hasher::S2(h) => hex(&h.finalize()) } }
}
fn hash_with(mut h: Hasher, file: &Path) -> Res<String> {
    let mut f = fs::File::open(file)?;
    let mut buf = vec![0u8; 256 << 10];
    loop { let n = f.read(&mut buf)?; if n == 0 { return Ok(h.done()) } h.update(&buf[..n]) }
}
pub fn sha1_file(file: &Path) -> Res<String> { hash_with(Hasher::S1(Default::default()), file) }

/// Качает во временный файл, считает хэш по ходу и только потом ставит на место.
/// `on_bytes` получает приращение; при повторе приходит отрицательное.
pub fn download(url: &str, dest: &Path, sum: &Sum, cancel: &Cancel, verify_disk: bool, on_bytes: &(dyn Fn(i64) + Sync)) -> Res<()> {
    if let Some(d) = dest.parent() { fs::create_dir_all(d)? }
    let name = dest.file_name().unwrap_or_default().to_string_lossy().into_owned();
    retry(4, cancel, || {
        let part = dest.with_file_name(format!("{name}.{}.part", short_id()));
        let mut got = 0i64;
        let r = attempt(url, dest, &part, &name, sum, cancel, verify_disk, &mut got, on_bytes);
        if r.is_err() { let _ = fs::remove_file(&part); if got != 0 { on_bytes(-got) } }
        r
    })
}
#[allow(clippy::too_many_arguments)]
fn attempt(url: &str, dest: &Path, part: &Path, name: &str, sum: &Sum, cancel: &Cancel, verify_disk: bool, got: &mut i64, on_bytes: &(dyn Fn(i64) + Sync)) -> Res<()> {
    let mut r = AGENT.get(url).call().map_err(|e| map_err(e, url))?.into_reader();
    let mut h = sum.hasher();
    let mut f = fs::File::create(part)?;
    let mut buf = vec![0u8; 128 << 10];
    loop {
        cancel.check()?;
        let n = r.read(&mut buf).map_err(|e| Error::Net(format!("{} ({e})", host(url))))?;
        if n == 0 { break }
        if let Some(h) = &mut h { h.update(&buf[..n]) }
        f.write_all(&buf[..n])?;
        *got += n as i64;
        on_bytes(n as i64);
    }
    f.sync_all()?;
    drop(f);
    if h.is_some_and(|h| h.done() != sum.want()) { bail!("Контрольная сумма не совпала: {name}") }
    if verify_disk && !sum.matches(part) { bail!("Файл записан на диск с ошибкой (проверьте антивирус и состояние диска): {name}") }
    Ok(fs::rename(part, dest)?)
}

/// SHA-1 пустого файла: у Mojang бывают и такие ресурсы.
const EMPTY_SHA1: &str = "da39a3ee5e6b4b0d3255bfef95601890afd80709";

/// Файл годится: есть, совпадает размер и (при `verify`) хэш.
pub fn file_valid(file: &Path, sum: &Sum, size: u64, verify: bool) -> bool {
    let Ok(m) = fs::metadata(file) else { return false };
    if !m.is_file() || (size > 0 && m.len() != size) || (m.len() == 0 && sum.want() != EMPTY_SHA1) { return false }
    !verify || sum.matches(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_size_and_hash() {
        let d = crate::util::temp("net");
        let f = d.join("a");
        fs::write(&f, "abc").unwrap();
        let good = Sum::sha1("A9993E364706816ABA3E25717850C26C9CD0D89D");
        assert!(file_valid(&f, &good, 3, true));
        assert!(!file_valid(&f, &good, 4, false));
        assert!(!file_valid(&f, &Sum::sha1(EMPTY_SHA1), 3, true));
        assert!(!file_valid(&d.join("нет"), &Sum::None, 0, false));
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn cancelled_request_does_not_start() {
        let c = Cancel::default();
        c.cancel();
        assert!(matches!(get_json("https://example.invalid/", &c), Err(Error::Abort)));
    }
    #[test]
    fn only_no_connection_is_net() {
        assert!(matches!(get_auth("https://example.invalid/", "x"), Err(Error::Net(_))));
        assert!(!retryable(&Error::Http(404, String::new())));
        assert!(retryable(&Error::Http(429, String::new())));
    }
}
