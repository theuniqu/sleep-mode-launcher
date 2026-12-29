//! Полное удаление: программа (её штатным удалением) и все данные. Файлы убирает скрытый скрипт уже после выхода лаунчера.
use crate::{error::Res, util::hidden};
use std::{fs, path::{Path, PathBuf}};

/// Что лаунчер создаёт в папке игры. Если папка своя (например, общая), удаляется только это, а сама папка — лишь пустой.
const GAME_ITEMS: [&str; 7] = ["instances", "versions", "libraries", "assets", "runtimes", "cache", "last-crash.txt"];

fn script(pid: u32, uninstaller: Option<&Path>, data: &Path, game: Option<&Path>, old: Option<&Path>) -> String {
    let q = |p: &Path| format!("\"{}\"", p.display().to_string().replace('%', "%%"));
    let rd = |p: &Path| format!("if exist {0} rmdir /s /q {0}", q(p));
    let sys = |exe: &str| format!("\"%SystemRoot%\\System32\\{exe}\""); // полный путь: в PATH может оказаться чужой find.exe
    let mut l = vec!["@echo off".into(), "chcp 65001 >nul".into(), "set n=0".into(), ":wait".into(), // ждём выхода лаунчера, до ~30 с
        format!("{} /fi \"PID eq {pid}\" /nh 2>nul | {} \"{pid}\" >nul", sys("tasklist.exe"), sys("find.exe")),
        format!("if not errorlevel 1 if %n% lss 30 (set /a n+=1 & {} 127.0.0.1 -n 2 >nul & goto wait)", sys("ping.exe"))];
    if let Some(u) = uninstaller { l.push(format!("if exist {0} start \"\" /wait {0} /S", q(u))) }
    if let Some(g) = game {
        for it in GAME_ITEMS { let p = g.join(it); l.push(if it.contains('.') { format!("del /f /q {} 2>nul", q(&p)) } else { rd(&p) }) }
        l.push(format!("rmdir {} 2>nul", q(g)));
    }
    l.push(rd(data));
    if let Some(o) = old { l.push(rd(o)) }
    l.push("(goto) 2>nul & del /f /q \"%~f0\"".into());
    l.join("\r\n") + "\r\n"
}

/// `old` — данные версии на Electron, если программа уже заменена. Запускает скрипт; лаунчер после этого нужно закрыть.
pub fn start(data: &Path, custom_game: Option<PathBuf>, old: Option<PathBuf>) -> Res<()> {
    let exe = std::env::current_exe()?;
    let un = exe.with_file_name("uninstall.exe");
    let file = std::env::temp_dir().join(format!("sleepmode-rust-uninstall-{}.cmd", std::process::id()));
    fs::write(&file, script(std::process::id(), un.exists().then_some(un.as_path()), data, custom_game.as_deref(), old.as_deref()))?;
    hidden("cmd.exe").arg("/c").arg(&file).current_dir(std::env::temp_dir()).spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Скрипт выполняется по-настоящему, но только во временной папке теста.
    #[test]
    fn removes_own_files_only() {
        let r = crate::util::temp("uninstall-тест");
        let (data, game, old) = (r.join("data"), r.join("game 100%"), r.join("old"));
        for d in [old.join("game"), data.join("x"), game.join("instances/a"), game.join("Мои фото")] { fs::create_dir_all(d).unwrap() }
        fs::write(game.join("last-crash.txt"), "").unwrap();
        let mut dead = hidden("cmd.exe").args(["/c", "exit"]).spawn().unwrap();
        dead.wait().unwrap();
        let f = r.join("u.cmd");
        fs::write(&f, script(dead.id(), None, &data, Some(&game), Some(&old))).unwrap();
        hidden("cmd.exe").arg("/c").arg(&f).current_dir(&r).status().unwrap();
        assert!(!data.exists() && !old.exists() && !game.join("instances").exists() && !game.join("last-crash.txt").exists() && !f.exists());
        assert!(game.join("Мои фото").exists());
        fs::remove_dir_all(r).unwrap();
    }
}
