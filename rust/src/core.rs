//! Общее состояние лаунчера и связь с окном. Про Tauri ядро не знает: окно — это `Ui`, в тестах оно поддельное.
use crate::{accounts::Accounts, discord::Presence, session::Session, store::Store, update::Updates};
use serde_json::Value;
use std::{collections::VecDeque, path::PathBuf, sync::Mutex};

pub trait Ui: Send + Sync {
    /// Событие в интерфейс.
    fn emit(&self, event: &str, payload: Value);
    /// Видно ли окно (не в трее и не свёрнуто).
    fn visible(&self) -> bool;
    fn show(&self);
    fn hide(&self);
    fn quit(&self);
    fn pick_pack(&self) -> Option<PathBuf>;
    fn save_pack(&self, name: &str) -> Option<PathBuf>;
    /// Системный вопрос об удалении; true — «да». keep_game — папка игры общая со старым лаунчером и остаётся.
    fn confirm_uninstall(&self, keep_game: bool) -> bool;
}

pub struct Core {
    pub store: Store,
    pub ui: Box<dyn Ui>,
    pub session: Session,
    pub accounts: Accounts,
    pub presence: Presence,
    pub updates: Updates,
    /// Готовые миниатюры скриншотов, старые вытесняются.
    pub thumbs: Mutex<VecDeque<(PathBuf, String)>>,
}

impl Core {
    pub fn new(store: Store, ui: Box<dyn Ui>) -> Self {
        Core { store, ui, session: Default::default(), accounts: Default::default(), presence: Default::default(), updates: Default::default(), thumbs: Default::default() }
    }
    /// Состояние игры: в интерфейс, в Discord и для окна (на время игры лаунчер прячется в трей, если это включено).
    pub fn status(&self, s: Value) {
        self.presence.status(&self.store, &s);
        let state = s["state"].clone();
        self.ui.emit("mc:status", s);
        if self.store.flag("hideOnLaunch") { if state == "running" { self.ui.hide() } else if state == "exited" { self.ui.show() } }
    }
}

#[cfg(test)]
#[derive(Clone, Default)]
pub struct FakeUi(std::sync::Arc<Mutex<Vec<(String, Value)>>>);
#[cfg(test)]
impl FakeUi {
    pub fn last(&self, event: &str) -> Value { self.0.lock().unwrap().iter().rev().find(|e| e.0 == event).map(|e| e.1.clone()).unwrap_or(Value::Null) }
    pub fn states(&self) -> Vec<String> { self.0.lock().unwrap().iter().filter(|e| e.0 == "mc:status").map(|e| e.1["state"].as_str().unwrap().into()).collect() }
}
#[cfg(test)]
impl Ui for FakeUi {
    fn emit(&self, e: &str, p: Value) { self.0.lock().unwrap().push((e.into(), p)) }
    fn visible(&self) -> bool { true }
    fn show(&self) {}
    fn hide(&self) {}
    fn quit(&self) {}
    fn pick_pack(&self) -> Option<PathBuf> { None }
    fn save_pack(&self, _: &str) -> Option<PathBuf> { None }
    fn confirm_uninstall(&self, _: bool) -> bool { false }
}
/// Ядро во временной папке, без статуса в Discord.
#[cfg(test)]
pub fn test_core(name: &str) -> (std::sync::Arc<Core>, FakeUi) {
    let ui = FakeUi::default();
    let core = Core::new(Store::at(crate::util::temp(name)), Box::new(ui.clone()));
    core.store.patch_settings(serde_json::json!({ "discordRpc": false, "autoSkinMod": false })).unwrap();
    (std::sync::Arc::new(core), ui)
}
