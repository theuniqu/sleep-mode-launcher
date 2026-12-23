// Прототип: тот же интерфейс React, но вместо главного процесса Electron — Rust.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod store;
mod versions;

use serde_json::{json, Value};
use store::Store;
use tauri::{State, WebviewUrl, WebviewWindowBuilder};

/// Повторяет `window.api` из preload Electron, поэтому сам интерфейс не меняется.
const BRIDGE: &str = r#"
window.api = Object.freeze({
  call: (channel, ...args) => window.__TAURI_INTERNALS__.invoke('call', { channel, args }),
  pathFor: () => '',
  on: () => () => {}
});
"#;

#[tauri::command(async)]
fn call(store: State<'_, Store>, channel: String, args: Vec<Value>) -> Result<Value, String> {
    let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
    Ok(match channel.as_str() {
        "settings:get" => store.settings(),
        "settings:set" => store.patch_settings(&arg(0))?,
        "app:info" => {
            let mut sys = sysinfo::System::new();
            sys.refresh_memory();
            json!({ "version": env!("CARGO_PKG_VERSION"), "platform": "win32", "dataDir": store.dir(), "gameRoot": store.game_root(), "memTotal": sys.total_memory() })
        }
        "inst:list" => store.list("instances.json"),
        "skins:list" => store.list("skins.json"),
        "acc:list" => store.accounts(),
        "versions:list" => match versions::list(&store.game_root(), arg(0).as_bool().unwrap_or(false)) {
            Ok(Value::Object(mut v)) => { v.insert("ok".into(), true.into()); Value::Object(v) }
            Ok(_) => fail("Неожиданный ответ Mojang"),
            Err(e) => fail(&e),
        },
        "mc:state" => json!({ "busy": false, "running": false, "instanceId": null }),
        "game:status" => json!({ "state": "install" }),
        "java:list" | "shots:list" => json!([]),
        "shots:thumb" => Value::Null,
        "gfx:recommend" => json!({ "profile": "medium", "ramGb": 0, "cores": 0 }),
        "ai:get" => json!({ "baseUrl": "", "model": "", "proxy": "", "keySet": false }),
        // остальное ещё не перенесено: интерфейс покажет понятную ошибку
        _ => fail("В прототипе на Rust эта функция ещё не перенесена"),
    })
}

fn fail(e: &str) -> Value {
    json!({ "ok": false, "error": e })
}

fn main() {
    let store = Store::open();
    let webview_dir = std::path::Path::new(&store.dir()).join("webview");
    tauri::Builder::default()
        .manage(store)
        .invoke_handler(tauri::generate_handler![call])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Sleep Mode Launcher (Rust)")
                .inner_size(1240.0, 800.0)
                .min_inner_size(980.0, 640.0)
                .data_directory(webview_dir)
                .initialization_script(BRIDGE)
                // окно показывает только встроенный интерфейс, наружу перейти нельзя
                .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("не удалось запустить окно");
}
