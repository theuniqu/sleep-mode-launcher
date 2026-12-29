//! Каналы «интерфейс → лаунчер». Названия и ответы те же, что в next/src/shared/ipc.ts, поэтому интерфейс общий с версией на Electron.
use crate::{accounts, addons::{self, skin, BORYA, MOD_SWITCH}, ai, auth, backups, bail, clean, core::Core, crash, diag, error::Res, friends, game, instances, java, loaders, migrate, modrinth, mods, net::Cancel, packs::{self, Pack}, scan, secret, servers, session, shared, shots, skins,
    store::{INSTANCES, SKINS}, uninstall, update, util::{self, arr, cut, ls, memory, now_ms, open_url, st, uuid, valid_id}, versions};
use serde_json::{json, Value};
use std::{collections::HashSet, fs, path::Path, sync::Arc, time::Duration};

/// Ошибку этих каналов интерфейс получает отказом промиса, у остальных она приходит ответом {ok:false, error}.
const PLAIN: [&str; 30] = ["settings:get", "settings:set", "app:info", "app:uninstall", "inst:list", "inst:save", "inst:delete", "inst:duplicate", "inst:openFolder", "gfx:recommend", "mc:cancel", "mc:stop", "mc:state", "game:status", "java:list",
    "skins:list", "skins:delete", "skins:rename", "skins:model", "acc:setSkin", "acc:msCancel", "shots:list", "shots:thumb", "shots:reveal", "ai:get", "acc:list", "acc:addOffline", "acc:setActive", "acc:remove", "link:open"];

pub fn handle(core: &Arc<Core>, channel: &str, args: &[Value]) -> Result<Value, String> {
    let r = route(core, channel, args);
    if PLAIN.contains(&channel) { return r.map_err(|e| e.to_string()) }
    Ok(match r {
        Ok(Value::Object(mut o)) => { o.insert("ok".into(), true.into()); o.into() }
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    })
}

fn route(core: &Arc<Core>, channel: &str, args: &[Value]) -> Res<Value> {
    let store = &core.store;
    let root = store.game_root();
    let arg = |i: usize| args.get(i).unwrap_or(&Value::Null);
    let text = |i: usize| arg(i).as_str().unwrap_or("");
    let id = || valid_id(text(0));
    let inst = || store.instance(id()?);
    let removed = |_| json!({ "removed": true });
    let packs_progress = || Box::new(|v| core.ui.emit("packs:progress", v)) as Box<dyn Fn(Value) + Send + Sync>;
    let addon = |f: &dyn Fn(&Value) -> Res<()>, status: &dyn Fn(&Value) -> Value| -> Res<Value> { let i = inst()?; f(&i)?; Ok(json!({ "status": status(&i) })) };
    let nothing = |_: &Value| Ok(());
    let keep = || store.settings()["backupKeep"].as_u64().unwrap_or(5) as usize;

    Ok(match channel {
        /* ---------- настройки и программа ---------- */
        "settings:get" => store.settings(),
        "settings:set" => {
            let r = store.patch_settings(arg(0).clone())?;
            if arg(0).get("discordRpc").is_some() || arg(0).get("discordAppId").is_some() { core.presence.apply(store) }
            r
        }
        "app:info" => json!({ "version": env!("CARGO_PKG_VERSION"), "platform": "win32", "dataDir": store.dir(), "gameRoot": root, "memTotal": memory().0, "msBuiltin": true }),
        "app:uninstall" => {
            if core.session.is_running(None) { bail!("Сначала закройте игру") }
            let old = migrate::replaced();
            let keep_game = old.is_none() && migrate::shared_with_old(&root, migrate::old_dir());
            if !core.ui.confirm_uninstall(keep_game) { return Ok(json!({ "started": false })) }
            let own = st(&store.settings(), "gameDir").to_string();
            uninstall::start(store.dir(), (!own.is_empty() && !keep_game).then(|| own.into()), old)?;
            quit_soon(core);
            json!({ "started": true })
        }
        "versions:list" => versions::list(&root, arg(0) == true)?,
        "diag:run" => json!({ "items": diag::run(&root, &store.list(INSTANCES), true) }),
        "clean:scan" => json!({ "scan": clean::scan(&root, &targets(core)) }),
        "clean:run" => clean::run(&root, &targets(core), arg(0).as_array().map(Vec::as_slice).unwrap_or(&[]))?,
        "upd:check" => json!({ "info": update::check(store)? }),
        "upd:download" => core.updates.download(store, &|e, p| core.ui.emit(e, p))?,
        "upd:apply" => { let r = core.updates.apply()?; quit_soon(core); r }
        "link:open" => { open_url(text(0)); true.into() }

        /* ---------- сборки ---------- */
        "inst:list" => store.list(INSTANCES).into(),
        "inst:save" => {
            let fresh = !arg(0)["id"].is_string();
            let mut made = Value::Null;
            let list = store.update(INSTANCES, |l| {
                if fresh { made = instances::normalize(arg(0), None)?; l.push(made.clone()); return Ok(()) }
                let Some(old) = l.iter_mut().find(|x| x["id"] == arg(0)["id"]) else { bail!("Сборка не найдена") };
                *old = instances::normalize(arg(0), Some(old))?;
                Ok(())
            })?;
            if fresh { auto_skin_mod(core, made) }
            list.into()
        }
        "inst:duplicate" => { let copy = instances::duplicate(&root, &inst()?)?; store.update(INSTANCES, |l| { l.push(copy); Ok(()) })?.into() }
        "inst:delete" => {
            let id = id()?;
            if core.session.is_running(Some(id)) { bail!("Сначала закройте игру") }
            if arg(1) == true { util::remove(&mods::inst_dir(&root, id)?)? }
            store.update(INSTANCES, |l| { l.retain(|x| x["id"] != id); Ok(()) })?.into()
        }
        "inst:openFolder" => { instances::open_dir(&root, id()?)?; true.into() }
        "res:list" => json!({ "resourcepack": instances::list_res(&root, id()?, "resourcepack")?, "shader": instances::list_res(&root, id()?, "shader")? }),
        "res:remove" => instances::remove_res(&root, id()?, text(1), text(2)).map(removed)?,
        "gfx:recommend" => instances::recommend(),
        "gfx:apply" => {
            if core.session.is_running(Some(id()?)) { bail!("Закройте игру: она перезапишет настройки при выходе") }
            let n = instances::apply_profile(&root, id()?, text(1))?;
            json!({ "params": n, "instances": store.patch_instance(id()?, json!({ "gfx": text(1) }))? })
        }

        /* ---------- игра ---------- */
        "mc:play" => json!({ "java": session::play(core, arg(0))? }),
        "game:repair" => { session::repair(core, arg(0))?; json!({ "repaired": true }) }
        "mc:cancel" => core.session.cancel().into(),
        "mc:stop" => core.session.stop().into(),
        "mc:state" => core.session.state(),
        "game:status" => game::status(&root, st(arg(0), "versionId"), st(arg(0), "loader"), arg(0)["loaderVersion"].as_str()),
        "java:list" => java::list_json(&root),
        "loader:versions" => json!({ "versions": loaders::list_json(text(0), text(1))? }),

        /* ---------- моды ---------- */
        "mods:search" => modrinth::search(arg(0))?,
        "mods:list" => json!({ "mods": mods::list(&root, id()?, true)? }),
        "mods:toggle" => json!({ "file": mods::toggle(&root, id()?, text(1))? }),
        "mods:remove" => mods::remove(&root, id()?, text(1)).map(removed)?,
        "mods:install" => {
            let i = inst()?;
            let (sub, ext) = match text(2) { "shader" => ("shaderpacks", ".zip"), "resourcepack" => ("resourcepacks", ".zip"), _ => ("mods", ".jar") };
            let plan = if ext == ".zip" { modrinth::plan_zip(text(1), st(&i, "mc"))? } else {
                if st(&i, "loader") == "vanilla" { bail!("Чтобы ставить моды, выберите в настройках сборки загрузчик (Fabric, Forge, NeoForge или Quilt)") }
                let have: HashSet<String> = mods::list(&root, id()?, true)?.iter().filter_map(|m| m["info"]["projectId"].as_str().map(Into::into)).collect();
                modrinth::plan(text(1), st(&i, "loader"), st(&i, "mc"), have, &Cancel::default())?
            };
            json!({ "files": mods::install_plan(&root, id()?, &plan, sub, ext, Box::new(|v| core.ui.emit("mods:progress", v)), &Cancel::default())? })
        }
        "mods:scan" => { let id = id()?; json!({ "rows": scan::run(&root, id, &|done, total| core.ui.emit("mods:scanProgress", json!({ "instanceId": id, "done": done, "total": total })))? }) }
        "mods:deps" => json!({ "deps": modrinth::deps(&mods::list(&root, id()?, true)?)? }),
        "mods:updates" => { let i = inst()?; json!({ "updates": mods::check_updates(&root, id()?, st(&i, "loader"), st(&i, "mc"))? }) }
        "mods:update" => json!({ "file": mods::apply_update(&root, id()?, text(1), arg(2))? }),
        "skinmod:status" => addon(&nothing, &|i| skin::status(&root, i))?,
        "skinmod:install" => addon(&|i| skin::install(&root, i), &|i| skin::status(&root, i))?,
        "skinmod:remove" => addon(&|i| skin::remove(&root, i), &|i| skin::status(&root, i))?,
        "borya:status" => addon(&nothing, &|i| BORYA.status(&root, i))?,
        "borya:install" => addon(&|i| BORYA.install(&root, i), &|i| BORYA.status(&root, i))?,
        "borya:remove" => addon(&|i| BORYA.remove(&root, i), &|i| BORYA.status(&root, i))?,
        "modswitch:status" => addon(&nothing, &|i| MOD_SWITCH.status(&root, i))?,
        "modswitch:install" => addon(&|i| MOD_SWITCH.install(&root, i), &|i| MOD_SWITCH.status(&root, i))?,
        "modswitch:remove" => addon(&|i| MOD_SWITCH.remove(&root, i), &|i| MOD_SWITCH.status(&root, i))?,
        "share:scan" => json!({ "scan": shared::scan(&root) }),
        "share:run" => shared::share(&root),
        "drop:files" => dropped(core, arr(&json!({ "p": arg(0) }), "p"))?,

        /* ---------- игра с друзьями ---------- */
        "servers:set" => { let i = inst()?; let l = servers::clean(arg(1))?; json!({ "instances": store.patch_instance(st(&i, "id"), json!({ "servers": l }))? }) }
        "servers:ping" => json!({ "status": servers::ping(text(0))? }),
        "servers:network" => servers::network(core.session.lan()),
        "friends:share" => friends::share(store, id()?)?,
        "friends:preview" => friends::preview(store, text(0))?,
        "friends:join" => {
            let p = friends::preview(store, text(0))?;
            let s = core.session.state();
            if s["busy"] == true && p["instanceId"].is_string() && s["instanceId"] == p["instanceId"] { bail!("Сначала закройте игру") }
            let r = friends::join(store, text(0), packs_progress())?;
            if r["updated"] == false { auto_skin_mod(core, r["instance"].clone()) }
            r
        }

        /* ---------- миры ---------- */
        "worlds:list" => json!({ "worlds": backups::worlds(&root, id()?)?, "backups": backups::list(&root, id()?)? }),
        "worlds:backup" => json!({ "file": backups::create(&root, id()?, text(1), keep())? }),
        "worlds:restore" => {
            if core.session.is_running(Some(id()?)) { bail!("Закройте игру: мир сейчас может быть открыт") }
            json!({ "world": backups::restore(&root, id()?, text(1))? })
        }
        "worlds:deleteBackup" => backups::remove(&root, id()?, text(1)).map(removed)?,

        /* ---------- готовые сборки ---------- */
        "packs:import" => { let Some(f) = core.ui.pick_pack() else { bail!("Отменено") }; import(core, packs::open(&f)?, &stem(&f), Value::Null)? }
        "houseguide:open" => {
            addons::open_workshop(&root, text(0))?;
            json!({ "started": true })
        }
        "packs:author" => {
            let (bytes, icon) = addons::author_pack(text(0))?;
            if !text(1).is_empty() {
                let i = store.instance(valid_id(text(1))?)?;
                let check = || -> Res<()> {
                    if core.session.state()["busy"] == true { bail!("Сначала закройте игру") }
                    if text(0) != "SleepFX" || store.instance(text(1))?["name"] != "SleepFX" || i["mc"] != "1.21.1" || i["loader"] != "fabric" { bail!("Для обновления нужна сборка SleepFX на Fabric 1.21.1") }
                    Ok(())
                };
                check()?;
                let mut r = addons::update_sleepfx(&mods::inst_dir(&root, text(1))?, &check, packs_progress())?;
                r["instance"] = i;
                return Ok(r);
            }
            if store.list(INSTANCES).iter().any(|i| i["name"] == text(0)) { bail!("Эта сборка уже установлена") }
            import(core, packs::bundled(bytes)?, text(0), json!({ "name": text(0), "icon": icon, "favorite": true }))?
        }
        "packs:install" => { let f = packs::fetch(&root, text(0))?; import(core, packs::open(&f)?, "Сборка", Value::Null)? }
        "packs:export" => {
            let i = inst()?;
            let Some(out) = core.ui.save_pack(st(&i, "name")) else { bail!("Отменено") };
            packs_progress()(json!({ "percent": 0, "stage": "Экспорт сборки", "speed": 0, "files": 0, "filesDone": 0, "bytesLeft": 0 }));
            let mut r = packs::export(&root, &i, arg(1), &out)?;
            r["path"] = json!(out);
            r
        }

        /* ---------- скины и аккаунты ---------- */
        "skins:list" => store.list(SKINS).into(),
        "skins:add" => {
            skins::parse(text(1))?;
            let name = cut(crate::re!(r"(?i)\.png$").replace(text(0), "").trim(), 24);
            let skin = json!({ "id": uuid(), "name": if name.is_empty() { "Скин".into() } else { name }, "data": text(1), "slim": arg(2) == true });
            let list = store.update(SKINS, |l| { l.push(skin.clone()); let extra = l.len().saturating_sub(60); l.drain(..extra); Ok(()) })?;
            json!({ "skin": skin, "list": list })
        }
        "skins:delete" => {
            store.update(crate::store::ACCOUNTS, |l| { for a in l.iter_mut().filter(|a| a["skinId"] == text(0)) { a["skinId"] = Value::Null } Ok(()) })?;
            if store.settings()["skinId"] == text(0) { store.patch_settings(json!({ "skinId": null }))?; }
            store.update(SKINS, |l| { l.retain(|s| s["id"] != text(0)); Ok(()) })?.into()
        }
        "skins:rename" => { let n = cut(text(1).trim(), 24); edit_skin(core, text(0), |s| if !n.is_empty() { s["name"] = n.as_str().into() })? }
        "skins:model" => edit_skin(core, text(0), |s| s["slim"] = (arg(1) == true).into())?,
        "skins:fetch" => skins::by_nick(text(0))?,
        "acc:list" => accounts::public(store),
        "acc:addOffline" => accounts::add_offline(store, text(0))?,
        "acc:setActive" => accounts::set_active(store, text(0))?,
        "acc:remove" => core.accounts.remove(store, text(0))?,
        "acc:setSkin" => accounts::set_skin(store, text(0), arg(1).clone())?,
        "acc:checkClient" => { auth::check_client(text(0).trim())?; json!({}) }
        "acc:msCancel" => { core.accounts.cancel_login(); true.into() }
        "acc:msLogin" => {
            let (url, login) = core.accounts.start_login(store)?;
            let c = core.clone();
            std::thread::spawn(move || {
                let r = c.accounts.finish_login(&c.store, login);
                let done = match &r { Ok(l) => json!({ "ok": true, "active": l["active"], "list": l["list"] }), Err(e) => json!({ "ok": false, "error": e.to_string() }) };
                c.ui.emit("auth:done", done);
                if r.is_ok() { c.ui.show() } // после входа возвращаем игрока из браузера в лаунчер
            });
            json!({ "url": url })
        }

        /* ---------- скриншоты ---------- */
        "shots:list" => shots::list(&root).into(),
        "shots:thumb" => {
            let p = shots::resolve(&root, text(0), text(1))?;
            if let Some(t) = core.thumbs.lock().unwrap().iter().find(|t| t.0 == p) { return Ok(t.1.clone().into()) }
            let Some(t) = shots::thumb(&p) else { return Ok(Value::Null) };
            let mut all = core.thumbs.lock().unwrap();
            all.push_back((p, t.clone()));
            if all.len() > 300 { all.pop_front(); }
            t.into()
        }
        "shots:full" => json!({ "src": shots::full(&root, text(0), text(1))? }),
        "shots:delete" => { shots::remove(&root, text(0), text(1))?; let p = shots::resolve(&root, text(0), text(1))?; core.thumbs.lock().unwrap().retain(|t| t.0 != p); removed(()) }
        "shots:reveal" => { util::reveal(&shots::resolve(&root, text(0), text(1))?); true.into() }

        /* ---------- ИИ ---------- */
        "ai:get" => ai_public(core),
        "ai:set" => {
            let mut a = store.ai();
            let get = |k: &str| arg(0)[k].as_str().map(str::trim);
            if let Some(b) = get("baseUrl") { let b = b.trim_end_matches('/'); if !b.is_empty() { ai::check_base(b)?; } a["baseUrl"] = b.into() }
            if let Some(m) = get("model") { a["model"] = cut(m, 120).into() }
            if let Some(p) = get("proxy") { ai::parse_proxy(p)?; a["proxy"] = secret::seal(p)?.into() }
            if let Some(k) = get("key") { a["key"] = secret::seal(k)?.into() }
            store.set_ai(&a)?;
            json!({ "settings": ai_public(core) })
        }
        "ai:test" => json!({ "reply": cut(&ai::chat(&ai_config(core), json!([{ "role": "user", "content": "Ответь одним словом: готов" }]))?, 80) }),
        "ai:diagnose" => {
            let i = inst()?;
            let log = crash::collect(&mods::inst_dir(&root, id()?)?, 0);
            if log.trim().is_empty() { bail!("Нет лога или отчёта о краше для этой сборки") }
            json!({ "plan": ai::diagnose(&ai_config(core), &log, &ai_context(core, &i)?)? })
        }
        "ai:apply" => ai_apply(core, &inst()?, arg(1))?,
        _ => bail!("Неизвестная команда: {channel}"),
    })
}

fn stem(p: &Path) -> String { p.file_stem().unwrap_or_default().to_string_lossy().into_owned() }
/// Даёт интерфейсу получить ответ, затем закрывает лаунчер.
fn quit_soon(core: &Arc<Core>) { let c = core.clone(); std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(300)); c.ui.quit() }); }
/// Сбой (нет сети, нет версии мода) не мешает создать сборку.
fn auto_skin_mod(core: &Arc<Core>, inst: Value) {
    if !core.store.flag("autoSkinMod") || st(&inst, "loader") == "vanilla" { return }
    let c = core.clone();
    std::thread::spawn(move || { let _ = skin::install(&c.store.game_root(), &inst); });
}
fn edit_skin(core: &Core, id: &str, f: impl Fn(&mut Value)) -> Res<Value> { Ok(core.store.update(SKINS, |l| { for s in l.iter_mut().filter(|s| s["id"] == id) { f(s) } Ok(()) })?.into()) }
fn targets(core: &Core) -> Vec<(String, String)> {
    let s = core.store.settings();
    let mut t = instances::targets(&core.store.list(INSTANCES));
    if let Some(v) = s["selectedVersion"].as_str() { t.push((v.into(), st(&s, "selectedLoader").into())) }
    t
}

/// Создаёт сборку из описания и ставит файлы. Недоустановленная папка не остаётся.
fn import(core: &Arc<Core>, pack: Pack, fallback: &str, extra: Value) -> Res<Value> {
    let name = if pack.name.trim().is_empty() { fallback } else { &pack.name };
    let mut draft = json!({ "name": name, "mc": pack.mc, "loader": pack.loader, "loaderVersion": pack.loader_version });
    for (k, v) in extra.as_object().into_iter().flatten() { draft[k] = v.clone() }
    let inst = instances::normalize(&draft, None)?;
    let dir = mods::inst_dir(&core.store.game_root(), st(&inst, "id"))?;
    let mut r = match packs::apply(pack, &dir, Box::new(|v| core.ui.emit("packs:progress", v)), &Cancel::default()) { Ok(r) => r, Err(e) => { let _ = util::remove(&dir); return Err(e) } };
    core.store.update(INSTANCES, |l| { l.push(inst.clone()); Ok(()) })?;
    auto_skin_mod(core, inst.clone());
    r["instance"] = inst;
    Ok(r)
}

/// Файлы, брошенные в окно: .jar — в моды выбранной сборки, .mrpack и .zip — установка сборки.
fn dropped(core: &Arc<Core>, paths: &[Value]) -> Res<Value> {
    let (mut added, mut imported, mut skipped) = (vec![], vec![], vec![]);
    for p in paths.iter().filter_map(Value::as_str).take(40).map(Path::new) {
        let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let low = name.to_lowercase();
        if !p.is_absolute() || !p.is_file() { skipped.push(name) }
        else if low.ends_with(".jar") {
            let i = core.store.find(INSTANCES, st(&core.store.settings(), "selectedInstance")).filter(|i| st(i, "loader") != "vanilla");
            let Some(i) = i else { bail!("Чтобы добавить мод, выберите сборку с загрузчиком (Fabric, Forge, NeoForge или Quilt)") };
            let dir = mods::mods_dir(&core.store.game_root(), st(&i, "id"))?;
            fs::create_dir_all(&dir)?;
            if dir.join(&name) != p { fs::copy(p, dir.join(&name))?; }
            added.push(name);
        } else if low.ends_with(".mrpack") || low.ends_with(".zip") {
            match packs::open(p).and_then(|k| import(core, k, &stem(p), Value::Null)) { Ok(r) => imported.push(st(&r["instance"], "name").to_string()), Err(_) => skipped.push(name) }
        } else { skipped.push(name) }
    }
    Ok(json!({ "mods": added, "imported": imported, "skipped": skipped }))
}

/// Ключ наружу не отдаётся, пароль прокси скрыт.
fn ai_public(core: &Core) -> Value {
    let a = core.store.ai();
    json!({ "baseUrl": a["baseUrl"], "model": a["model"], "proxy": ai::mask_proxy(&secret::unseal(st(&a, "proxy"))), "keySet": !secret::unseal(st(&a, "key")).is_empty() })
}
fn ai_config(core: &Core) -> ai::Config {
    let a = core.store.ai();
    ai::Config { base: st(&a, "baseUrl").into(), model: st(&a, "model").into(), key: secret::unseal(st(&a, "key")), proxy: secret::unseal(st(&a, "proxy")) }
}
fn ai_context(core: &Core, i: &Value) -> Res<ai::Context> {
    let root = core.store.game_root();
    let cfg = mods::inst_dir(&root, st(i, "id"))?.join("config");
    Ok(ai::Context {
        mods: mods::files(&root, st(i, "id")).into_iter().filter(|f| !f.ends_with(".disabled")).collect(), configs: ls(&cfg).into_iter().filter(|f| cfg.join(f).is_file()).collect(),
        total_mb: memory().0 >> 20, ram_mb: i["ramMb"].as_u64(), mc: st(i, "mc").into(), loader: st(i, "loader").into(),
        nick: accounts::active(&core.store).map(|a| st(&a, "name").to_string()).unwrap_or_default(),
    })
}
/// Выполняет действия, выбранные игроком. Проверяются ещё раз: интерфейсу не доверяем.
fn ai_apply(core: &Arc<Core>, i: &Value, actions: &Value) -> Res<Value> {
    let (root, id) = (core.store.game_root(), st(i, "id"));
    let plan = ai::validate(&json!({ "actions": actions }), &ai_context(core, i)?);
    let (mut done, mut failed) = (vec![], vec![]);
    let patch = |v: Value| core.store.patch_instance(id, v).map(|_| ());
    for a in arr(&plan, "actions") {
        let file = st(a, "file");
        let (r, text) = match st(a, "type") {
            "disable_mod" => (mods::toggle(&root, id, file).map(|_| ()), format!("Мод {file} отключён")),
            "set_ram" => (patch(json!({ "ramMb": a["mb"] })), format!("Память сборки: {} МБ", a["mb"])),
            "auto_java" => (patch(json!({ "javaPath": null })), "Java выбирается автоматически".into()),
            "reset_jvm_args" => (patch(json!({ "jvmArgs": null })), "Свои JVM-аргументы убраны".into()),
            "remove_config" => { let f = mods::inst_dir(&root, id)?.join("config").join(file); (fs::rename(&f, f.with_file_name(format!("{file}.bak-{}", now_ms()))).map_err(Into::into), format!("Конфиг {file} убран (копия .bak)")) }
            _ => (session::repair(core, &json!({ "instanceId": id, "versionId": i["mc"], "loader": i["loader"], "loaderVersion": i["loaderVersion"] })), "Файлы игры проверены".into()),
        };
        match r { Ok(()) => done.push(text), Err(e) => failed.push(format!("{}: {e}", st(a, "type"))) }
    }
    if plan["rejected"] != 0 { failed.push(format!("Отклонено лаунчером: {}", plan["rejected"])) }
    Ok(json!({ "done": done, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::test_core;

    fn ok(c: &Arc<Core>, ch: &str, a: Value) -> Value { let r = handle(c, ch, a.as_array().unwrap()).unwrap(); assert_ne!(r["ok"], false, "{ch}: {r}"); r }

    /// Контракт общий с версией на Electron: новый канал там не должен остаться без ответа здесь, а форма ошибки обязана совпадать.
    #[test]
    fn every_channel_is_ported() {
        let ts = include_str!("../../next/src/shared/ipc.ts");
        let me = include_str!("ipc.rs").split("#[cfg(test)]").next().unwrap();
        let names: Vec<(&str, bool)> = regex::Regex::new(r"(?m)^\s+'([a-z]+:\w+)': \{ args: .*result: (Result<)?").unwrap().captures_iter(ts).map(|c| (c.get(1).unwrap().as_str(), c.get(2).is_some())).collect();
        assert!(names.len() > 75, "{}", names.len());
        for (n, wrapped) in names {
            assert!(me.contains(&format!("\"{n}\" =>")), "канал {n} не перенесён");
            assert_eq!(!PLAIN.contains(&n), wrapped, "{n}: другая форма ошибки");
        }
    }
    #[test]
    fn instance_life() {
        let (c, _) = test_core("ipc");
        let l = ok(&c, "inst:save", json!([{ "name": "А", "mc": "1.21.1", "loader": "fabric" }]));
        let id = st(&l[0], "id").to_string();
        assert_eq!(ok(&c, "inst:save", json!([{ "id": id, "ramMb": 4096 }]))[0]["name"], "А");
        assert!(handle(&c, "inst:save", &[json!({ "id": "нет" })]).is_err());
        assert_eq!(ok(&c, "gfx:apply", json!([id, "low"]))["instances"][0]["gfx"], "low");
        assert_eq!(ok(&c, "inst:duplicate", json!([id])).as_array().unwrap().len(), 2);
        assert_eq!(handle(&c, "mods:list", &[json!("../..")]).unwrap()["ok"], false);
        assert_eq!(ok(&c, "ai:apply", json!([id, [{ "type": "set_ram", "mb": 2048 }, { "type": "auto_java" }, { "type": "format_c" }]]))["done"].as_array().unwrap().len(), 2);
        assert_eq!(c.store.instance(&id).unwrap()["ramMb"], 2048);
        assert_eq!(ok(&c, "inst:delete", json!([id, true])).as_array().unwrap().len(), 1);
        assert!(!c.store.game_root().join("instances").join(&id).exists());
        fs::remove_dir_all(c.store.dir()).unwrap();
    }
    #[test]
    fn dropped_jar_goes_to_selected() {
        let (c, _) = test_core("drop");
        let jar = c.store.dir().join("m.jar");
        fs::write(&jar, "x").unwrap();
        assert_eq!(handle(&c, "drop:files", &[json!([jar])]).unwrap()["ok"], false);
        let id = st(&ok(&c, "inst:save", json!([{ "name": "А", "mc": "1.21.1", "loader": "fabric" }]))[0], "id").to_string();
        ok(&c, "settings:set", json!([{ "selectedInstance": id }]));
        let r = ok(&c, "drop:files", json!([[jar, "relative.jar", "C:\\нет.jar"]]));
        assert_eq!((r["mods"].as_array().unwrap().len(), r["skipped"].as_array().unwrap().len()), (1, 2));
        assert!(mods::mods_dir(&c.store.game_root(), &id).unwrap().join("m.jar").exists());
        fs::remove_dir_all(c.store.dir()).unwrap();
    }
    #[test]
    fn skins_and_ai_settings() {
        let (c, _) = test_core("skins-ai");
        let s = ok(&c, "skins:add", json!(["a.png", skins::sample(64, 64), false]));
        let id = st(&s["skin"], "id");
        assert_eq!(s["skin"]["name"], "a");
        assert_eq!(ok(&c, "skins:rename", json!([id, " Б "]))[0]["name"], "Б");
        assert_eq!(ok(&c, "skins:model", json!([id, true]))[0]["slim"], true);
        assert!(ok(&c, "skins:delete", json!([id])).as_array().unwrap().is_empty());
        let r = ok(&c, "ai:set", json!([{ "key": "sk-secret", "proxy": "http://u:pw@h:1", "model": "m" }]));
        assert_eq!(r["settings"], json!({ "baseUrl": "https://openrouter.ai/api/v1", "model": "m", "proxy": "http://u:***@h:1", "keySet": true }));
        assert!(!fs::read_to_string(c.store.dir().join("ai.json")).unwrap().contains("sk-secret"));
        assert_eq!(handle(&c, "ai:set", &[json!({ "baseUrl": "http://evil.example" })]).unwrap()["ok"], false);
        assert_eq!(ok(&c, "ai:set", json!([{ "key": "" }]))["settings"]["keySet"], false);
        fs::remove_dir_all(c.store.dir()).unwrap();
    }
}
