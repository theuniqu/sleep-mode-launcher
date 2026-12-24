//! Скриншоты игры: список по всем сборкам, безопасные пути, миниатюры.
use crate::{bail, error::Res, re, util::{self, ls, mtime_ms, safe_name, valid_id}};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}};

fn is_image(n: &str) -> bool { re!(r"(?i)\.(png|jpe?g)$").is_match(n) }

/// Новые первыми, включая оставшиеся от удалённых сборок.
pub fn list(root: &Path) -> Vec<Value> {
    let base = root.join("instances");
    let mut out = vec![];
    for id in ls(&base).into_iter().filter(|i| valid_id(i).is_ok()) {
        let dir = base.join(&id).join("screenshots");
        for f in ls(&dir).into_iter().filter(|n| is_image(n)) {
            if let Ok(m) = fs::metadata(dir.join(&f)) { if m.is_file() { out.push(json!({ "instanceId": id, "file": f, "time": mtime_ms(&m), "size": m.len() })) } }
        }
    }
    out.sort_by_key(|x| std::cmp::Reverse(x["time"].as_u64()));
    out
}
/// Только картинка внутри папки screenshots сборки.
pub fn resolve(root: &Path, id: &str, file: &str) -> Res<PathBuf> {
    if !is_image(file) { bail!("Недопустимое имя файла") }
    Ok(root.join("instances").join(valid_id(id)?).join("screenshots").join(safe_name(file)?))
}
fn data_url(mime: &str, b: &[u8]) -> String { format!("data:{mime};base64,{}", B64.encode(b)) }

pub fn full(root: &Path, id: &str, file: &str) -> Res<String> {
    Ok(data_url(if file.to_lowercase().ends_with(".png") { "image/png" } else { "image/jpeg" }, &fs::read(resolve(root, id, file)?)?))
}
/// Миниатюра шириной 420 px; None — картинка не читается.
pub fn thumb(p: &Path) -> Option<String> {
    let img = image::ImageReader::open(p).ok()?.with_guessed_format().ok()?.decode().ok()?;
    let mut out = std::io::Cursor::new(vec![]);
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82).encode_image(&img.thumbnail(420, 4096).to_rgb8()).ok()?;
    Some(data_url("image/jpeg", out.get_ref()))
}
pub fn remove(root: &Path, id: &str, file: &str) -> Res<()> { util::remove(&resolve(root, id, file)?) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_thumb_remove() {
        let r = util::temp("shots");
        let d = r.join("instances/a/screenshots");
        fs::create_dir_all(&d).unwrap();
        image::RgbImage::from_pixel(840, 400, image::Rgb([9, 9, 9])).save(d.join("s.png")).unwrap();
        fs::write(d.join("notes.txt"), "").unwrap();
        assert_eq!(list(&r).len(), 1);
        assert!(thumb(&d.join("s.png")).unwrap().starts_with("data:image/jpeg;base64,"));
        assert!(thumb(&d.join("notes.txt")).is_none());
        for (i, f) in [("a", "../x.png"), ("..", "s.png"), ("a", "notes.txt")] { assert!(resolve(&r, i, f).is_err()) }
        remove(&r, "a", "s.png").unwrap();
        assert!(list(&r).is_empty());
        fs::remove_dir_all(r).unwrap();
    }
}
