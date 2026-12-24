//! Единая ошибка движка. Отмена, отказ сервера и отсутствие связи различаются: от этого зависит, что делать дальше.
use std::fmt;

#[derive(Debug, Clone)]
pub enum Error {
    /// Пользователь нажал «Отмена».
    Abort,
    /// Сервер ответил ошибкой.
    Http(u16, String),
    /// До сервера не достучались.
    Net(String),
    Msg(String),
}

pub type Res<T> = Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::Abort => f.write_str("Отменено"),
            Error::Http(code, host) => write!(f, "{host} ответил ошибкой {code}"),
            Error::Net(what) => write!(f, "Нет связи: {what}"),
            Error::Msg(m) => f.write_str(m),
        }
    }
}

impl From<&str> for Error { fn from(s: &str) -> Self { Error::Msg(s.into()) } }
impl From<String> for Error { fn from(s: String) -> Self { Error::Msg(s) } }
impl From<std::io::Error> for Error { fn from(e: std::io::Error) -> Self { Error::Msg(format!("Ошибка файла: {e}")) } }
impl From<serde_json::Error> for Error { fn from(e: serde_json::Error) -> Self { Error::Msg(format!("Повреждённые данные: {e}")) } }
impl From<zip::result::ZipError> for Error { fn from(e: zip::result::ZipError) -> Self { Error::Msg(format!("Архив не читается: {e}")) } }

/// Выйти с понятным сообщением.
#[macro_export]
macro_rules! bail { ($($t:tt)*) => { return Err($crate::error::Error::Msg(format!($($t)*))) } }
