//! 画面から頼める操作。引数を確かめ、エラーの本文は画面に渡さない。

use crate::{App, credentials, insert, log, shortcut, window};
use kotoemo_core::catalog::Variant;
use kotoemo_core::gemini::{self, Failure};
use kotoemo_core::store::{MAX_QUERY_CHARS, Settings};
use kotoemo_core::vectors::quantize;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum KeySource {
    None,
    Saved,
    Env,
}

/// 設定で入れたキー。開発版だけは、無ければ環境変数も見る。配布版で見ると、別の用途でこの変数を置いている人の
/// 検索した言葉を、知らないうちに Google に送ってしまう
fn api_key() -> (String, KeySource) {
    if let Some(key) = credentials::read() {
        return (key, KeySource::Saved);
    }
    match crate::dev_env("GEMINI_API_KEY") {
        Some(key) if !key.trim().is_empty() => (key.trim().to_string(), KeySource::Env),
        _ => (String::new(), KeySource::None),
    }
}

/// 検索に使う Gemini のキー。キーが無いか、設定で付属のモデルを選んでいれば None で、PC 内のモデルで探す
fn search_key(state: &App) -> Option<String> {
    if !state.applied().use_gemini {
        return None;
    }
    let (key, source) = api_key();
    (source != KeySource::None).then_some(key)
}

pub fn uses_gemini(state: &App) -> bool {
    search_key(state).is_some()
}

#[derive(Serialize)]
pub struct EmojiView {
    char: String,
    ja: String,
    group: String,
    version: f32,
    variants: Vec<Variant>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    version: &'static str,
    built_at: u64,
    commit: &'static str,
    dirty: bool,
    dev: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Init {
    emojis: Vec<EmojiView>,
    settings: Settings,
    recent: Vec<String>,
    history: Vec<String>,
    key_source: KeySource,
    build: BuildInfo,
    store_problem: bool,
    shortcut_failed: bool,
    start_hidden: bool,
    /// ダウンロードまで済んだ新しい版
    update: Option<String>,
}

#[tauri::command(async)]
pub fn init(state: State<'_, App>) -> Init {
    let emojis = state
        .catalog
        .emojis
        .iter()
        .map(|e| EmojiView {
            char: e.char.clone(),
            ja: e.ja.clone(),
            group: e.group.clone(),
            version: e.version,
            variants: e.variants.clone(),
        })
        .collect();
    let store = state.store();
    Init {
        emojis,
        settings: store.settings().clone(),
        recent: store.recent().to_vec(),
        history: store.history().to_vec(),
        key_source: api_key().1,
        build: BuildInfo {
            version: env!("CARGO_PKG_VERSION"),
            built_at: env!("BUILD_AT").parse().unwrap_or(0),
            commit: env!("BUILD_COMMIT"),
            dirty: env!("BUILD_DIRTY") == "true",
            dev: cfg!(debug_assertions),
        },
        store_problem: !store.problems.is_empty(),
        shortcut_failed: state.shortcut_failed,
        start_hidden: state.start_hidden,
        update: state.updater.ready_version(),
    }
}

#[tauri::command]
pub fn show_window(app: AppHandle, focus: bool) {
    if let Err(e) = window::show(&app, focus) {
        log::failure("show", std::mem::discriminant(&e));
    }
}

#[tauri::command]
pub fn hide_window(app: AppHandle) {
    if let Err(e) = window::hide(&app) {
        log::failure("hide", std::mem::discriminant(&e));
    }
}

#[derive(Serialize)]
pub struct SearchReply {
    words: Vec<usize>,
    /// 通信せずに分かったときだけ入れる。無ければ、画面が search_meaning を呼ぶ
    meaning: Option<Vec<usize>>,
}

#[tauri::command(async)]
pub fn search(state: State<'_, App>, query: String) -> SearchReply {
    if query.chars().count() > MAX_QUERY_CHARS {
        return SearchReply {
            words: Vec::new(),
            meaning: Some(Vec::new()),
        };
    }
    // 付属のモデルを選んでいるときは、前に Gemini で調べた言葉も、PC 内のモデルで探し直す
    let use_gemini = state.applied().use_gemini;
    let cached = if use_gemini {
        state.store().vector(&query)
    } else {
        None
    };
    let meaning = match cached {
        Some(v) => Some(state.vectors.search(&v)),
        None if uses_gemini(&state) => None,
        None => state.local.search(&query),
    };
    SearchReply {
        words: state.words.search(&query),
        meaning,
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum MeaningReply {
    Found {
        ok: bool,
        meaning: Vec<usize>,
        /// Gemini に失敗して、PC 内の検索に切り替えた理由
        instead: Option<Failure>,
    },
    Failed {
        ok: bool,
        reason: Failure,
    },
}

fn embed(state: &App, key: &str, query: &str) -> Result<Vec<i8>, Failure> {
    let meta = &state.vectors.meta;
    let text = meta.query.replace("{}", query);
    gemini::embed(key, &meta.model, meta.dim, &text).map(|v| quantize(&v))
}

/// 通信を待つ処理は専用のスレッドで動かす。普通のコマンドと同じスレッドで待つと、検索やコピーまで止まる
async fn waiting<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&App) -> T + Send + 'static) -> Option<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<App>()))
        .await
        .ok()
}

#[tauri::command]
pub async fn search_meaning(app: AppHandle, query: String) -> MeaningReply {
    waiting(app, move |state| meaning_of(state, &query))
        .await
        .unwrap_or(MeaningReply::Failed {
            ok: false,
            reason: Failure::Server,
        })
}

fn meaning_of(state: &App, query: &str) -> MeaningReply {
    // PC 内のモデルを読めなかったときも、ここに来る。Gemini で探さない設定なら、送らずに失敗として扱う
    let sent = search_key(state).map_or(Err(Failure::NoKey), |key| embed(state, &key, query));
    match sent {
        Ok(v) => {
            if state.store().add_vector(query, &v).is_err() {
                log::event("save vector failed");
            }
            MeaningReply::Found {
                ok: true,
                meaning: state.vectors.search(&v),
                instead: None,
            }
        }
        Err(reason) => {
            let instead = (reason != Failure::NoKey).then_some(reason);
            if instead.is_some() {
                log::failure("search_meaning", reason);
            }
            match state.local.search(query) {
                Some(meaning) => MeaningReply::Found {
                    ok: true,
                    meaning,
                    instead,
                },
                None => MeaningReply::Failed {
                    ok: false,
                    reason: Failure::Model,
                },
            }
        }
    }
}

#[derive(Serialize)]
pub struct CopyReply {
    ok: bool,
    /// 直前に使っていたアプリにも入れたか
    inserted: bool,
    recent: Vec<String>,
}

/// ほかのアプリがクリップボードを掴んでいることがあるので、少し待って試し直す
fn write_clipboard(text: &str) -> bool {
    // 確認用の起動では、人が使っているクリップボードを書き換えない
    if crate::dev_env("KOTOEMO_NO_CLIPBOARD").is_some() {
        return true;
    }
    for _ in 0..10 {
        if arboard::Clipboard::new()
            .and_then(|mut c| c.set_text(text))
            .is_ok()
        {
            return true;
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    false
}

#[tauri::command(async)]
pub fn copy(app: AppHandle, state: State<'_, App>, char: String, insert: bool) -> CopyReply {
    let ok = state.catalog.contains(&char) && write_clipboard(&char);
    let inserted = ok && insert && insert::paste(&app);
    let mut store = state.store();
    if !ok {
        log::event("copy failed");
    } else if store.add_recent(&char).is_err() {
        log::event("save recent failed");
    }
    CopyReply {
        ok,
        inserted,
        recent: store.recent().to_vec(),
    }
}

#[derive(Serialize)]
pub struct SettingsReply {
    ok: bool,
    settings: Settings,
    message: &'static str,
}

#[tauri::command(async)]
pub fn save_settings(app: AppHandle, state: State<'_, App>, settings: Settings) -> SettingsReply {
    let current = state.applied().clone();
    // 窓の大きさと場所は本体が持つ。画面の持つ値は古いことがある
    let (width, height, position) = {
        let store = state.store();
        let s = store.settings();
        (s.width, s.height, s.position)
    };
    let mut next = Settings {
        width,
        height,
        position,
        ..settings
    }
    .clamped();
    // 効かせられなかった項目だけを元に戻し、残りは続ける
    let mut message = "";

    if next.shortcut != current.shortcut || shortcut::is_paused(&state) {
        shortcut::resume(&state);
        if !shortcut::register(&app, &next.shortcut) {
            shortcut::register(&app, &current.shortcut);
            next.shortcut.clone_from(&current.shortcut);
            message = "このショートカットは使えません。ほかのアプリが使っていない、Ctrl や Alt を含むキーにしてください";
        }
    }
    if next.autostart != current.autostart && !set_autostart(&app, next.autostart) {
        next.autostart = current.autostart;
        message = "Windows の起動時に立ち上げる設定を変えられませんでした";
    }
    if next.always_on_top != current.always_on_top {
        window::set_always_on_top(&app, next.always_on_top);
    }
    *state.applied() = next.clone();
    if state.store().save_settings(next.clone()).is_err() {
        log::event("save settings failed");
        message = "設定をファイルに保存できませんでした。次に起動すると元に戻ります";
    }
    SettingsReply {
        ok: message.is_empty(),
        settings: next,
        message,
    }
}

/// 起動時に、有効なら exe の今の場所で登録し直す。Windows の側（タスクマネージャーなど）で切られていたら false。
/// 登録し直すと「有効」に戻ってしまうので、先に確かめる
pub fn refresh_autostart(app: &AppHandle) -> bool {
    if cfg!(debug_assertions) {
        return true;
    }
    match app.autolaunch().is_enabled() {
        Ok(true) => {
            set_autostart(app, true);
            true
        }
        Ok(false) => false,
        Err(_) => true,
    }
}

/// 開発中の exe は登録しない
pub fn set_autostart(app: &AppHandle, on: bool) -> bool {
    if cfg!(debug_assertions) {
        return true;
    }
    let auto = app.autolaunch();
    let done = if on {
        auto.enable().is_ok()
    } else {
        !auto.is_enabled().unwrap_or(false) || auto.disable().is_ok()
    };
    if !done {
        log::event("autostart failed");
    }
    done
}

#[tauri::command(async)]
pub fn pause_shortcut(app: AppHandle, state: State<'_, App>, paused: bool) {
    if paused {
        shortcut::pause(&app, &state);
    } else if shortcut::is_paused(&state) {
        shortcut::resume(&state);
        let current = state.applied().shortcut.clone();
        shortcut::register(&app, &current);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyReply {
    ok: bool,
    key_source: KeySource,
    message: &'static str,
}

const KEY_FAILED: &str = "キーの操作に失敗しました";
const KEY_BAD: &str = "このキーは使えません。Gemini API のキーか確かめてください";

fn key_reply(ok: bool, message: &'static str) -> KeyReply {
    KeyReply {
        ok,
        key_source: api_key().1,
        message,
    }
}

#[tauri::command]
pub async fn save_key(app: AppHandle, key: String) -> KeyReply {
    waiting(app, move |state| test_and_save(state, key.trim()))
        .await
        .unwrap_or_else(|| key_reply(false, KEY_FAILED))
}

fn test_and_save(state: &App, key: &str) -> KeyReply {
    let tested = embed(state, key, "テスト");
    if tested == Err(Failure::BadKey) {
        return key_reply(false, KEY_BAD);
    }
    if let Err(e) = credentials::write(key) {
        log::failure("save key", e.code());
        return key_reply(false, "キーを保存できませんでした");
    }
    match tested {
        Ok(_) if !uses_gemini(state) => {
            key_reply(true, "キーを保存しました。Gemini を選ぶと、Gemini で検索します")
        }
        Ok(_) => key_reply(true, "キーを保存しました。これからは Gemini で検索します"),
        Err(e) => {
            log::failure("test key", e);
            key_reply(true, "キーを保存しました。接続は確かめられませんでした")
        }
    }
}

#[tauri::command(async)]
pub fn remove_key() -> KeyReply {
    match credentials::delete() {
        Ok(()) => key_reply(true, "保存したキーを消しました"),
        Err(e) => {
            log::failure("remove key", e.code());
            key_reply(false, "キーを消せませんでした")
        }
    }
}

#[tauri::command]
pub async fn test_key(app: AppHandle) -> KeyReply {
    waiting(app, |state| embed(state, &api_key().0, "テスト"))
        .await
        .map_or_else(|| key_reply(false, KEY_FAILED), tested)
}

fn tested(result: Result<Vec<i8>, Failure>) -> KeyReply {
    match result {
        Ok(_) => key_reply(true, "接続できました。Gemini で検索できます"),
        Err(Failure::NoKey) => key_reply(false, "キーがまだありません"),
        Err(Failure::BadKey) => key_reply(false, KEY_BAD),
        Err(Failure::Quota) => key_reply(false, "利用上限に達しています。しばらく待ってください"),
        Err(Failure::Offline) => key_reply(false, "Gemini に接続できません。ネットワークを確かめてください"),
        Err(Failure::Server | Failure::Model) => {
            key_reply(false, "Gemini から結果が返りません。しばらく待ってください")
        }
    }
}

#[tauri::command(async)]
pub fn add_history(state: State<'_, App>, query: String) -> Vec<String> {
    let mut store = state.store();
    if store.add_history(&query).is_err() {
        log::event("save history failed");
    }
    store.history().to_vec()
}

#[derive(Serialize)]
pub struct HistoryReply {
    ok: bool,
    history: Vec<String>,
}

#[tauri::command(async)]
pub fn remove_history(state: State<'_, App>, query: String) -> HistoryReply {
    let mut store = state.store();
    let ok = store.remove_history(&query).is_ok();
    if !ok {
        log::event("remove history failed");
    }
    HistoryReply {
        ok,
        history: store.history().to_vec(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    Recent,
    History,
}

/// 失敗しても一部は消えていることがあるので、残っているものを返す
#[derive(Serialize)]
pub struct ClearReply {
    ok: bool,
    recent: Vec<String>,
    history: Vec<String>,
}

#[tauri::command(async)]
pub fn clear(state: State<'_, App>, what: What) -> ClearReply {
    let mut store = state.store();
    let done = match what {
        What::Recent => store.clear_recent(),
        What::History => store.clear_history(),
    };
    if done.is_err() {
        log::event("clear failed");
    }
    ClearReply {
        ok: done.is_ok(),
        recent: store.recent().to_vec(),
        history: store.history().to_vec(),
    }
}

/// 新しい版を入れて起動し直す。始められなければ false
#[tauri::command(async)]
pub fn apply_update(app: AppHandle, state: State<'_, App>) -> bool {
    let started = state.updater.apply_after_exit();
    if started {
        window::remember(&app);
        app.exit(0);
    }
    started
}

/// 開けるのは、ここに書いた URL だけ
#[derive(Deserialize, Debug, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Link {
    ApiKey,
    Site,
    Github,
    X,
    Booth,
}

impl Link {
    fn url(self) -> &'static str {
        match self {
            Link::ApiKey => "https://aistudio.google.com/apikey",
            Link::Site => "https://tokage-lab.com/",
            Link::Github => env!("CARGO_PKG_REPOSITORY"),
            Link::X => "https://x.com/vrctokage",
            Link::Booth => "https://tokageworks.booth.pm/",
        }
    }
}

#[tauri::command(async)]
pub fn open_link(link: Link) {
    use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    use windows::core::{HSTRING, PCWSTR};
    let url = HSTRING::from(link.url());
    // SAFETY: 文字列は呼び出しの間生きている。32 以下は失敗
    let r = unsafe {
        ShellExecuteW(
            None,
            windows::core::w!("open"),
            &url,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if r.0 as usize <= 32 {
        log::event("open link failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// クリップボードはウィンドウステーションごとに別なので、自分用のものを作り、人の使っている方には触らない
    #[test]
    fn clipboard_keeps_joined_emoji() {
        use windows::Win32::System::StationsAndDesktops::{CreateWindowStationW, SetProcessWindowStation};
        use windows::core::PCWSTR;
        const WINSTA_ALL_ACCESS: u32 = 0x37f;
        // SAFETY: 作ったものを、このテストの終わりまで使う
        unsafe {
            let own = CreateWindowStationW(PCWSTR::null(), 0, WINSTA_ALL_ACCESS, None).unwrap();
            SetProcessWindowStation(own).unwrap();
        }
        for text in ["👩🏽‍❤️‍💋‍👨🏻", "🇯🇵", "❤️"] {
            assert!(write_clipboard(text));
            assert_eq!(arboard::Clipboard::new().unwrap().get_text().unwrap(), text);
        }
    }

    #[test]
    fn links_are_chosen_by_name_only() {
        for name in ["apiKey", "site", "github", "x", "booth"] {
            assert!(
                serde_json::from_str::<Link>(&format!("\"{name}\"")).is_ok(),
                "{name}"
            );
        }
        assert!(serde_json::from_str::<Link>("\"https://example.com\"").is_err());
    }

    #[test]
    fn meaning_reply_has_the_shape_the_page_expects() {
        let found = serde_json::to_string(&MeaningReply::Found {
            ok: true,
            meaning: vec![1],
            instead: None,
        })
        .unwrap();
        let switched = serde_json::to_string(&MeaningReply::Found {
            ok: true,
            meaning: vec![1],
            instead: Some(Failure::Offline),
        })
        .unwrap();
        let failed = serde_json::to_string(&MeaningReply::Failed {
            ok: false,
            reason: Failure::Model,
        })
        .unwrap();
        assert_eq!(found, r#"{"ok":true,"meaning":[1],"instead":null}"#);
        assert_eq!(switched, r#"{"ok":true,"meaning":[1],"instead":"offline"}"#);
        assert_eq!(failed, r#"{"ok":false,"reason":"model"}"#);
    }
}
