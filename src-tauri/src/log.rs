//! ログとクラッシュの記録。検索した言葉・API キー・エラーの本文は書かない。書けるのは決めた名前だけ。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BYTES: u64 = 1_000_000;
static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn start(dir: &Path) {
    let _ = fs::create_dir_all(dir);
    let _ = DIR.set(dir.to_path_buf());
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current().name().unwrap_or("?").to_string();
        let place = info.location().map(ToString::to_string).unwrap_or_default();
        append(
            "crash.log",
            &format!(
                "panic thread={thread} at={place}\n{}",
                std::backtrace::Backtrace::force_capture()
            ),
        );
        previous(info);
    }));
}

pub fn event(name: &'static str) {
    append("app.log", name);
}

pub fn failure(name: &'static str, kind: impl std::fmt::Debug) {
    append("app.log", &format!("{name} failed: {kind:?}"));
}

fn append(file: &str, line: &str) {
    let Some(dir) = DIR.get() else { return };
    let path = dir.join(file);
    if fs::metadata(&path).is_ok_and(|m| m.len() > MAX_BYTES) {
        let _ = fs::rename(&path, dir.join(format!("{file}.old")));
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{now} v{} {line}", env!("CARGO_PKG_VERSION"));
    }
}
