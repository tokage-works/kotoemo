//! PC 内の意味検索。モデルは、窓を出している間と、隠してからしばらくだけメモリーに置く。
//! ゲームなどと一緒に使う人が多いので、使っていない間は場所を取らない。

use crate::{App, commands, log};
use kotoemo_core::catalog::Catalog;
use kotoemo_core::local::Embedder;
use kotoemo_core::local_index::LocalIndex;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// 窓を隠してから、モデルをメモリーから外すまで
const KEEP: Duration = Duration::from_secs(5 * 60);

pub struct Local {
    index: LocalIndex,
    model: Mutex<Option<Embedder>>,
    shown: Mutex<Sender<bool>>,
}

/// 配布版では exe の隣。開発版では scripts/model.mjs の保存先
fn path() -> PathBuf {
    if cfg!(debug_assertions) {
        return kotoemo_core::local::dev_path();
    }
    let exe = std::env::current_exe().unwrap_or_default();
    exe.with_file_name("model").join(kotoemo_core::local::FILE)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Local {
    pub fn new(catalog: &Catalog) -> (Self, Receiver<bool>) {
        let (sender, receiver) = channel();
        let local = Self {
            index: LocalIndex::embedded(catalog),
            model: Mutex::new(None),
            shown: Mutex::new(sender),
        };
        (local, receiver)
    }

    /// 近い順の、絵文字の番号。モデルを読めないか動かせなければ None
    pub fn search(&self, query: &str) -> Option<Vec<usize>> {
        let mut model = lock(&self.model);
        let found = load(&mut model).and_then(|e| e.embed(query));
        drop(model);
        match found {
            Ok(v) => Some(self.index.search(&v)),
            Err(why) => {
                log::failure("local search", why);
                None
            }
        }
    }

    /// 窓を出したか、隠したか。待たずに戻る
    pub fn window_shown(&self, shown: bool) {
        let _ = lock(&self.shown).send(shown);
    }
}

fn load(model: &mut Option<Embedder>) -> Result<&Embedder, &'static str> {
    if model.is_none() {
        *model = Some(Embedder::load(&path())?);
    }
    model.as_ref().ok_or("モデルを読めない")
}

/// 窓を出したらモデルを読んでおき、隠してしばらくたったら外す
pub fn watch(app: AppHandle, shown: Receiver<bool>) {
    std::thread::spawn(move || {
        let mut hidden = false;
        loop {
            let next = if hidden {
                shown.recv_timeout(KEEP)
            } else {
                shown.recv().map_err(|_| RecvTimeoutError::Disconnected)
            };
            let state = app.state::<App>();
            let model = &state.local.model;
            match next {
                Ok(true) => {
                    hidden = false;
                    // Gemini で探す人には、失敗して切り替えるまで要らない
                    if !commands::uses_gemini(&state) {
                        // 読めなければ、検索したときにもう一度試して知らせる
                        let _ = load(&mut lock(model));
                    }
                }
                Ok(false) => hidden = true,
                Err(RecvTimeoutError::Timeout) => {
                    hidden = false;
                    *lock(model) = None;
                }
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    });
}
