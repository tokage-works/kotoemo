//! どのアプリを使っていても効くショートカット。

use crate::{App, dev_env, log, window};
use serde::Serialize;
use std::str::FromStr;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Wry, plugin::TauriPlugin};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Serialize, Clone)]
struct Summoned {
    visible: bool,
    focused: bool,
}

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, pressed, event| {
            // 押したときと離したときの両方で呼ばれる
            if event.state() == ShortcutState::Pressed
                && let Some(w) = window::main(app)
            {
                if *pressed == escape() {
                    let _ = w.emit("escape", ());
                    return;
                }
                let (visible, focused) = window::status(&w);
                let _ = w.emit("summoned", Summoned { visible, focused });
            }
        })
        .build()
}

/// 修飾キーの無い文字キーを取ると、ほかのアプリで打てなくなる。F1〜F24 だけは単独でも許す
fn parse(text: &str) -> Option<Shortcut> {
    let s = Shortcut::from_str(text).ok()?;
    let strong = s
        .mods
        .intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER);
    let function_key = text
        .rsplit('+')
        .next()
        .is_some_and(|k| k.len() > 1 && k.starts_with('F') && k[1..].parse::<u8>().is_ok());
    (strong || function_key).then_some(s)
}

fn escape() -> Shortcut {
    Shortcut::new(None, Code::Escape)
}

/// 窓をフォーカスを取らずに出している間だけ、Esc を受け取る。その間、Esc は使っているアプリには届かない
pub fn catch_escape(app: &AppHandle, on: bool) {
    if dev_env("KOTOEMO_NO_SHORTCUT").is_some() {
        return;
    }
    let manager = app.global_shortcut();
    if manager.is_registered(escape()) == on {
        return;
    }
    let done = if on {
        manager.register(escape())
    } else {
        manager.unregister(escape())
    };
    if done.is_err() {
        log::event("catch escape failed");
    }
}

/// 今の登録を外して、登録し直す
pub fn register(app: &AppHandle, text: &str) -> bool {
    let Some(shortcut) = parse(text) else { return false };
    // 確認用の起動では、人の使っているキーを取らない
    if dev_env("KOTOEMO_NO_SHORTCUT").is_some() {
        return true;
    }
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let done = manager.register(shortcut).is_ok();
    if !done {
        log::event("register shortcut failed");
    }
    done
}

pub fn pause(app: &AppHandle, state: &App) {
    state.shortcut_paused.store(true, Ordering::SeqCst);
    let _ = app.global_shortcut().unregister_all();
}

pub fn resume(state: &App) {
    state.shortcut_paused.store(false, Ordering::SeqCst);
}

pub fn is_paused(state: &App) -> bool {
    state.shortcut_paused.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn needs_a_modifier_except_for_function_keys() {
        for ok in [
            "Control+Alt+KeyE",
            "Alt+Space",
            "F9",
            "Shift+F3",
            "Super+Shift+KeyE",
        ] {
            assert!(parse(ok).is_some(), "{ok}");
        }
        for bad in ["KeyE", "Shift+KeyE", "", "Control+", "Fn+KeyE"] {
            assert!(parse(bad).is_none(), "{bad}");
        }
    }
}
