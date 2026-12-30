//! Игровая сессия: одна подготовка или игра за раз, прогресс и статусы в интерфейс, учёт времени игры.
use crate::{accounts, addons, backups, bail, core::Core, crash, error::{Error, Res}, game::{self, Play}, instances, launch, mods, net::Cancel, progress::Tracker, servers, store::SKINS, util::{cores, now_ms, st, valid_id}};
use serde_json::{json, Value};
use std::{collections::VecDeque, fs, process::Child, sync::{atomic::{AtomicBool, AtomicU16, Ordering}, Arc, Mutex}, time::Duration};

struct Job { cancel: Cancel, instance: Option<String>, child: Mutex<Option<Child>>, running: AtomicBool, stopped: AtomicBool, lan: AtomicU16 }

#[derive(Default)]
pub struct Session { job: Mutex<Option<Arc<Job>>> }

impl Session {
    fn current(&self) -> Option<Arc<Job>> { self.job.lock().unwrap_or_else(|e| e.into_inner()).clone() }
    fn begin(&self, instance: Option<String>) -> Res<Arc<Job>> {
        let mut j = self.job.lock().unwrap_or_else(|e| e.into_inner());
        if j.is_some() { bail!("Уже идёт подготовка или игра запущена") }
        Ok(j.insert(Arc::new(Job { cancel: Cancel::default(), instance, child: Mutex::default(), running: false.into(), stopped: false.into(), lan: 0.into() })).clone())
    }
    fn end(&self) { *self.job.lock().unwrap_or_else(|e| e.into_inner()) = None }

    pub fn state(&self) -> Value {
        let j = self.current();
        json!({ "busy": j.is_some(), "running": j.as_ref().is_some_and(|j| j.running.load(Ordering::Relaxed)), "instanceId": j.and_then(|j| j.instance.clone()) })
    }
    /// Порт мира, который игрок открыл для сети.
    pub fn lan(&self) -> Option<u16> { self.current().map(|j| j.lan.load(Ordering::Relaxed)).filter(|p| *p > 0) }
    pub fn is_running(&self, id: Option<&str>) -> bool {
        self.current().is_some_and(|j| j.running.load(Ordering::Relaxed) && id.is_none_or(|id| j.instance.as_deref() == Some(id)))
    }
    pub fn cancel(&self) -> bool {
        match self.current() { Some(j) if !j.running.load(Ordering::Relaxed) => { j.cancel.cancel(); true } _ => false }
    }
    pub fn stop(&self) -> bool {
        let Some(j) = self.current() else { return false };
        let mut c = j.child.lock().unwrap();
        let Some(c) = c.as_mut() else { return false };
        j.stopped.store(true, Ordering::Relaxed);
        c.kill().is_ok()
    }
}

fn request(req: &Value, repair: bool) -> Res<Play> {
    let id = req["instanceId"].as_str();
    if let Some(i) = id { valid_id(i)?; }
    let server = match req["server"].as_str() { Some(s) => { let (h, p) = servers::parse(s)?; Some(servers::text(&h, p)) } None => None };
    Ok(Play { server, version: st(req, "versionId").into(), loader: req["loader"].as_str().unwrap_or("vanilla").into(), loader_version: req["loaderVersion"].as_str().map(Into::into), instance: id.map(Into::into), repair: repair || req["repair"] == true, ..Default::default() })
}
/// Паника внутри подготовки не должна навсегда оставить лаунчер «занятым».
fn guarded<T>(f: impl FnOnce() -> Res<T>) -> Res<T> { std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or_else(|_| Err("Внутренняя ошибка лаунчера".into())) }

/// Проверяет и докачивает файлы версии, не запуская игру.
pub fn repair(core: &Arc<Core>, req: &Value) -> Res<()> {
    let p = request(req, true)?;
    let job = core.session.begin(p.instance.clone())?;
    core.status(json!({ "state": "preparing", "instanceId": job.instance }));
    let r = guarded(|| game::prepare(&core.store.game_root(), &p, &Tracker::new(Box::new(|v| core.ui.emit("mc:progress", v))), &job.cancel, &|_| {}).map(|_| ()));
    core.session.end();
    core.status(json!({ "state": "exited", "instanceId": job.instance, "code": 0 }));
    r
}

/// Готовит и запускает игру; возвращает версию Java.
pub fn play(core: &Arc<Core>, req: &Value) -> Res<u32> {
    let p = request(req, false)?;
    let job = core.session.begin(p.instance.clone())?;
    core.status(json!({ "state": "preparing", "instanceId": job.instance }));
    let started = now_ms();
    let r = guarded(|| run(core, &job, p, started));
    if let Err(e) = &r {
        core.session.end();
        let mut s = json!({ "state": "exited", "instanceId": job.instance, "code": null });
        if !matches!(e, Error::Abort) { s["error"] = e.to_string().into() }
        core.status(s);
    }
    r
}

fn run(core: &Arc<Core>, job: &Arc<Job>, mut p: Play, started: u64) -> Res<u32> {
    let (s, root) = (core.store.settings(), core.store.game_root());
    p.disable_menu = s["sleepMenu"] == false;
    let inst = match &p.instance { Some(id) => core.store.instance(id)?, None => Value::Null };
    if s["autoBoost"] == true && inst.is_object() && instances::boost_if_weak(&root, &inst) {
        core.store.patch_instance(st(&inst, "id"), json!({ "gfx": "low" }))?;
        core.ui.emit("app:notice", json!({ "text": format!("Компьютер слабый, поэтому для «{}» включены лёгкие настройки графики. Вернуть можно в настройках сборки.", st(&inst, "name")) }));
    }
    let (name, auth) = core.accounts.for_launch(&core.store)?;
    if inst.is_object() {
        let acc = accounts::active(&core.store).unwrap_or(Value::Null);
        let skin = acc["skinId"].as_str().or(s["skinId"].as_str()).and_then(|id| core.store.find(SKINS, id));
        let _ = addons::skin::prepare(&root, st(&inst, "id"), &name, skin.as_ref()); // без своего скина игра всё равно запустится
    }
    let text = |k: &str| [&inst, &s].iter().find_map(|v| v[k].as_str().filter(|x| !x.is_empty())).unwrap_or("");
    p.username = name;
    p.auth = auth;
    if p.loader_version.is_none() { p.loader_version = inst["loaderVersion"].as_str().map(Into::into) }
    p.ram_mb = inst["ramMb"].as_u64().or_else(|| if s["autoRam"] == true { None } else { s["ramMb"].as_u64() });
    p.java_path = Some(text("javaPath")).filter(|x| !x.is_empty()).map(Into::into);
    p.jvm = text("jvmArgs").split_whitespace().map(Into::into).collect();

    let tail: Arc<Mutex<VecDeque<String>>> = Arc::default();
    let on_line: Arc<dyn Fn(&str) + Send + Sync> = {
        let (core, tail, job) = (core.clone(), tail.clone(), job.clone());
        Arc::new(move |l| {
            if let Some(p) = servers::lan_port(l) { job.lan.store(p, Ordering::Relaxed) }
            { let mut t = tail.lock().unwrap(); t.push_back(l.into()); if t.len() > 60 { t.pop_front(); } }
            core.presence.line(&core.store, l);
        })
    };
    let prep = game::prepare(&root, &p, &Tracker::new(Box::new(|v| core.ui.emit("mc:progress", v))), &job.cancel, &|l| on_line(l))?;
    let (cmd, ram) = game::command(&root, &p, &prep)?;
    job.cancel.check()?;
    let (child, readers) = launch::start(&cmd, on_line)?;
    let pid = child.id();
    *job.child.lock().unwrap() = Some(child);
    job.running.store(true, Ordering::Relaxed);
    if let Some(id) = &p.instance { let _ = core.store.patch_instance(id, json!({ "lastPlayed": now_ms() })); }
    core.status(json!({ "state": "running", "instanceId": job.instance, "ram": { "mb": ram.mb, "note": ram.note } }));

    let (c, j) = (core.clone(), job.clone());
    std::thread::spawn(move || monitor(&c, &j, pid));
    let (c, j) = (core.clone(), job.clone());
    std::thread::spawn(move || {
        let code = loop {
            match j.child.lock().unwrap().as_mut().map(Child::try_wait) { Some(Ok(None)) => {} Some(Ok(Some(s))) => break s.code(), _ => break None }
            std::thread::sleep(Duration::from_millis(200));
        };
        for _ in 0..20 { if readers.iter().all(|r| r.is_finished()) { break } std::thread::sleep(Duration::from_millis(100)) } // последние строки лога
        let lines: Vec<String> = tail.lock().unwrap().iter().cloned().collect();
        let _ = guarded(|| { finished(&c, &j, started, code, &lines); Ok(()) });
    });
    Ok(prep.java.major)
}

/// Память и ЦП игры раз в несколько секунд, пока окно лаунчера на виду.
fn monitor(core: &Core, job: &Job, pid: u32) {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut sys = sysinfo::System::new();
    let mut warm = false; // загрузка ЦП считается между двумя замерами
    loop {
        for _ in 0..16 { std::thread::sleep(Duration::from_millis(250)); if job.child.lock().unwrap().is_none() { return } }
        if !core.ui.visible() { warm = false; continue }
        sys.refresh_processes_specifics(sysinfo::ProcessesToUpdate::Some(&[pid]), true, sysinfo::ProcessRefreshKind::nothing().with_cpu().with_memory());
        let Some(p) = sys.process(pid) else { return };
        if warm { core.ui.emit("mc:stats", json!({ "instanceId": job.instance, "ramMb": p.memory() >> 20, "cpuPct": (p.cpu_usage() / cores() as f32).round().clamp(0.0, 100.0) as u32 })) }
        warm = true;
    }
}

fn finished(core: &Core, job: &Job, started: u64, code: Option<i32>, tail: &[String]) {
    *job.child.lock().unwrap() = None;
    let code = if job.stopped.load(Ordering::Relaxed) { None } else { code }; // остановил сам игрок — это не падение
    core.session.end();
    let root = core.store.game_root();
    if let Some(id) = &job.instance {
        let played = core.store.instance(id).map(|i| i["playedMs"].as_u64().unwrap_or(0)).unwrap_or(0);
        let _ = core.store.patch_instance(id, json!({ "playedMs": played + now_ms().saturating_sub(started) }));
    }
    let mut s = json!({ "state": "exited", "instanceId": job.instance, "code": code, "analysis": null });
    if code.is_some_and(|c| c != 0) {
        let _ = fs::write(root.join("last-crash.txt"), tail.join("\n"));
        let text = crash::collect(&game::dir_of(&root, job.instance.as_deref()), started) + "\n" + &tail.join("\n");
        s["analysis"] = crash::analyze(&text, code, &job.instance.as_deref().map(|i| mods::files(&root, i)).unwrap_or_default());
        s["tail"] = json!(tail[tail.len().saturating_sub(25)..]);
    }
    core.status(s);
    let set = core.store.settings();
    if let (Some(id), true) = (&job.instance, set["autoBackup"] == true) {
        if let Ok(made) = backups::auto(&root, id, set["backupKeep"].as_u64().unwrap_or(5) as usize) { if !made.is_empty() { core.ui.emit("worlds:backup", json!({ "instanceId": id, "made": made })) } }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::test_core;

    #[test]
    fn one_job_at_a_time() {
        let s = Session::default();
        let j = s.begin(Some("a".into())).unwrap();
        assert!(s.begin(None).is_err() && !s.is_running(None) && !s.stop());
        assert!(s.cancel() && j.cancel.is());
        s.end();
        assert_eq!(s.state(), json!({ "busy": false, "running": false, "instanceId": null }));
    }
    #[test]
    fn no_license_no_game() {
        let (core, ui) = test_core("session");
        let e = play(&core, &json!({ "instanceId": null, "versionId": "1.21.1", "loader": "vanilla" })).unwrap_err();
        assert_eq!(e.to_string(), accounts::NEED_LICENSE);
        assert_eq!(ui.states(), ["preparing", "exited"]);
        assert_eq!(core.session.state()["busy"], false);
        assert!(play(&core, &json!({ "instanceId": "../x" })).is_err());
        fs::remove_dir_all(core.store.dir()).unwrap();
    }
    /// Падение: вместо игры завершается с ошибкой обычный процесс.
    #[test]
    fn crash_is_explained() {
        let (core, ui) = test_core("crash");
        core.store.update(crate::store::INSTANCES, |l| { l.push(json!({ "id": "a", "name": "А", "mc": "1", "playedMs": 5 })); Ok(()) }).unwrap();
        let job = core.session.begin(Some("a".into())).unwrap();
        fs::create_dir_all(core.store.game_root()).unwrap();
        finished(&core, &job, now_ms() - 1000, Some(1), &["java.lang.OutOfMemoryError: Java heap space".into()]);
        let last = ui.last("mc:status");
        assert!(last["analysis"]["hints"][0].as_str().unwrap().contains("памяти") && last["tail"].is_array());
        assert!(core.store.instance("a").unwrap()["playedMs"].as_u64().unwrap() >= 1005);
        let job = core.session.begin(None).unwrap();
        job.stopped.store(true, Ordering::Relaxed);
        finished(&core, &job, now_ms(), Some(1), &[]);
        assert!(ui.last("mc:status")["code"].is_null() && ui.last("mc:status").get("tail").is_none());
        fs::remove_dir_all(core.store.dir()).unwrap();
    }
}
