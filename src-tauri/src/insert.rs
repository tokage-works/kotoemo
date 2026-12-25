//! 選んだ絵文字を、直前に使っていたアプリのカーソルのある所に入れる。
//! 窓はふだんフォーカスを取らないので、コピーした後で Ctrl+V を送るだけで届く。検索のために取っていたときは、先に戻す。

use crate::{dev_env, log, window};
use std::ffi::c_void;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use windows::Win32::Foundation::{HANDLE, HWND};
use windows::Win32::Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation};
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP,
    MAPVK_VK_TO_VSC, MapVirtualKeyW, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RETURN,
    VK_RWIN, VK_SHIFT, VK_V,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EVENT_SYSTEM_FOREGROUND, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
};
use windows::core::Owned;

/// 最後に操作していた、ほかのアプリの窓
static LAST: AtomicIsize = AtomicIsize::new(0);
/// Windows から呼び返される関数には値を渡せないので、ここに置く
static APP: OnceLock<AppHandle> = OnceLock::new();

/// 文字を入れる先にならない、Windows の部品。通知領域や Alt+Tab を経て窓を開いても、その前のアプリを覚えておく
const NOT_APPS: &[&str] = &[
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
    "XamlExplorerHostIslandWindow",
    "MultitaskingViewFrame",
    "ForegroundStaging",
    "Windows.UI.Core.CoreWindow",
];

/// 操作する窓が替わるたびに覚える。メッセージを処理しているスレッド（setup）から呼ぶ
pub fn watch(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // SAFETY: 呼び返される関数は static で、アプリが終わるまで外さない
    let hook = unsafe {
        note(GetForegroundWindow());
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(on_foreground),
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        )
    };
    if hook.is_invalid() {
        log::event("watch foreground failed");
    }
}

unsafe extern "system" fn on_foreground(
    _: HWINEVENTHOOK,
    _: u32,
    front: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    note(front);
    if let Some(app) = APP.get() {
        window::left(app);
    }
}

fn note(window: HWND) {
    let mut name = [0u16; 128];
    // SAFETY: 長さは渡した配列から決まる。窓が無くなっていれば 0 が返る
    let length = unsafe { GetClassNameW(window, &mut name) } as usize;
    if length > 0 && !NOT_APPS.contains(&String::from_utf16_lossy(&name[..length]).as_str()) {
        LAST.store(window.0 as isize, Ordering::Relaxed);
    }
}

/// クリップボードにあるものを、直前に使っていたアプリに貼り付ける。送れなければ false
pub fn paste(app: &AppHandle) -> bool {
    if window::is_front_against_rest(app) {
        log::event("insert: click took focus");
    }
    let target = HWND(LAST.load(Ordering::Relaxed) as *mut c_void);
    match send_paste(target) {
        Ok(()) => true,
        Err(why) => {
            log::event(why);
            false
        }
    }
}

fn send_paste(target: HWND) -> Result<(), &'static str> {
    // SAFETY: 無くなった窓を渡しても、失敗が返るだけ
    unsafe {
        if !IsWindowVisible(target).as_bool() || IsIconic(target).as_bool() {
            return Err("insert: no target");
        }
        if !accepts_keys(target) {
            return Err("insert: target is elevated");
        }
        // Enter を押したまま操作を移すと、続きの Enter が相手に届き、送信や改行になる
        if !wait_until(Duration::from_secs(1), || !held()) {
            return Err("insert: keys are held");
        }
        if GetForegroundWindow() != target {
            window::to_front(target);
            if !wait_until(Duration::from_millis(500), || GetForegroundWindow() == target) {
                return Err("insert: target did not come up");
            }
            // 相手が、カーソルを元の入力欄に戻すのを待つ
            sleep(Duration::from_millis(30));
        }
    }
    // 確認用の起動では、人の使っているアプリにキーを送らない
    if dev_env("KOTOEMO_NO_CLIPBOARD").is_some() {
        return Ok(());
    }
    let up = KEYEVENTF_KEYUP;
    let down = KEYBD_EVENT_FLAGS(0);
    let keys = [(VK_CONTROL, down), (VK_V, down), (VK_V, up), (VK_CONTROL, up)].map(|(k, f)| key(k, f));
    // SAFETY: 大きさは型から決まる
    let sent = unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
    if sent as usize != keys.len() {
        return Err("insert: send keys failed");
    }
    // 相手がクリップボードを読む前に、次の絵文字で書き換えないように
    sleep(Duration::from_millis(100));
    Ok(())
}

fn key(code: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    // リモートデスクトップなどは、キーの番号ではなく場所（スキャンコード）を見る
    // SAFETY: 値を渡すだけの問い合わせ
    let scan = unsafe { MapVirtualKeyW(code.0.into(), MAPVK_VK_TO_VSC) } as u16;
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: code,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// Ctrl+V に混ざると困るキーが押されているか。Ctrl は混ざってもよい
fn held() -> bool {
    [VK_RETURN, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
        .iter()
        // SAFETY: 値を渡すだけの問い合わせ。最上位のビットが、今押されているか
        .any(|k| unsafe { GetAsyncKeyState(k.0.into()) } < 0)
}

fn wait_until(limit: Duration, done: impl Fn() -> bool) -> bool {
    let start = Instant::now();
    while !done() {
        if start.elapsed() > limit {
            return false;
        }
        sleep(Duration::from_millis(10));
    }
    true
}

/// 管理者として動くアプリへのキーは Windows が黙って捨て、送った側には分からないので、先に確かめる
fn accepts_keys(target: HWND) -> bool {
    let mut id = 0;
    // SAFETY: id は呼び出しの間生きている
    unsafe {
        GetWindowThreadProcessId(target, Some(&mut id));
        is_elevated(id) == Some(false) || is_elevated(GetCurrentProcessId()) == Some(true)
    }
}

/// 管理者として動いているか。調べる権限が無ければ None
fn is_elevated(process: u32) -> Option<bool> {
    let mut elevation = TOKEN_ELEVATION::default();
    let mut size = 0;
    // SAFETY: ハンドルは Owned が閉じ、書き込み先の大きさは型から決まる
    unsafe {
        let process = Owned::new(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process).ok()?);
        let mut token = HANDLE::default();
        OpenProcessToken(*process, TOKEN_QUERY, &mut token).ok()?;
        let token = Owned::new(token);
        GetTokenInformation(
            *token,
            TokenElevation,
            Some((&raw mut elevation).cast()),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        )
        .ok()?;
    }
    Some(elevation.TokenIsElevated != 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_is_sent_without_a_target() {
        assert_eq!(send_paste(HWND::default()), Err("insert: no target"));
    }

    #[test]
    fn elevation_can_be_read_for_the_own_process() {
        assert!(is_elevated(std::process::id()).is_some());
        assert_eq!(is_elevated(0), None);
    }
}
