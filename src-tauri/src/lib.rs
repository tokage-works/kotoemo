//! 絵文字の意味検索ランチャーの本体。窓・常駐・保存・意味検索（PC 内のモデルか Gemini）を受け持つ。

mod commands;
mod credentials;
mod insert;
mod local;
mod log;
mod shortcut;
mod update;
mod window;

use kotoemo_core::store::{Settings, Store};
use kotoemo_core::{catalog::Catalog, vectors::VectorIndex, words::WordIndex};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub struct App {
    catalog: Catalog,
    words: WordIndex,
    vectors: VectorIndex,
    local: local::Local,
    store: Mutex<Store>,
    /// いま効かせている設定。ファイルに保存できなかったときは、Store の値と違うことがある
    applied: Mutex<Settings>,
    shortcut_paused: AtomicBool,
    shortcut_failed: bool,
    start_hidden: bool,
    updater: Arc<update::Updater>,
}

impl App {
    /// どこかで panic しても使い続ける。Store は、保存できてから手元の値を差し替えるので、途中の状態が残らない
    fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn applied(&self) -> MutexGuard<'_, Settings> {
        self.applied.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// 開発用の環境変数。配布版では読まない
fn dev_env(name: &str) -> Option<String> {
    if cfg!(debug_assertions) {
        std::env::var(name).ok().filter(|v| !v.is_empty())
    } else {
        None
    }
}

/// 確認用の起動で、保存するものをまとめて別の場所に向ける
fn profile() -> Option<PathBuf> {
    dev_env("KOTOEMO_PROFILE").map(PathBuf::from)
}

fn tell(app: &AppHandle, event: &str) {
    let _ = app.emit(event, ());
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let profile = profile();
    let (data, logs) = match &profile {
        Some(p) => (p.join("data"), p.join("logs")),
        None => (app.path().app_config_dir()?, app.path().app_log_dir()?),
    };
    log::start(&logs);
    log::event("start");

    let updater = Arc::new(update::Updater::new());
    updater.apply_pending();

    let catalog = Catalog::embedded();
    let words = WordIndex::new(&catalog);
    let vectors = VectorIndex::embedded(&catalog);
    let (local, shown) = local::Local::new(&catalog);
    let vector_key = format!(
        "{}/{}/{}",
        vectors.meta.model, vectors.meta.dim, vectors.meta.query
    );
    let mut store = Store::open(&data, &vector_key);
    let mut settings = store.settings().clone();
    // Windows の側で切られていたら、それに合わせる
    if settings.autostart && !commands::refresh_autostart(&handle) {
        settings.autostart = false;
        if store.save_settings(settings.clone()).is_err() {
            log::event("save settings failed");
        }
    }
    let start_hidden = settings.welcomed && std::env::args().any(|a| a == "--hidden");
    let shortcut_failed = !shortcut::register(&handle, &settings.shortcut);
    app.manage(App {
        catalog,
        words,
        vectors,
        local,
        store: Mutex::new(store),
        applied: Mutex::new(settings.clone()),
        shortcut_paused: AtomicBool::new(false),
        shortcut_failed,
        start_hidden,
        updater: updater.clone(),
    });
    update::watch(handle.clone(), updater);
    local::watch(handle.clone(), shown);

    insert::watch(&handle);
    let webview = profile.map(|p| p.join("webview"));
    window::create(
        &handle,
        webview.as_deref(),
        (settings.width, settings.height),
        settings.always_on_top,
    )
    .inspect_err(|_| log::event("create window failed"))?;
    tray(app).inspect_err(|_| log::event("create tray failed"))?;
    Ok(())
}

fn tray(app: &tauri::App) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("open", "開く")?,
            &item("settings", "設定")?,
            &item("quit", "終了")?,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("ことえも")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => tell(app, "opened"),
            "settings" => tell(app, "open-settings"),
            "quit" => {
                window::remember(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = e
            {
                tell(tray.app_handle(), "opened");
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// 画面を作れなかったとき。リリース版にはコンソールが無いので、メッセージボックスで知らせる
fn fatal() -> ! {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_SETFOREGROUND, MessageBoxW};
    use windows::core::w;
    log::event("fatal");
    // SAFETY: 文字列は定数
    unsafe {
        MessageBoxW(
            None,
            w!(
                "ことえもを起動できませんでした。\nMicrosoft Edge WebView2 ランタイムが入っているか確かめてください。\n記録は %LOCALAPPDATA%\\io.github.tokage-works.kotoemo\\logs にあります。"
            ),
            w!("ことえも"),
            MB_ICONERROR | MB_SETFOREGROUND,
        );
    }
    std::process::exit(1)
}

pub fn run() {
    update::handle_startup();
    let mut context = tauri::generate_context!();
    if profile().is_some() {
        // ふだん使っているアプリが動いていても、確認用の起動がそちらを呼び出さないように、別のアプリとして扱う
        context.config_mut().identifier.push_str(".check");
    }
    let built = tauri::Builder::default()
        // 2 つ目の起動は、動いている方の窓を出して終わる。ほかのプラグインより先に登録する
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            if !argv.iter().any(|a| a == "--hidden") {
                tell(app, "opened");
            }
        }))
        .plugin(shortcut::plugin())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::show_window,
            commands::hide_window,
            commands::search,
            commands::search_meaning,
            commands::copy,
            commands::save_settings,
            commands::pause_shortcut,
            commands::save_key,
            commands::remove_key,
            commands::test_key,
            commands::add_history,
            commands::remove_history,
            commands::clear,
            commands::apply_update,
            commands::open_link,
        ])
        // setup は build の後で動き、失敗を返すと Tauri が何も出さずに終わるので、ここで知らせる
        .setup(|app| {
            if setup(app).is_err() {
                fatal();
            }
            Ok(())
        })
        .build(context);
    match built {
        Ok(app) => app.run(|_, _| {}),
        Err(_) => fatal(),
    }
}
