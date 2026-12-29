//! Игровые серверы: разбор адреса, SRV-запись и ответ сервера (кто онлайн), адрес в Radmin VPN.
use crate::{bail, error::Res, re, util::{cut, st}};
use serde_json::{json, Value};
use std::{io::{Read, Write}, net::{SocketAddr, TcpStream, ToSocketAddrs, UdpSocket}, time::{Duration, Instant}};

const PORT: u16 = 25565;
const WAIT: Duration = Duration::from_secs(5);

/// «имя[:порт]». Адрес попадает в аргументы игры, поэтому только буквы, цифры, точки и дефисы.
pub fn parse(address: &str) -> Res<(String, Option<u16>)> {
    let Some(c) = re!(r"^([A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?)(?::(\d{1,5}))?$").captures(address.trim()) else { bail!("Неверный адрес сервера: нужно имя.aternos.me или 26.1.2.3:25565") };
    let port = match c.get(2) { Some(p) => Some(p.as_str().parse::<u16>().ok().filter(|p| *p > 0).ok_or("Порт должен быть от 1 до 65535")?), None => None };
    Ok((c[1].to_lowercase(), port))
}
pub fn text(host: &str, port: Option<u16>) -> String { match port { Some(p) => format!("{host}:{p}"), None => host.into() } }

/// Список серверов сборки: без повторов и лишних полей.
pub fn clean(list: &Value) -> Res<Vec<Value>> {
    let mut out: Vec<Value> = vec![];
    for s in list.as_array().into_iter().flatten().take(20) {
        let (h, p) = parse(st(s, "address"))?;
        let a = text(&h, p);
        if out.iter().any(|x| x["address"] == a.as_str()) { continue }
        let name = cut(st(s, "name").trim(), 40);
        out.push(json!({ "name": if name.is_empty() { a.clone() } else { name }, "address": a }));
    }
    Ok(out)
}

/// Aternos и другие хостинги держат настоящий порт в записи _minecraft._tcp.
fn srv(host: &str) -> Option<(String, u16)> {
    use windows_sys::Win32::NetworkManagement::Dns::{DnsFree, DnsFreeRecordList, DnsQuery_W, DNS_QUERY_STANDARD, DNS_RECORDW, DNS_TYPE_SRV};
    let name: Vec<u16> = format!("_minecraft._tcp.{host}").encode_utf16().chain([0]).collect();
    let mut rec: *mut DNS_RECORDW = std::ptr::null_mut();
    // SAFETY: имя заканчивается нулём; список записей живёт до DnsFree, строка из него копируется раньше
    unsafe {
        if DnsQuery_W(name.as_ptr(), DNS_TYPE_SRV, DNS_QUERY_STANDARD, std::ptr::null_mut(), (&mut rec as *mut *mut DNS_RECORDW).cast(), std::ptr::null_mut()) != 0 || rec.is_null() { return None }
        let (mut p, mut out) = (rec, None);
        while !p.is_null() && out.is_none() {
            if (*p).wType == DNS_TYPE_SRV && !(*p).Data.SRV.pNameTarget.is_null() {
                let s = (*p).Data.SRV;
                let len = (0..256).find(|i| *s.pNameTarget.add(*i) == 0).unwrap_or(0);
                out = Some((String::from_utf16_lossy(std::slice::from_raw_parts(s.pNameTarget, len)), s.wPort));
            }
            p = (*p).pNext;
        }
        DnsFree(rec.cast(), DnsFreeRecordList);
        out.filter(|x| !x.0.is_empty() && x.1 > 0)
    }
}

/// Настоящий адрес и порт сервера.
pub fn direct(address: &str) -> Res<(String, u16)> {
    let (host, port) = parse(address)?;
    Ok(match port { Some(p) => (host, p), None => srv(&host).unwrap_or((host, PORT)) })
}

fn varint(mut n: u32, out: &mut Vec<u8>) { while n > 127 { out.push(n as u8 | 128); n >>= 7 } out.push(n as u8) }
fn read_varint(r: &mut impl Read) -> Res<usize> {
    let mut n = 0u32;
    for i in 0..5 { let mut b = [0]; r.read_exact(&mut b)?; n |= ((b[0] & 127) as u32) << (7 * i); if b[0] < 128 { return Ok(n as usize) } }
    bail!("Это не сервер Minecraft")
}
/// Описание сервера бывает строкой или деревом; коды цвета убираются.
fn plain(v: &Value) -> String {
    fn walk(v: &Value, s: &mut String) {
        *s += v.as_str().or(v["text"].as_str()).unwrap_or("");
        for x in v["extra"].as_array().into_iter().flatten().take(100) { walk(x, s) }
    }
    let mut s = String::new();
    walk(v, &mut s);
    re!(r"§.").replace_all(&s, "").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Спрашивает сервер так же, как список серверов в самой игре.
pub fn ping(address: &str) -> Res<Value> {
    let (host, _) = parse(address)?;
    let (to, p) = direct(address)?;
    let addrs: Vec<SocketAddr> = (to.as_str(), p).to_socket_addrs().map_err(|_| "Такого адреса нет: проверьте, как он написан")?.collect();
    let t0 = Instant::now();
    let Some(mut s) = addrs.iter().take(3).find_map(|a| TcpStream::connect_timeout(a, WAIT).ok()) else { bail!("Сервер не отвечает: он выключен или закрыт") };
    let ms = t0.elapsed().as_millis() as u64;
    s.set_read_timeout(Some(WAIT))?;
    s.set_write_timeout(Some(WAIT))?;
    let mut hello = vec![0];
    varint(u32::MAX, &mut hello); // версия протокола неизвестна: −1
    varint(host.len() as u32, &mut hello);
    hello.extend(host.as_bytes());
    hello.extend(p.to_be_bytes());
    hello.push(1);
    let mut out = vec![];
    varint(hello.len() as u32, &mut out);
    out.extend(hello);
    out.extend([1, 0]);
    let answer = move || -> Res<Value> {
        s.write_all(&out)?;
        let mut r = std::io::BufReader::new(s).take(1 << 20); // больше мегабайта сервер прислать не может
        read_varint(&mut r)?;
        if read_varint(&mut r)? != 0 { bail!("Это не сервер Minecraft") }
        let n = read_varint(&mut r)?;
        if n > 1 << 20 { bail!("Это не сервер Minecraft") }
        let mut b = vec![0; n];
        r.read_exact(&mut b)?;
        Ok(serde_json::from_slice(&b)?)
    };
    let v = answer().map_err(|_| "Сервер не ответил: он выключен или ещё запускается")?;
    let version = cut(&plain(&v["version"]["name"]), 60);
    // хостинг отвечает и за выключенный сервер
    let online = !re!(r"(?i)offline|starting|loading|stopping|preparing|error").is_match(&version);
    Ok(json!({ "online": online, "version": version, "players": v["players"]["online"].as_u64().unwrap_or(0), "max": v["players"]["max"].as_u64().unwrap_or(0), "text": cut(&plain(&v["description"]), 120), "ms": ms }))
}

/// Свой адрес в виртуальной сети: Windows сама говорит, с какого адреса пошёл бы пакет. Ничего не отправляется.
fn local_for(target: &str, prefix: &str) -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect(target).ok()?;
    let ip = s.local_addr().ok()?.ip().to_string();
    ip.starts_with(prefix).then_some(ip)
}
/// Адрес игрока в Radmin VPN и порт мира, открытого для сети.
pub fn network(lan: Option<u16>) -> Value { json!({ "radmin": local_for("26.0.0.1:9", "26."), "lan": lan }) }
/// Игра пишет порт в лог, когда игрок нажал «Открыть для сети».
pub fn lan_port(line: &str) -> Option<u16> { re!(r"\]: (?:\[STDOUT\]: )?Started (?:serving )?on (\d{4,5})\s*$").captures(line)?[1].parse().ok() }

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn addresses() {
        assert!(parse(" Мой.aternos.me").is_err());
        assert_eq!(parse(" Name.Aternos.me ").unwrap(), ("name.aternos.me".into(), None));
        assert_eq!(parse("26.1.2.3:51234").unwrap(), ("26.1.2.3".into(), Some(51234)));
        for bad in ["", "--demo", "-x", "a b", "a:0", "a:99999", "http://a.b", "a/b", "a;b", "a\"b"] { assert!(parse(bad).is_err(), "{bad}") }
        let l = clean(&json!([{ "name": "", "address": "a.b" }, { "name": "Второй", "address": "A.B" }, { "name": "С", "address": "a.b:1", "x": 1 }])).unwrap();
        assert_eq!(json!(l), json!([{ "name": "a.b", "address": "a.b" }, { "name": "С", "address": "a.b:1" }]));
    }
    #[test]
    fn lan_port_from_log() {
        assert_eq!(lan_port("[12:00:00] [Server thread/INFO]: Started serving on 51234"), Some(51234));
        assert_eq!(lan_port("[12:00:00] [Render thread/INFO]: [CHAT] <x> Started serving on 51234"), None);
    }
    #[test]
    fn status_of_live_and_broken_server() {
        let serve = |body: Vec<u8>| {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let a = l.local_addr().unwrap().to_string();
            std::thread::spawn(move || { let (mut s, _) = l.accept().unwrap(); let _ = s.read(&mut [0; 200]); let _ = s.write_all(&body); });
            a
        };
        let j = r#"{"version":{"name":"Paper 1.21.1"},"players":{"online":2,"max":20},"description":{"text":"§aПривет","extra":[{"text":" мир"}]}}"#;
        let (mut inner, mut all) = (vec![0], vec![]);
        varint(j.len() as u32, &mut inner);
        inner.extend(j.as_bytes());
        varint(inner.len() as u32, &mut all);
        all.extend(inner);
        let r = ping(&serve(all)).unwrap();
        assert_eq!((&r["online"], &r["version"], &r["players"], &r["max"], &r["text"]), (&json!(true), &json!("Paper 1.21.1"), &json!(2), &json!(20), &json!("Привет мир")));
        assert!(ping(&serve(b"HTTP/1.1 400 Bad Request\r\n\r\n".to_vec())).is_err());
        assert!(ping(&serve(vec![255, 255, 255, 255, 15, 0, 255, 255, 255, 255, 7])).is_err()); // обещает гигабайты
        assert_eq!(plain(&json!("§4● Offline")), "● Offline");
    }
}
