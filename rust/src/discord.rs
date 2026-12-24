//! Статус в Discord без сторонних библиотек: клиент Discord слушает именованный канал discord-ipc-N.
use crate::{re, store::{Store, INSTANCES}, util::{now_ms, st}};
use serde_json::{json, Value};
use std::{fs, io::{Read, Write}, os::windows::io::AsRawHandle, sync::{mpsc::{self, RecvTimeoutError, Sender}, Mutex}, time::{Duration, Instant}};

/// Application ID «Sleep Mode Launcher»: публичный идентификатор, не секрет.
const APP_ID: &str = "1573020277565292635";
const PIPE: &str = r"\\.\pipe\discord-ipc-";
pub fn valid_app_id(s: &str) -> bool { (17..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) }

fn pack(op: u32, v: &Value) -> Vec<u8> {
    let d = v.to_string();
    [&op.to_le_bytes()[..], &(d.len() as u32).to_le_bytes(), d.as_bytes()].concat()
}

struct Pipe(fs::File);
impl Pipe {
    fn available(&self) -> Option<u32> {
        let mut n = 0u32;
        let null = std::ptr::null_mut();
        // SAFETY: дескриптор открыт, пока жив self; кроме счётчика, ничего не записывается
        let ok = unsafe { windows_sys::Win32::System::Pipes::PeekNamedPipe(self.0.as_raw_handle() as _, null, 0, null as _, &mut n, null as _) };
        (ok != 0).then_some(n)
    }
    /// Кадр ответа. Чтение не начинается, пока данных нет: иначе поток завис бы вместе с Discord.
    fn read(&mut self) -> Option<(u32, Value)> {
        let end = Instant::now() + Duration::from_secs(5);
        while self.available()? < 8 { if Instant::now() > end { return None } std::thread::sleep(Duration::from_millis(20)) }
        let mut h = [0u8; 8];
        self.0.read_exact(&mut h).ok()?;
        let (op, len) = (u32::from_le_bytes(h[..4].try_into().ok()?), u32::from_le_bytes(h[4..].try_into().ok()?));
        if len > 1 << 20 { return None }
        let mut b = vec![0; len as usize];
        self.0.read_exact(&mut b).ok()?;
        Some((op, serde_json::from_slice(&b).unwrap_or(Value::Null)))
    }
    fn open(prefix: &str, client: &str) -> Option<Pipe> {
        let mut p = (0..10).find_map(|i| fs::OpenOptions::new().read(true).write(true).open(format!("{prefix}{i}")).ok()).map(Pipe)?;
        p.0.write_all(&pack(0, &json!({ "v": 1, "client_id": client }))).ok()?;
        (p.read()?.1["evt"] == "READY").then_some(p)
    }
    /// Отвечает на проверки связи; None — канал закрыт.
    fn drain(&mut self) -> Option<()> {
        while self.available()? >= 8 { match self.read()? { (3, v) => self.0.write_all(&pack(4, &v)).ok()?, (2, _) => return None, _ => {} } }
        Some(())
    }
    fn show(&mut self, activity: &Value) -> Option<()> {
        self.drain()?;
        self.0.write_all(&pack(1, &json!({ "cmd": "SET_ACTIVITY", "args": { "pid": std::process::id(), "activity": activity }, "nonce": now_ms().to_string() }))).ok()
    }
}

/// (Application ID, что показать); None — выключить.
type Wanted = Option<(String, Value)>;

/// Свой поток: Discord может быть закрыт, занят или перезапущен, лаунчер этого не замечает.
fn worker(prefix: String) -> Sender<Wanted> {
    let (tx, rx) = mpsc::channel::<Wanted>();
    std::thread::spawn(move || {
        let (mut want, mut pipe): (Wanted, Option<Pipe>) = (None, None);
        loop {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(mut w) => {
                    while let Ok(next) = rx.try_recv() { w = next } // важно только последнее состояние
                    if w.as_ref().map(|x| &x.0) != want.as_ref().map(|x| &x.0) { pipe = None }
                    want = w;
                }
                Err(RecvTimeoutError::Timeout) => { if pipe.as_mut().is_some_and(|p| p.drain().is_some()) { continue } pipe = None }
                Err(RecvTimeoutError::Disconnected) => return,
            }
            let Some((id, act)) = &want else { continue };
            if pipe.as_mut().is_some_and(|p| p.show(act).is_some()) { continue }
            pipe = Pipe::open(&prefix, id).and_then(|mut p| p.show(act).map(|_| p));
        }
    });
    tx
}

#[derive(Clone, PartialEq, Debug)]
enum Where { Menu, World(String), Server(String) }

/// По строке лога игры: где теперь игрок. None — строка ничего не меняет.
fn track(line: &str) -> Option<Where> {
    if let Some(m) = re!(r#"Preparing level "(.+?)""#).captures(line) { return Some(Where::World(m[1].into())) }
    if let Some(m) = re!(r"Connecting to ([^\s,]+),\s*(\d+)").captures(line) { return Some(Where::Server(m[1].into())) }
    ["Stopping server", "Disconnecting from", "Saving worlds"].iter().any(|x| line.contains(x)).then_some(Where::Menu)
}
fn label(i: &Value) -> String {
    if !i.is_object() { return "Minecraft".into() }
    let loader = match st(i, "loader") { "" | "vanilla" => String::new(), l => format!("{}{} ", l[..1].to_uppercase(), &l[1..]) };
    format!("{} · {loader}{}", st(i, "name"), st(i, "mc"))
}

struct State { phase: &'static str, app: u64, game: u64, label: String, at: Where }
impl State {
    fn activity(&self) -> Value {
        let (details, state, start) = match (self.phase, &self.at) {
            ("preparing", _) => ("Подготовка игры".into(), self.label.clone(), self.game),
            ("running", w) => (format!("Играет: {}", self.label), match w { Where::Menu => "В главном меню игры".into(), Where::World(n) => format!("В мире «{n}»"), Where::Server(n) => format!("На сервере {n}") }, self.game),
            _ => ("В лаунчере".into(), "В главном меню".into(), self.app),
        };
        json!({ "details": details, "state": state, "timestamps": { "start": start } })
    }
}

pub struct Presence { tx: Mutex<Option<Sender<Wanted>>>, state: Mutex<State> }
impl Default for Presence { fn default() -> Self { Presence { tx: Mutex::default(), state: Mutex::new(State { phase: "idle", app: now_ms(), game: 0, label: "Minecraft".into(), at: Where::Menu }) } } }
impl Presence {
    /// Включает или выключает статус по настройкам и отправляет текущее состояние.
    pub fn apply(&self, s: &Store) {
        let set = s.settings();
        let id = match st(&set, "discordAppId") { "" => APP_ID, x => x };
        let mut tx = self.tx.lock().unwrap();
        if set["discordRpc"] != true || !valid_app_id(id) { if let Some(t) = &*tx { let _ = t.send(None); } return }
        let act = self.state.lock().unwrap().activity();
        let _ = tx.get_or_insert_with(|| worker(PIPE.into())).send(Some((id.into(), act)));
    }
    pub fn status(&self, s: &Store, status: &Value) {
        {
            let mut c = self.state.lock().unwrap();
            c.at = Where::Menu;
            match st(status, "state") {
                "exited" => c.phase = "idle",
                p => { c.phase = if p == "running" { "running" } else { "preparing" }; c.game = now_ms(); c.label = label(&s.find(INSTANCES, st(status, "instanceId")).unwrap_or(Value::Null)) }
            }
        }
        self.apply(s);
    }
    pub fn line(&self, s: &Store, l: &str) {
        let Some(w) = track(l) else { return };
        { let mut c = self.state.lock().unwrap(); if c.at == w { return } c.at = w; }
        self.apply(s);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::{short_id, wide};
    use std::os::windows::io::FromRawHandle;

    #[test]
    fn where_and_labels() {
        assert_eq!(track(r#"Preparing level "Мир 1""#), Some(Where::World("Мир 1".into())));
        assert_eq!(track("Connecting to mc.example.org, 25565"), Some(Where::Server("mc.example.org".into())));
        assert_eq!((track("Stopping server"), track("прочее")), (Some(Where::Menu), None));
        assert_eq!(label(&json!({ "name": "Выж", "loader": "fabric", "mc": "1.21.1" })), "Выж · Fabric 1.21.1");
        assert!(valid_app_id(APP_ID) && !valid_app_id("12"));
    }
    /// Поддельный Discord: рукопожатие, проверка связи, статус.
    #[test]
    fn talks_to_discord() {
        use windows_sys::Win32::{Foundation::INVALID_HANDLE_VALUE, System::Pipes::{ConnectNamedPipe, CreateNamedPipeW}};
        let prefix = format!(r"\\.\pipe\sml-test-{}-", short_id());
        let name = wide(format!("{prefix}0"));
        // SAFETY: имя завершено нулём; дескриптор сразу переходит во владение File
        let h = unsafe { CreateNamedPipeW(name.as_ptr(), 3, 0, 1, 4096, 4096, 0, std::ptr::null()) };
        assert_ne!(h, INVALID_HANDLE_VALUE);
        let mut srv = Pipe(unsafe { fs::File::from_raw_handle(h as _) });
        let tx = worker(prefix);
        tx.send(Some((APP_ID.into(), json!({ "state": "тест" })))).unwrap();
        // SAFETY: дескриптор жив; 0 с ошибкой ERROR_PIPE_CONNECTED тоже успех
        unsafe { ConnectNamedPipe(srv.0.as_raw_handle() as _, std::ptr::null_mut()) };
        assert_eq!(srv.read().unwrap(), (0, json!({ "v": 1, "client_id": APP_ID })));
        srv.0.write_all(&pack(3, &json!({}))).unwrap(); // не READY: соединение должно закрыться без зависания
        assert!(srv.read().is_none());
    }
}
