use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const COMMANDS: &[&str] = &[
    "init",
    "show_window",
    "hide_window",
    "search",
    "search_meaning",
    "copy",
    "save_settings",
    "pause_shortcut",
    "save_key",
    "remove_key",
    "test_key",
    "add_history",
    "remove_history",
    "clear",
    "apply_update",
    "open_link",
];

fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

fn main() {
    for path in [
        "src",
        "core/src",
        "icons",
        "Cargo.lock",
        "../data",
        "../src",
        "../package.json",
        "../.git/index",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let built_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let commit = git(&["rev-parse", "--short=7", "HEAD"]).unwrap_or_default();
    let dirty = git(&["status", "--porcelain"]).is_none_or(|s| !s.is_empty());
    println!("cargo:rustc-env=BUILD_AT={built_at}");
    println!("cargo:rustc-env=BUILD_COMMIT={commit}");
    println!("cargo:rustc-env=BUILD_DIRTY={dirty}");
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri-build");
}
