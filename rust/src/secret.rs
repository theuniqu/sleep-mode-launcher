//! Токены и ключи шифруются средствами Windows (DPAPI): прочитать их может только этот пользователь на этом компьютере.
use crate::{bail, error::Res};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB}};

fn run(data: &[u8], protect: bool) -> Option<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let n = std::ptr::null();
    // SAFETY: input указывает на живой срез, Windows его не меняет; out заполняет Windows, память ниже копируется и освобождается
    unsafe {
        let ok = if protect { CryptProtectData(&input, n, std::ptr::null(), n as _, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) }
            else { CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), n as _, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 || out.pbData.is_null() { return None }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        Some(v)
    }
}

pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> { run(data, false) }
#[cfg(test)]
pub fn protect(data: &[u8]) -> Option<Vec<u8>> { run(data, true) }

/// Не получилось зашифровать — ошибка: открытым текстом секреты не сохраняются.
pub fn seal(s: &str) -> Res<String> {
    if s.is_empty() { return Ok(String::new()) }
    match run(s.as_bytes(), true) { Some(b) => Ok(format!("dpapi:{}", B64.encode(b))), None => bail!("Windows не смогла зашифровать данные входа") }
}
/// Пустая строка, если секрета нет или он от другого пользователя.
pub fn unseal(s: &str) -> String {
    s.strip_prefix("dpapi:").and_then(|x| B64.decode(x).ok()).and_then(|b| run(&b, false)).and_then(|b| String::from_utf8(b).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let s = seal("секрет-123").unwrap();
        assert!(s.starts_with("dpapi:") && !s.contains("123"));
        assert_eq!(unseal(&s), "секрет-123");
        assert_eq!((seal("").unwrap(), unseal(""), unseal("dpapi:AAAA"), unseal("raw:MTIz")), (String::new(), String::new(), String::new(), String::new()));
    }
}
