//! 設定・最近使った絵文字・検索履歴・調べた言葉のベクトルの保存。
//! 1 種類 1 ファイルの JSON。一時ファイルに書いて置き換え、壊れていたら退避して既定値で始める。

use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const MAX_RECENT: usize = 30;
pub const MAX_HISTORY: usize = 50;
const MAX_VECTORS: usize = 500;
/// これより長い入力は検索にも履歴にも使わない
pub const MAX_QUERY_CHARS: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tone {
    #[default]
    None,
    Light,
    MediumLight,
    Medium,
    MediumDark,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// 例: `Control+Alt+KeyE`
    pub shortcut: String,
    pub autostart: bool,
    pub always_on_top: bool,
    /// 選んだら、コピーに加えて、直前に使っていたアプリのカーソルのある所にも入れる
    pub insert: bool,
    /// 新しい版があるか、GitHub に確かめに行く
    pub check_updates: bool,
    /// API キーがあるとき、Gemini で探すか。切ると、キーがあっても PC の中だけで探す
    pub use_gemini: bool,
    pub tone: Tone,
    pub emoji_size: u32,
    pub width: u32,
    pub height: u32,
    /// 窓の左上（画面全体の座標、物理ピクセル）。まだ一度も隠していなければ無い
    pub position: Option<(i32, i32)>,
    /// 初回の案内を終えたか
    pub welcomed: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shortcut: "Control+Alt+KeyE".into(),
            autostart: false,
            always_on_top: true,
            insert: false,
            check_updates: true,
            use_gemini: true,
            tone: Tone::None,
            emoji_size: 24,
            width: 360,
            height: 413,
            position: None,
            welcomed: false,
        }
    }
}

impl Settings {
    pub fn clamped(mut self) -> Self {
        self.emoji_size = self.emoji_size.clamp(16, 96);
        self.width = self.width.clamp(360, 4000);
        self.height = self.height.clamp(320, 4000);
        if self.shortcut.trim().is_empty() {
            self.shortcut = Self::default().shortcut;
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedVector {
    query: String,
    vector: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct VectorFile {
    /// モデルか文の形が変わったら、前のベクトルは使えない
    key: String,
    items: Vec<CachedVector>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Access {
    ReadWrite,
    /// 読めなかった（ロック・権限）。中身は正しいかもしれないので、上書きしない
    ReadOnly,
}

struct Doc<T> {
    path: PathBuf,
    value: T,
    access: Access,
}

impl<T: Serialize + DeserializeOwned + Default> Doc<T> {
    fn open(dir: &Path, name: &str, problems: &mut Vec<String>) -> Self {
        let path = dir.join(name);
        // UTF-8 として読めないものも、JSON として読めないものと同じく、壊れたファイルとして扱う
        let parsed = retry(|| fs::read(&path)).map(|bytes| {
            let text = String::from_utf8(bytes).ok()?;
            serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
        });
        let (value, access) = match parsed {
            Ok(Some(v)) => (v, Access::ReadWrite),
            Ok(None) => {
                problems.push(name.to_string());
                let access = if set_aside(&path) {
                    Access::ReadWrite
                } else {
                    Access::ReadOnly
                };
                (T::default(), access)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => (T::default(), Access::ReadWrite),
            Err(_) => {
                problems.push(name.to_string());
                (T::default(), Access::ReadOnly)
            }
        };
        Self { path, value, access }
    }

    /// 保存できたときだけ、手元の値も差し替える
    fn replace(&mut self, next: T) -> io::Result<()> {
        if self.access == Access::ReadOnly {
            return Err(io::Error::other("起動時に読めなかったファイルには書かない"));
        }
        write_atomic(&self.path, &serde_json::to_vec(&next)?)?;
        self.value = next;
        Ok(())
    }
}

pub struct Store {
    settings: Doc<Settings>,
    recent: Doc<Vec<String>>,
    history: Doc<Vec<String>>,
    vectors: Doc<VectorFile>,
    /// 壊れていたか、読めなかったファイルの名前
    pub problems: Vec<String>,
}

impl Store {
    /// `vector_key` は、ベクトルの作り方を表す文字列（モデル・次元数・文の形）
    pub fn open(dir: &Path, vector_key: &str) -> Self {
        let _ = fs::create_dir_all(dir);
        let mut problems = Vec::new();
        let mut settings: Doc<Settings> = Doc::open(dir, "settings.json", &mut problems);
        settings.value = settings.value.clamped();
        let mut recent: Doc<Vec<String>> = Doc::open(dir, "recent.json", &mut problems);
        recent.value.truncate(MAX_RECENT);
        let mut history: Doc<Vec<String>> = Doc::open(dir, "history.json", &mut problems);
        history.value.truncate(MAX_HISTORY);
        let mut vectors: Doc<VectorFile> = Doc::open(dir, "query-vectors.json", &mut problems);
        if vectors.value.key != vector_key {
            vectors.value = VectorFile {
                key: vector_key.into(),
                items: Vec::new(),
            };
        }
        Self {
            settings,
            recent,
            history,
            vectors,
            problems,
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.settings.value
    }

    pub fn save_settings(&mut self, next: Settings) -> io::Result<()> {
        let next = next.clamped();
        if next == self.settings.value {
            Ok(())
        } else {
            self.settings.replace(next)
        }
    }

    pub fn recent(&self) -> &[String] {
        &self.recent.value
    }

    pub fn add_recent(&mut self, char: &str) -> io::Result<()> {
        self.recent
            .replace(to_front(&self.recent.value, char, MAX_RECENT))
    }

    pub fn clear_recent(&mut self) -> io::Result<()> {
        self.recent.replace(Vec::new())
    }

    pub fn history(&self) -> &[String] {
        &self.history.value
    }

    pub fn add_history(&mut self, query: &str) -> io::Result<()> {
        let query = query.trim();
        if query.is_empty() || query.chars().count() > MAX_QUERY_CHARS {
            return Ok(());
        }
        self.history
            .replace(to_front(&self.history.value, query, MAX_HISTORY))
    }

    /// 履歴から消した言葉は、保存したベクトルも消す。片方のファイルに書けなくても、もう片方は消す
    pub fn remove_history(&mut self, query: &str) -> io::Result<()> {
        let key = cache_key(query);
        let items = self
            .vectors
            .value
            .items
            .iter()
            .filter(|c| c.query != key)
            .cloned()
            .collect();
        let vectors = self.vectors.replace(VectorFile {
            key: self.vectors.value.key.clone(),
            items,
        });
        let history = self.history.replace(
            self.history
                .value
                .iter()
                .filter(|q| *q != query)
                .cloned()
                .collect(),
        );
        vectors.and(history)
    }

    pub fn clear_history(&mut self) -> io::Result<()> {
        let vectors = self.vectors.replace(VectorFile {
            key: self.vectors.value.key.clone(),
            items: Vec::new(),
        });
        let history = self.history.replace(Vec::new());
        vectors.and(history)
    }

    pub fn vector(&self, query: &str) -> Option<Vec<i8>> {
        let key = cache_key(query);
        let hit = self.vectors.value.items.iter().find(|c| c.query == key)?;
        Some(
            B64.decode(&hit.vector)
                .ok()?
                .into_iter()
                .map(|b| b as i8)
                .collect(),
        )
    }

    pub fn add_vector(&mut self, query: &str, vector: &[i8]) -> io::Result<()> {
        let key = cache_key(query);
        let bytes: Vec<u8> = vector.iter().map(|v| *v as u8).collect();
        let mut items = vec![CachedVector {
            query: key.clone(),
            vector: B64.encode(bytes),
        }];
        items.extend(
            self.vectors
                .value
                .items
                .iter()
                .filter(|c| c.query != key)
                .cloned(),
        );
        // 履歴の言葉は通信なしで検索し直せるようにするので、上限を超えたら、履歴に無いものの古い方から捨てる
        let mut over = items.len().saturating_sub(MAX_VECTORS);
        let mut kept = Vec::with_capacity(items.len());
        while let Some(item) = items.pop() {
            let in_history = self.history.value.iter().any(|q| cache_key(q) == item.query);
            if over > 0 && !in_history {
                over -= 1;
            } else {
                kept.push(item);
            }
        }
        kept.reverse();
        let items = kept;
        self.vectors.replace(VectorFile {
            key: self.vectors.value.key.clone(),
            items,
        })
    }
}

fn cache_key(query: &str) -> String {
    query.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn to_front(list: &[String], item: &str, max: usize) -> Vec<String> {
    let rest = list.iter().filter(|x| *x != item).cloned();
    std::iter::once(item.to_string()).chain(rest).take(max).collect()
}

/// Dropbox やウイルス対策が一瞬掴んでいるだけなら、少し待てば済む
fn retry<T>(mut f: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    for wait in [20, 50, 100, 200] {
        match f() {
            Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 33)) => {
                std::thread::sleep(Duration::from_millis(wait));
            }
            other => return other,
        }
    }
    f()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let written = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        retry(|| fs::rename(&tmp, path))
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

/// 壊れたファイルを `<名前>.bad.json`（重なれば番号つき）に移す。消さない
fn set_aside(path: &Path) -> bool {
    let to = (1..100)
        .map(|n| {
            path.with_extension(if n == 1 {
                "bad.json".into()
            } else {
                format!("bad-{n}.json")
            })
        })
        .find(|p| !p.exists());
    to.is_some_and(|to| retry(|| fs::rename(path, &to)).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn keeps_values_across_restarts() {
        let d = tempdir().unwrap();
        let mut s = Store::open(d.path(), "k");
        s.add_recent("✨").unwrap();
        s.add_recent("🎄").unwrap();
        s.add_recent("✨").unwrap();
        s.add_history("クリスマス").unwrap();
        s.add_vector("クリスマス", &[1, -2, 127]).unwrap();
        s.save_settings(Settings {
            emoji_size: 64,
            ..Default::default()
        })
        .unwrap();
        let s = Store::open(d.path(), "k");
        assert_eq!(s.recent(), ["✨", "🎄"]);
        assert_eq!(s.history(), ["クリスマス"]);
        assert_eq!(s.vector(" クリスマス "), Some(vec![1, -2, 127]));
        assert_eq!(s.settings().emoji_size, 64);
        assert!(s.problems.is_empty());
    }

    #[test]
    fn vectors_of_another_model_are_not_used() {
        let d = tempdir().unwrap();
        Store::open(d.path(), "old").add_vector("a", &[1]).unwrap();
        assert_eq!(Store::open(d.path(), "new").vector("a"), None);
    }

    #[test]
    fn removing_history_removes_the_vector() {
        let d = tempdir().unwrap();
        let mut s = Store::open(d.path(), "k");
        for q in ["a", "b"] {
            s.add_history(q).unwrap();
            s.add_vector(q, &[1]).unwrap();
        }
        s.remove_history("a").unwrap();
        assert_eq!(s.history(), ["b"]);
        assert_eq!(s.vector("a"), None);
        assert!(s.vector("b").is_some());
        s.clear_history().unwrap();
        assert!(s.history().is_empty() && s.vector("b").is_none());
    }

    #[test]
    fn vectors_of_the_history_are_kept_over_the_limit() {
        let d = tempdir().unwrap();
        let mut s = Store::open(d.path(), "k");
        s.vectors.value.items = (0..MAX_VECTORS)
            .map(|i| CachedVector {
                query: i.to_string(),
                vector: String::new(),
            })
            .collect();
        let oldest = (MAX_VECTORS - 1).to_string();
        s.add_history(&oldest).unwrap();
        s.add_vector("new", &[1]).unwrap();
        assert_eq!(s.vectors.value.items.len(), MAX_VECTORS);
        assert_eq!(s.vectors.value.items[0].query, "new");
        assert!(s.vector(&oldest).is_some());
        assert!(s.vector(&(MAX_VECTORS - 2).to_string()).is_none());
    }

    #[test]
    fn history_is_removed_even_if_the_vectors_cannot_be_written() {
        let d = tempdir().unwrap();
        let mut s = Store::open(d.path(), "k");
        s.add_history("a").unwrap();
        s.add_history("b").unwrap();
        s.vectors.access = Access::ReadOnly;
        assert!(s.remove_history("a").is_err());
        assert_eq!(s.history(), ["b"]);
        assert!(s.clear_history().is_err());
        assert!(s.history().is_empty());
    }

    #[test]
    fn a_file_that_is_not_text_is_set_aside() {
        let d = tempdir().unwrap();
        fs::write(d.path().join("history.json"), [0x82, 0xa0, 0xff]).unwrap();
        let mut s = Store::open(d.path(), "k");
        assert_eq!(s.problems, ["history.json"]);
        s.add_history("a").unwrap();
        assert_eq!(Store::open(d.path(), "k").history(), ["a"]);
    }

    #[test]
    fn limits_the_number_of_items() {
        let d = tempdir().unwrap();
        let mut s = Store::open(d.path(), "k");
        for i in 0..60 {
            s.add_recent(&i.to_string()).unwrap();
            s.add_history(&i.to_string()).unwrap();
        }
        assert_eq!((s.recent().len(), s.history().len()), (MAX_RECENT, MAX_HISTORY));
        assert_eq!(s.recent()[0], "59");
        s.add_history(&"あ".repeat(MAX_QUERY_CHARS + 1)).unwrap();
        assert_eq!(s.history()[0], "59");
    }

    #[test]
    fn broken_file_is_set_aside_and_defaults_are_used() {
        let d = tempdir().unwrap();
        let path = d.path().join("settings.json");
        fs::write(&path, "{ broken").unwrap();
        let mut s = Store::open(d.path(), "k");
        assert_eq!(*s.settings(), Settings::default());
        assert_eq!(s.problems, ["settings.json"]);
        assert_eq!(
            fs::read_to_string(d.path().join("settings.bad.json")).unwrap(),
            "{ broken"
        );
        s.save_settings(Settings {
            tone: Tone::Dark,
            ..Default::default()
        })
        .unwrap();
        assert_eq!(Store::open(d.path(), "k").settings().tone, Tone::Dark);
    }

    #[test]
    fn old_or_odd_settings_are_filled_and_clamped() {
        let d = tempdir().unwrap();
        fs::write(
            d.path().join("settings.json"),
            "\u{feff}{\"emojiSize\":9999,\"shortcut\":\" \"}",
        )
        .unwrap();
        let s = Store::open(d.path(), "k");
        assert_eq!(s.settings().emoji_size, 96);
        assert_eq!(s.settings().shortcut, "Control+Alt+KeyE");
        assert!(s.settings().always_on_top);
        assert!(!s.settings().insert);
        assert!(s.settings().check_updates);
        assert!(s.settings().use_gemini);
    }
}
