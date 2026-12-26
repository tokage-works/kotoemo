//! 配布（Velopack）と自動更新。
//!
//! Velopack で入れたもの（Setup と、展開して使う zip）だけが、GitHub の Releases に新しい版があるか確かめる。
//! 開発版では `UpdateManager::new` が失敗するので、何もしない。
//! ダウンロードまでは裏で済ませて画面に知らせ、入れるのは、設定画面のボタンか次の起動のときにする。
//! 失敗は画面に出さず、ログに種類だけを残す。

use crate::{App, log};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use velopack::sources::GithubSource;
use velopack::{Error, UpdateCheck, UpdateInfo, UpdateManager, VelopackApp};
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RegDeleteKeyValueW};
use windows::core::w;

/// 更新の取得元。Cargo.toml の repository の値
const REPOSITORY: &str = env!("CARGO_PKG_REPOSITORY");
/// 起動の邪魔をしないように待つ
const FIRST_CHECK: Duration = Duration::from_secs(10);
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
/// 設定で止めている間、設定が変わったかを見る間隔
const DISABLED_POLL: Duration = Duration::from_secs(60);

/// インストールやアンインストールの途中で Velopack から呼ばれたら、ここで受けて終わる。窓や単一起動より前に呼ぶ
pub fn handle_startup() {
    VelopackApp::build()
        // 任せると、2 つ目の起動でも適用が始まり、動いている方を止めてしまう
        .set_auto_apply_on_startup(false)
        .on_before_uninstall_fast_callback(|_| remove_autostart())
        .run();
}

/// 無くなった exe を、Windows の起動時に呼ばせない。登録していなければ何も起きない
fn remove_autostart() {
    // SAFETY: 文字列は定数。値の名前は tauri-plugin-autostart が使う productName（tauri.conf.json）
    let _ = unsafe {
        RegDeleteKeyValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            w!("ことえも"),
        )
    };
}

pub struct Updater {
    /// Velopack で入れたものでなければ None
    manager: Option<UpdateManager>,
    /// ダウンロードまで済んだ新しい版
    ready: Mutex<Option<UpdateInfo>>,
}

impl Updater {
    pub fn new() -> Self {
        Self {
            manager: UpdateManager::new(GithubSource::new(REPOSITORY, None, false), None, None).ok(),
            ready: Mutex::new(None),
        }
    }

    fn ready(&self) -> MutexGuard<'_, Option<UpdateInfo>> {
        self.ready.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn ready_version(&self) -> Option<String> {
        self.ready()
            .as_ref()
            .map(|info| info.TargetFullRelease.Version.clone())
    }

    /// 前回ダウンロードした版が残っていれば、入れて起動し直す（うまくいけば戻らない）。
    /// 2 つ目の起動で動かないように、単一起動の判定の後に呼ぶ
    pub fn apply_pending(&self) {
        let Some(manager) = &self.manager else { return };
        let Some(asset) = manager.get_update_pending_restart() else {
            return;
        };
        log::event("update: apply pending");
        // Windows の起動時に隠れて立ち上がったなら、更新の後も隠れたままにする
        let args: Vec<String> = std::env::args().skip(1).collect();
        if let Err(e) = manager.apply_updates_and_restart_with_args(&asset, args) {
            log::event(kind(&e));
        }
    }

    /// アプリが終わった後に入れて起動し直すよう頼む。頼めたら、呼んだ側でアプリを終える
    pub fn apply_after_exit(&self) -> bool {
        let (Some(manager), Some(info)) = (&self.manager, self.ready().clone()) else {
            return false;
        };
        match manager.wait_exit_then_apply_updates(&info, false, true, Vec::<String>::new()) {
            Ok(()) => true,
            Err(e) => {
                log::event(kind(&e));
                false
            }
        }
    }

    fn download(&self) -> Option<String> {
        let manager = self.manager.as_ref()?;
        let found = manager.check_for_updates().and_then(|check| match check {
            UpdateCheck::UpdateAvailable(info) => {
                manager.download_updates(&info, None)?;
                Ok(Some(*info))
            }
            UpdateCheck::NoUpdateAvailable | UpdateCheck::RemoteIsEmpty => Ok(None),
        });
        match found {
            Ok(info) => {
                *self.ready() = info;
                self.ready_version()
            }
            Err(e) => {
                log::event(kind(&e));
                None
            }
        }
    }
}

/// 新しい版をダウンロードできるまで、裏で確かめ続ける
pub fn watch(app: AppHandle, updater: Arc<Updater>) {
    if updater.manager.is_none() {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        loop {
            if !app.state::<App>().applied().check_updates {
                std::thread::sleep(DISABLED_POLL);
                continue;
            }
            if let Some(version) = updater.download() {
                let _ = app.emit("update-ready", version);
                return;
            }
            std::thread::sleep(INTERVAL);
        }
    });
}

/// エラーの本文には URL やパスが入るので、種類だけを書く
fn kind(e: &Error) -> &'static str {
    match e {
        Error::Network(_) => "update failed: network",
        Error::Io(_) | Error::FileNotFound(_) => "update failed: file",
        Error::ChecksumInvalid(..) | Error::SizeInvalid(..) | Error::InvalidPackage(_) => {
            "update failed: package"
        }
        _ => "update failed: other",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_happens_when_not_installed() {
        let updater = Updater::new();
        assert!(updater.manager.is_none());
        assert_eq!(updater.download(), None);
        assert!(!updater.apply_after_exit());
        updater.apply_pending();
    }
}
