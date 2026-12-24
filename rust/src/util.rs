//! Мелочи, нужные всем модулям: время, безопасные имена, атомарная запись, вызовы Windows.
use crate::{bail, error::Res};
use serde_json::Value;
use std::{ffi::OsStr, fs, os::windows::ffi::OsStrExt, os::windows::process::CommandExt, path::{Component, Path, PathBuf}, process::Command, time::{SystemTime, UNIX_EPOCH}};

/// Регулярное выражение, которое собирается один раз.
#[macro_export]
macro_rules! re {
    ($s:expr) => {{
        static R: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new($s).expect("regex"));
        &*R
    }};
}

pub fn now_ms() -> u64 { ms(SystemTime::now()) }
fn ms(t: SystemTime) -> u64 { t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }
pub fn mtime_ms(m: &fs::Metadata) -> u64 { m.modified().map(ms).unwrap_or(0) }

/// Строковое поле JSON; нет поля — пустая строка.
pub fn st<'a>(v: &'a Value, key: &str) -> &'a str { v[key].as_str().unwrap_or("") }
pub fn arr<'a>(v: &'a Value, key: &str) -> &'a [Value] { v[key].as_array().map(Vec::as_slice).unwrap_or(&[]) }

pub fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("генератор случайных чисел Windows недоступен");
    b
}
pub fn uuid() -> String {
    let mut b = random::<16>();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    dashed(&b)
}
pub fn dashed(b: &[u8; 16]) -> String {
    let x = hex(b);
    format!("{}-{}-{}-{}-{}", &x[..8], &x[8..12], &x[12..16], &x[16..20], &x[20..])
}
pub fn short_id() -> String { hex(&random::<4>()) }

pub fn cut(s: &str, max: usize) -> String { s.chars().take(max).collect() }

/// Идентификатор сборки — часть пути, поэтому только буквы, цифры, «_» и «-».
pub fn valid_id(id: &str) -> Res<&str> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') { bail!("Недопустимый идентификатор") }
    Ok(id)
}
/// Имя одного файла, без папок и служебных символов.
pub fn safe_name(n: &str) -> Res<&str> {
    if n.is_empty() || n == "." || n == ".." || n.chars().any(|c| c.is_control() || "\\/:*?\"<>|".contains(c)) { bail!("Недопустимое имя файла: {n}") }
    Ok(n)
}
/// Путь из архива или чужого списка: только внутрь папки, без «..», дисков и абсолютных путей.
pub fn inside(base: &Path, rel: &str) -> Res<PathBuf> {
    let p = Path::new(rel);
    let ok = !rel.is_empty() && !rel.contains(':') && !rel.contains('\0')
        && p.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if !ok { bail!("Недопустимый путь в сборке: {rel}") }
    Ok(base.join(p))
}

/// Запись через временный файл: сбой посередине не портит старые данные.
pub fn write_atomic(file: &Path, data: &[u8]) -> Res<()> {
    if let Some(d) = file.parent() { fs::create_dir_all(d)? }
    let tmp = file.with_extension(format!("{}.tmp", short_id()));
    if let Err(e) = fs::write(&tmp, data).and_then(|_| fs::rename(&tmp, file)) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}
pub fn read_json(file: &Path) -> Option<Value> { serde_json::from_slice(&fs::read(file).ok()?).ok() }

/// Имена файлов в папке; нет папки — пусто.
pub fn ls(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    v.sort();
    v
}
/// Удаляет файл или папку; отсутствие — не ошибка.
pub fn remove(p: &Path) -> Res<()> {
    let r = match fs::symlink_metadata(p) {
        Err(_) => return Ok(()),
        Ok(m) if m.is_dir() => {
            let mut r = fs::remove_dir_all(p);
            for _ in 0..4 { // антивирус или индексатор могли на миг занять файл
                if r.is_ok() || !p.exists() { return Ok(()) }
                std::thread::sleep(std::time::Duration::from_millis(200));
                r = fs::remove_dir_all(p);
            }
            r
        }
        Ok(_) => fs::remove_file(p),
    };
    Ok(r?)
}

/// Команда без чёрного окна консоли.
pub fn hidden(program: impl AsRef<OsStr>) -> Command {
    let mut c = Command::new(program);
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    c
}

pub fn wide(s: impl AsRef<OsStr>) -> Vec<u16> { s.as_ref().encode_wide().chain([0]).collect() }

/// Открывает папку или страницу программой по умолчанию.
fn shell_open(what: &OsStr) {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let (verb, target) = (wide("open"), wide(what));
    // SAFETY: обе строки завершены нулём и живут до конца вызова
    unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
}
/// В браузер уходят только https-ссылки: иначе страница могла бы запустить программу.
pub fn open_url(u: &str) { if url::Url::parse(u).is_ok_and(|x| x.scheme() == "https") { shell_open(OsStr::new(u)) } }
pub fn open_dir(p: &Path) { if p.is_dir() { shell_open(p.as_os_str()) } }
pub fn reveal(p: &Path) {
    if p.is_file() { let _ = Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", p.display())).spawn(); }
}

/// Местное время для имён копий: 20261224-031500.
pub fn stamp() -> String {
    use windows_sys::Win32::{Foundation::SYSTEMTIME, System::SystemInformation::GetLocalTime};
    // SAFETY: структура из одних чисел, функция только заполняет её
    let t = unsafe { let mut t: SYSTEMTIME = std::mem::zeroed(); GetLocalTime(&mut t); t };
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

/// Свободное место на диске, где лежит папка.
pub fn free_space(dir: &Path) -> Option<u64> {
    let (d, mut free) = (wide(dir), 0u64);
    // SAFETY: путь завершён нулём, указатель на free действителен
    let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(d.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}

/// (всего, свободно) байт оперативной памяти.
pub fn memory() -> (u64, u64) {
    let mut s = sysinfo::System::new();
    s.refresh_memory();
    (s.total_memory(), s.available_memory())
}
pub fn cores() -> usize { std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4) }

#[cfg(test)]
pub fn temp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sml-rust-{name}-{}", short_id()));
    fs::create_dir_all(&d).unwrap();
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_paths_stay_inside() {
        let b = Path::new("C:/x");
        for bad in ["../a", "a/../../b", "/etc/a", "C:/a", "\\\\srv\\a", "a:b", ""] { assert!(inside(b, bad).is_err(), "{bad}") }
        assert!(inside(b, "config/a.toml").is_ok());
        assert!(inside(b, "./level.dat").is_ok());
    }
    #[test]
    fn ids_and_names() {
        assert!(valid_id("ab-1_c").is_ok());
        for bad in ["", "a/b", "..", "я"] { assert!(valid_id(bad).is_err()) }
        assert!(safe_name("мод 1.jar").is_ok());
        for bad in ["..", "a\\b", "a/b", "a:b"] { assert!(safe_name(bad).is_err()) }
    }
    #[test]
    fn reads_disk_and_memory() {
        assert!(free_space(&std::env::temp_dir()).unwrap() > 0);
        assert!(memory().0 > 0);
        assert_eq!(stamp().len(), 15);
        assert_eq!(uuid().len(), 36);
    }
}
