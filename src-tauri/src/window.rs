//! 窓の作成と、出し入れ。いつ出すかは画面側の状態機械が決め、ここは言われたとおりに動かす。
//!
//! 出し入れと「常に手前」は、Tauri の show・hide・set_focusable・set_always_on_top を使わず、Windows に直接頼む。
//! Tauri は窓の性質を 1 つ変えるたびに SW_SHOW で出し直すので、使っているアプリからフォーカスを奪う。
//! 一部だけ Tauri に頼むと、見えているかの記録がずれて、逆に隠されることがある。

use crate::{App, log, shortcut};
use std::path::Path;
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalRect, PhysicalSize, Theme,
    Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::{INPUT, INPUT_MOUSE, SendInput};
use windows::Win32::UI::WindowsAndMessaging::{
    GWL_EXSTYLE, GetForegroundWindow, GetWindowLongPtrW, HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST, SW_HIDE,
    SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, WS_EX_NOACTIVATE,
};

pub const MAIN: &str = "main";
const MIN: (f64, f64) = (360.0, 320.0);
/// CSS の地の色（src/ui/style.css の --bg）と同じ。読み込む間の白い画面を防ぐ
const LIGHT: Color = Color(0xf7, 0xf7, 0xf5, 0xff);
const DARK: Color = Color(0x1f, 0x1f, 0x1e, 0xff);

pub fn main(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

fn is_app_url(url: &Url) -> bool {
    let own = matches!(url.scheme(), "http" | "https")
        && url.host_str() == Some("tauri.localhost")
        && url.port().is_none();
    let dev = cfg!(debug_assertions) && url.host_str() == Some("localhost") && url.port() == Some(1437);
    own || dev || url.as_str() == "about:blank"
}

pub fn create(
    app: &AppHandle,
    webview_dir: Option<&Path>,
    size: (u32, u32),
    on_top: bool,
) -> tauri::Result<()> {
    let mut builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("ことえも")
        .visible(false)
        .inner_size(size.0.into(), size.1.into())
        .min_inner_size(MIN.0, MIN.1)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(on_top)
        .disable_drag_drop_handler()
        .on_navigation(is_app_url)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    if let Some(dir) = webview_dir {
        builder = builder.data_directory(dir.to_path_buf());
    }
    let window = builder.build()?;
    paint(&window, window.theme().unwrap_or(Theme::Light));
    harden(&window);
    let w = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = w.emit("close-requested", ());
        }
        WindowEvent::ThemeChanged(theme) => paint(&w, *theme),
        // 出したまま Windows を終えても、場所と大きさが残るように
        WindowEvent::Focused(false) => remember(w.app_handle()),
        _ => {}
    });
    Ok(())
}

fn paint(window: &WebviewWindow, theme: Theme) {
    let _ = window.set_background_color(Some(if theme == Theme::Dark { DARK } else { LIGHT }));
}

/// ブラウザとしての動き（F5 の再読み込み、Ctrl+ホイールの拡大、左下の URL）を止める
fn harden(window: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows::core::Interface;
    // SAFETY: UI スレッドで呼ばれ、COM の参照はこの中だけで使う
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else { return };
        let _ = settings.SetIsStatusBarEnabled(false);
        let _ = settings.SetIsZoomControlEnabled(false);
        if !cfg!(debug_assertions)
            && let Ok(s3) = settings.cast::<ICoreWebView2Settings3>()
        {
            let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
    });
}

/// 窓が見えているか、操作中か
pub fn status(window: &WebviewWindow) -> (bool, bool) {
    let visible = window.is_visible().unwrap_or(false);
    // SAFETY: 引数の無い問い合わせ
    let front = unsafe { GetForegroundWindow() };
    let focused = window.hwnd().is_ok_and(|h| h == front);
    (visible, focused)
}

/// 前回の場所に置く。まだ無いか、モニターを外すなどして見えない場所になっていたら、マウスカーソルのあるモニターの中央に置く
fn place(window: &WebviewWindow, size: (u32, u32), last: Option<(i32, i32)>) -> tauri::Result<()> {
    if let Some(at) = last {
        let monitors = window.available_monitors()?;
        let same = monitors
            .iter()
            .find(|m| reachable(at, size.0, m.scale_factor(), m.work_area()));
        if let Some(monitor) = same {
            let (_, logical) = centered(monitor, size);
            return put(window, PhysicalPosition::new(at.0, at.1), logical);
        }
    }
    let cursor = window.cursor_position().ok();
    let monitor = cursor.and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten());
    let Some(monitor) = monitor.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let (position, logical) = centered(&monitor, size);
    put(window, position, logical)
}

/// 先に移してから大きさを決める。拡大率の違うモニターへ移ると、Windows が大きさを変えるため
fn put(window: &WebviewWindow, position: PhysicalPosition<i32>, size: LogicalSize<f64>) -> tauri::Result<()> {
    window.set_position(position)?;
    window.set_size(size)?;
    window.set_position(position)
}

/// そこに置いたとき、タイトルバーをつかめるだけ見えているか。端に寄せて一部がはみ出す置き方は、そのまま認める
fn reachable(at: (i32, i32), width: u32, scale: f64, area: &PhysicalRect<i32, u32>) -> bool {
    let px = |logical: f64| (logical * scale) as i32;
    let left = at.0.max(area.position.x);
    let right = (at.0 + px(width.into())).min(area.position.x + area.size.width as i32);
    // 上端の少し下が作業領域に入っていれば、タイトルバーが見えている
    let grip = at.1 + px(16.0);
    let inside = area.position.y..area.position.y + area.size.height as i32;
    right - left >= px(120.0) && inside.contains(&grip)
}

fn centered(monitor: &Monitor, size: (u32, u32)) -> (PhysicalPosition<i32>, LogicalSize<f64>) {
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let wanted = LogicalSize::new(f64::from(size.0), f64::from(size.1)).to_physical::<u32>(scale);
    // タイトルバーの分を見込んで、はみ出さない大きさにする
    let title = (40.0 * scale) as u32;
    let fit = fit(
        wanted,
        PhysicalSize::new(area.size.width, area.size.height.saturating_sub(title)),
    );
    let x = area.position.x + (area.size.width.saturating_sub(fit.width) / 2) as i32;
    let y = area.position.y + (area.size.height.saturating_sub(fit.height + title) / 2) as i32;
    (PhysicalPosition::new(x, y), fit.to_logical(scale))
}

fn fit(wanted: PhysicalSize<u32>, area: PhysicalSize<u32>) -> PhysicalSize<u32> {
    PhysicalSize::new(wanted.width.min(area.width), wanted.height.min(area.height))
}

/// 窓を出す。focus が false なら、使っているアプリにフォーカスを残し、クリックしても取らないようにする
pub fn show(app: &AppHandle, focus: bool) -> tauri::Result<()> {
    let Some(window) = main(app) else { return Ok(()) };
    let hwnd = window.hwnd()?;
    set_resting(hwnd, !focus);
    if !window.is_visible()? {
        let (size, last) = {
            let store = app.state::<App>();
            let store = store.store();
            let s = store.settings();
            ((s.width, s.height), s.position)
        };
        if place(&window, size, last).is_err() {
            log::event("place failed");
        }
        // SAFETY: 自分の窓を渡すだけ
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        if !focus {
            // 「常に手前」を切っていても、使っているアプリの裏に開かないように
            order(hwnd, HWND_TOP);
        }
    }
    if focus {
        to_front(hwnd);
    }
    shortcut::catch_escape(app, !focus);
    app.state::<App>().local.window_shown(true);
    Ok(())
}

/// クリックされてもフォーカスを取らないようにするか
fn set_resting(hwnd: HWND, resting: bool) {
    let flag = WS_EX_NOACTIVATE.0 as isize;
    // SAFETY: 自分の窓の値を読み書きするだけ
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(
            hwnd,
            GWL_EXSTYLE,
            if resting { style | flag } else { style & !flag },
        );
    }
}

/// フォーカスを取らないはずの窓が、クリックなどで前に出てしまっているか
pub fn is_front_against_rest(app: &AppHandle) -> bool {
    main(app).and_then(|w| w.hwnd().ok()).is_some_and(|hwnd| {
        // SAFETY: 問い合わせるだけ
        unsafe {
            GetForegroundWindow() == hwnd
                && GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_NOACTIVATE.0 as isize != 0
        }
    })
}

/// 窓を前に出して、フォーカスを移す
pub fn to_front(hwnd: HWND) {
    // SAFETY: 無くなった窓を渡しても、失敗が返るだけ
    unsafe {
        if GetForegroundWindow() == hwnd || SetForegroundWindow(hwnd).as_bool() {
            return;
        }
        // 前に出せるのは、直前に入力を受けたアプリだけ。画面へのクリックは WebView2 の別プロセスが受けるので、
        // 何も動かさないマウスの入力を自分で送って、その資格を得る
        let nothing = INPUT {
            r#type: INPUT_MOUSE,
            ..Default::default()
        };
        SendInput(&[nothing], size_of::<INPUT>() as i32);
        let _ = SetForegroundWindow(hwnd);
    }
}

fn order(hwnd: HWND, after: HWND) {
    // SAFETY: 自分の窓を渡すだけ
    let done = unsafe {
        SetWindowPos(
            hwnd,
            Some(after),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        )
    };
    if done.is_err() {
        log::event("order window failed");
    }
}

pub fn set_always_on_top(app: &AppHandle, on: bool) {
    if let Some(hwnd) = main(app).and_then(|w| w.hwnd().ok()) {
        order(hwnd, if on { HWND_TOPMOST } else { HWND_NOTOPMOST });
    }
}

/// ほかのアプリが前に出たことを、画面に伝える
pub fn left(app: &AppHandle) {
    if let Some(window) = main(app)
        && status(&window) == (true, false)
    {
        let _ = window.emit("deactivated", ());
    }
}

/// 隠す。操作中の窓を隠すと、Windows が直前のアプリに操作を戻す
pub fn hide(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = main(app) else { return Ok(()) };
    remember(app);
    // SAFETY: 自分の窓を渡すだけ
    unsafe {
        let _ = ShowWindow(window.hwnd()?, SW_HIDE);
    }
    shortcut::catch_escape(app, false);
    app.state::<App>().local.window_shown(false);
    Ok(())
}

/// 見えている窓の大きさと場所を、次に開くときのために覚える
pub fn remember(app: &AppHandle) {
    let Some(window) = main(app) else { return };
    // 最小化した窓の場所は、画面の外の決まった値になる
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
        return;
    }
    let (Ok(size), Ok(at), Ok(scale)) = (
        window.inner_size(),
        window.outer_position(),
        window.scale_factor(),
    ) else {
        return;
    };
    let size = size.to_logical::<u32>(scale);
    let state = app.state::<App>();
    let mut store = state.store();
    let next = kotoemo_core::store::Settings {
        width: size.width,
        height: size.height,
        position: Some((at.x, at.y)),
        ..store.settings().clone()
    };
    if next != *store.settings() && store.save_settings(next).is_err() {
        log::event("save window place failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_apps_own_pages_open() {
        let ok = |s: &str| is_app_url(&s.parse().unwrap());
        assert!(ok("http://tauri.localhost/index.html"));
        assert!(!ok("http://tauri.localhost.example.com/"));
        assert!(!ok("https://example.com/"));
        assert!(!ok("file:///C:/a.html"));
    }

    #[test]
    fn a_place_off_the_screens_is_not_used() {
        // 左に 1920x1080 のモニターがもう 1 台ある形
        let area = |x| PhysicalRect {
            position: PhysicalPosition::new(x, 0),
            size: PhysicalSize::new(1920, 1040),
        };
        let ok = |at, x| reachable(at, 560, 1.0, &area(x));
        assert!(ok((100, 100), 0));
        // 端に寄せた窓は、見えない枠の分だけはみ出す
        assert!(ok((-8, 0), 0));
        assert!(ok((-1500, 200), -1920));
        // 左のモニターを外した後
        assert!(!ok((-1500, 200), 0));
        // タスクバーの裏と、画面の上
        assert!(!ok((100, 1035), 0));
        assert!(!ok((100, -60), 0));
        // 端にわずかしか残らない
        assert!(!ok((1850, 100), 0));
    }

    #[test]
    fn larger_than_the_screen_is_shrunk() {
        let area = PhysicalSize::new(800, 600);
        assert_eq!(
            fit(PhysicalSize::new(1000, 300), area),
            PhysicalSize::new(800, 300)
        );
    }
}
