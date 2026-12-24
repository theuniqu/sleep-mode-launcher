//! Прогресс установки и параллельные загрузки.
use crate::{error::{Error, Res}, net::{self, Cancel, Sum}, util::now_ms};
use serde_json::{json, Value};
use std::{collections::VecDeque, path::PathBuf, sync::{atomic::{AtomicUsize, Ordering}, Mutex}};

pub type Emit<'a> = Box<dyn Fn(Value) + Send + Sync + 'a>;

#[derive(Default)]
struct Stage { label: String, weight: f64, files: u64, files_done: u64, bytes: i64, bytes_done: i64 }
#[derive(Default)]
struct State { done: f64, cur: Option<Stage>, samples: VecDeque<(u64, i64)>, last: u64 }

/// Этапы с весами, скорость за последние 3 с, число файлов и остаток.
pub struct Tracker<'a> { state: Mutex<State>, emit: Emit<'a> }

impl<'a> Tracker<'a> {
    pub fn new(emit: Emit<'a>) -> Self { Tracker { state: Mutex::default(), emit } }

    fn with(&self, force: bool, f: impl FnOnce(&mut State)) {
        let out = { let mut s = self.state.lock().unwrap(); f(&mut s); snapshot(&mut s, force) };
        if let Some(v) = out { (self.emit)(v) }
    }
    pub fn begin(&self, label: &str, weight: f64) {
        self.with(true, |s| {
            s.done += s.cur.take().map_or(0.0, |c| c.weight);
            s.samples.clear();
            s.cur = Some(Stage { label: label.into(), weight, ..Default::default() });
        });
    }
    pub fn label(&self, l: &str) { self.with(true, |s| if let Some(c) = &mut s.cur { c.label = l.into() }) }
    pub fn work(&self, files: u64, bytes: u64) { self.with(false, |s| if let Some(c) = &mut s.cur { c.files += files; c.bytes += bytes as i64 }) }
    pub fn bytes(&self, n: i64) {
        self.with(false, |s| if let Some(c) = &mut s.cur { c.bytes_done += n; s.samples.push_back((now_ms(), n)) });
    }
    pub fn file(&self) { self.with(false, |s| if let Some(c) = &mut s.cur { c.files_done += 1 }) }
    pub fn finish(&self) {
        self.state.lock().unwrap().cur = None;
        (self.emit)(json!({ "percent": 100, "stage": "Готово", "speed": 0, "files": 0, "filesDone": 0, "bytesLeft": 0 }));
    }
}

fn snapshot(s: &mut State, force: bool) -> Option<Value> {
    let now = now_ms();
    if !force && now.saturating_sub(s.last) < 150 { return None }
    while s.samples.front().is_some_and(|x| now.saturating_sub(x.0) > 3000) { s.samples.pop_front(); }
    let c = s.cur.as_ref()?;
    s.last = now;
    let frac = if c.bytes > 0 { (c.bytes_done as f64 / c.bytes as f64).clamp(0.0, 1.0) } else if c.files > 0 { c.files_done as f64 / c.files as f64 } else { 0.0 };
    let speed = s.samples.iter().map(|x| x.1).sum::<i64>().max(0) / 3;
    Some(json!({ "percent": ((s.done + frac * c.weight) * 100.0).round().min(99.0) as u64, "stage": c.label, "speed": speed,
        "files": c.files, "filesDone": c.files_done, "bytesLeft": (c.bytes - c.bytes_done).max(0) }))
}

/// Раздаёт работу потокам; первая ошибка останавливает остальных.
pub fn pool<T: Sync>(items: &[T], limit: usize, cancel: &Cancel, work: impl Fn(&T) -> Res<()> + Sync) -> Res<()> {
    let next = AtomicUsize::new(0);
    let failure: Mutex<Option<Error>> = Mutex::new(None);
    std::thread::scope(|s| for _ in 0..limit.min(items.len()) {
        s.spawn(|| loop {
            if failure.lock().unwrap().is_some() { return }
            let Some(it) = items.get(next.fetch_add(1, Ordering::Relaxed)) else { return };
            if let Err(e) = cancel.check().and_then(|_| work(it)) { failure.lock().unwrap().get_or_insert(e); }
        });
    });
    failure.into_inner().unwrap().map_or(Ok(()), Err)
}

#[derive(Clone, Debug)]
pub struct Item { pub url: String, pub dest: PathBuf, pub sum: Sum, pub size: u64 }

/// Докачивает недостающее или битое.
pub fn ensure(items: &[Item], t: &Tracker, cancel: &Cancel, verify: bool, limit: usize) -> Res<()> {
    let todo: Mutex<Vec<&Item>> = Mutex::default();
    pool(&items.iter().collect::<Vec<_>>(), 6, cancel, |it| {
        if !net::file_valid(&it.dest, &it.sum, it.size, verify) { todo.lock().unwrap().push(*it) }
        Ok(())
    })?;
    let mut todo = todo.into_inner().unwrap();
    // одинаковый файл, указанный дважды, качаем один раз
    todo.sort_by(|a, b| a.dest.cmp(&b.dest));
    todo.dedup_by(|a, b| a.dest == b.dest);
    t.work(todo.len() as u64, todo.iter().map(|x| x.size).sum());
    pool(&todo, limit, cancel, |it| { net::download(&it.url, &it.dest, &it.sum, cancel, false, &|n| t.bytes(n))?; t.file(); Ok(()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weights_and_finish() {
        let seen = Mutex::new(vec![]);
        {
            let t = Tracker::new(Box::new(|v| seen.lock().unwrap().push(v["percent"].as_u64().unwrap())));
            t.begin("a", 0.5); t.work(2, 0); t.file(); t.label("a2"); t.begin("b", 0.5); t.finish();
        }
        assert_eq!(*seen.lock().unwrap(), [0, 25, 50, 100]);
    }
    #[test]
    fn pool_runs_all_and_reports_error() {
        let n = AtomicUsize::new(0);
        pool(&[1, 2, 3, 4, 5], 3, &Cancel::default(), |_| { n.fetch_add(1, Ordering::Relaxed); Ok(()) }).unwrap();
        assert_eq!(n.into_inner(), 5);
        assert!(pool(&[1, 2], 2, &Cancel::default(), |_| Err("x".into())).is_err());
        let c = Cancel::default(); c.cancel();
        assert!(matches!(pool(&[1], 1, &c, |_| Ok(())), Err(Error::Abort)));
    }
}
