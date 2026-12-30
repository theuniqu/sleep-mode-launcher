// Sleep Mode Launcher на Rust. Интерфейс тот же (React), вместо главного процесса Electron — этот код.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod menu; mod accounts; mod addons; mod ai; mod auth; mod backups; mod clean; mod core; mod crash; mod diag; mod discord; mod error; mod friends; mod game;
mod install; mod instances; mod ipc; mod java; mod launch; mod loaders; mod migrate; mod modrinth; mod mods; mod net; mod packs; mod progress; mod scan;
mod secret; mod servers; mod session; mod shared; mod shots; mod skins; mod store; mod uninstall; mod update; mod util; mod versions;

use crate::core::{Core, Ui};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, Arc}, time::Duration};
use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent}, webview::PageLoadEvent, window::Color, AppHandle, DragDropEvent, Manager, State, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const BRIDGE: &str = include_str!("bridge.js");
const TITLE: &str = "Sleep Mode Launcher";

/// Любой запрос интерфейса. Работа идёт в отдельном потоке: окно не замирает.
#[tauri::command]
async fn call(core: State<'_, Arc<Core>>, channel: String, args: Vec<Value>) -> Result<Value, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ipc::handle(&core, &channel, &args)).await.unwrap_or_else(|_| Err("Внутренняя ошибка лаунчера".into()))
}

/// Кнопки окна и перетаскивание за шапку.
#[tauri::command]
fn win(window: WebviewWindow, action: String) {
    let _ = match action.as_str() {
        "drag" => window.start_dragging(),
        "minimize" | "close" => window.hide(), // лаунчер живёт в трее, выход — через его меню
        "maximize" => if window.is_maximized().unwrap_or(false) { window.unmaximize() } else { window.maximize() },
        _ => Ok(()),
    };
}

struct TauriUi(AppHandle);
impl TauriUi {
    fn window(&self) -> Option<WebviewWindow> { self.0.get_webview_window("main") }
    fn dialog(&self, title: &str) -> rfd::FileDialog {
        let d = rfd::FileDialog::new().set_title(title);
        match self.window() { Some(w) => d.set_parent(&w), None => d }
    }
}
impl Ui for TauriUi {
    fn emit(&self, event: &str, payload: Value) { if let Some(w) = self.window() { script(&w, "emit", &[json!(event), payload]) } }
    fn visible(&self) -> bool { self.window().is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false)) }
    fn show(&self) {
        let Some(w) = self.window() else { return };
        let _ = w.unminimize();
        let _ = w.show();
        // Windows не отдаёт фокус окну «из фона»: кратковременное «поверх всех» выводит его вперёд
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
        let _ = w.set_always_on_top(false);
    }
    fn hide(&self) { if let Some(w) = self.window() { let _ = w.hide(); } }
    fn quit(&self) { self.0.exit(0) }
    fn pick_pack(&self) -> Option<PathBuf> { self.dialog("Импорт сборки").add_filter("Сборки Modrinth и CurseForge", &["mrpack", "zip"]).pick_file() }
    fn save_pack(&self, name: &str) -> Option<PathBuf> {
        let name: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
        self.dialog("Экспорт сборки").add_filter("Сборка Modrinth", &["mrpack"]).set_file_name(format!("{name}.mrpack")).save_file()
    }
    fn confirm_uninstall(&self, keep_game: bool) -> bool {
        let what = if keep_game { "Будут удалены программа, ярлыки, аккаунты и настройки этого лаунчера. Сборки и миры останутся: ими пользуется прежняя версия Sleep Mode Launcher." }
            else { "Будут удалены программа, ярлыки и все данные: сборки, миры, скриншоты, резервные копии, аккаунты, настройки и кэши. Вернуть их будет нельзя." };
        let d = rfd::MessageDialog::new().set_level(rfd::MessageLevel::Warning).set_buttons(rfd::MessageButtons::YesNo).set_title(TITLE)
            .set_description(format!("Удалить Sleep Mode Launcher?\n\n{what}"));
        matches!(match self.window() { Some(w) => d.set_parent(&w), None => d }.show(), rfd::MessageDialogResult::Yes)
    }
}

/// Вызывает функцию моста; данные передаются как JSON, то есть не могут стать кодом.
fn script(w: &WebviewWindow, name: &str, args: &[Value]) {
    let args: Vec<String> = args.iter().map(Value::to_string).collect();
    let _ = w.eval(format!("window.__sml?.{name}({})", args.join(",")));
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| TauriUi(app.clone()).show()))
        .invoke_handler(tauri::generate_handler![call, win])
        .setup(|app| {
            let store = store::Store::open();
            if let Some(Err(e)) = migrate::old_dir().map(|old| migrate::run(&store, &old)) {
                // без вопроса продолжать нельзя: появятся свои пустые данные, и перенос больше не запустится
                let go = rfd::MessageDialog::new().set_level(rfd::MessageLevel::Warning).set_buttons(rfd::MessageButtons::YesNo).set_title(TITLE)
                    .set_description(format!("Не удалось перенести сборки и настройки из прежней версии: {e}.\n\nСтарые файлы не изменены. Начать без них?\n\n«Нет» — закрыть лаунчер и попробовать позже.")).show();
                if go != rfd::MessageDialogResult::Yes { std::process::exit(0) }
            }
            let core = Arc::new(Core::new(store, Box::new(TauriUi(app.handle().clone()))));
            let theme = core.store.settings()["theme"].as_str().unwrap_or("").to_string();
            app.manage(core.clone());
            let shown = Arc::new(AtomicBool::new(false));
            let reveal = { let (h, s) = (app.handle().clone(), shown.clone()); move || if !s.swap(true, Ordering::Relaxed) { TauriUi(h.clone()).show() } };
            let on_load = reveal.clone();
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(TITLE).inner_size(1240.0, 800.0).min_inner_size(980.0, 640.0).center().decorations(false).shadow(true).visible(false)
                .data_directory(core.store.dir().join("webview"))
                .initialization_script(BRIDGE)
                // окно показывает только встроенный интерфейс, наружу перейти нельзя
                .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"))
                .on_page_load(move |_, p| if p.event() == PageLoadEvent::Finished { on_load() })
                .build()?;
            let dark = match theme.as_str() { "light" => false, "auto" => w.theme().is_ok_and(|t| t == Theme::Dark), _ => true };
            let _ = w.set_background_color(Some(if dark { Color(0x16, 0x13, 0x16, 255) } else { Color(0xee, 0xf1, 0xf6, 255) }));
            std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(5)); reveal() }); // запасной путь, если страница не сообщила о загрузке

            let win = w.clone();
            w.on_window_event(move |e| match e {
                WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); let _ = win.hide(); }
                WindowEvent::Resized(_) => script(&win, "maximized", &[win.is_maximized().unwrap_or(false).into()]),
                WindowEvent::DragDrop(d) => match d {
                    DragDropEvent::Enter { paths, .. } => script(&win, "drag", &["dragenter".into(), json!(paths)]),
                    DragDropEvent::Drop { .. } => script(&win, "drag", &["drop".into(), json!([])]),
                    DragDropEvent::Leave => script(&win, "drag", &["dragleave".into(), json!([])]),
                    _ => {}
                },
                _ => {}
            });

            let menu = Menu::with_items(app, &[&MenuItem::with_id(app, "open", "Открыть", true, None::<&str>)?, &PredefinedMenuItem::separator(app)?, &MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?])?;
            let mut tray = TrayIconBuilder::new().tooltip(TITLE).menu(&menu).show_menu_on_left_click(false)
                .on_menu_event(|app, e| if e.id() == "quit" { app.exit(0) } else { TauriUi(app.clone()).show() })
                .on_tray_icon_event(|t, e| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { let ui = TauriUi(t.app_handle().clone()); if ui.visible() { ui.hide() } else { ui.show() } });
            if let Some(i) = app.default_window_icon() { tray = tray.icon(i.clone()) }
            tray.build(app)?;

            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1500));
                core.presence.apply(&core.store);
                if accounts::sync_license_skin(&core.store) { core.ui.emit("acc:changed", accounts::public(&core.store)) }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("не удалось запустить окно");
}
