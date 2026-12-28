//! 同梱する絵文字の一覧。元は scripts/data で作る data/*.json。

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Variant {
    pub char: String,
    pub ja: String,
    pub version: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Emoji {
    pub char: String,
    pub ja: String,
    pub en: String,
    pub kw_ja: Vec<String>,
    pub kw_en: Vec<String>,
    pub group: String,
    pub version: f32,
    pub variants: Vec<Variant>,
}

/// 検索用の説明のうち、言葉の一致に使う部分
#[derive(Debug, Deserialize)]
pub struct Description {
    pub words: Vec<String>,
}

/// 言葉の辞書（data/phrases.json）の 1 語。俗語、場面の言い回し、普通の言葉がある
pub struct Phrase {
    pub word: String,
    /// 書き方の違いや、略した形
    pub alias: Vec<String>,
    /// 俗語か（意味の説明が付いているか）
    pub slang: bool,
    /// 合う順の、絵文字の番号。常駐中ずっと持つので小さくし、検索の側とも共有する
    pub emojis: Arc<[u16]>,
}

#[derive(Deserialize)]
struct PhraseEntry {
    #[serde(default)]
    alias: Vec<String>,
    mean: Option<String>,
    chars: String,
}

pub struct Catalog {
    pub emojis: Vec<Emoji>,
    /// 言葉の順に並ぶ
    pub phrases: Vec<Phrase>,
    /// `emojis` と同じ並び。説明が無いもの（国や地域の旗）は None
    pub descriptions: Vec<Option<Description>>,
}

#[derive(Deserialize)]
struct EmojiFile {
    emojis: Vec<Emoji>,
}

impl Catalog {
    pub fn parse(emoji_json: &str, descriptions_json: &str, phrases_json: &str) -> serde_json::Result<Self> {
        let emojis = serde_json::from_str::<EmojiFile>(emoji_json)?.emojis;
        let mut all: HashMap<String, Description> = serde_json::from_str(descriptions_json)?;
        let descriptions = emojis.iter().map(|e| all.remove(&e.char)).collect();
        let numbers: HashMap<&str, u16> = emojis
            .iter()
            .zip(0..)
            .map(|(e, i)| (e.char.as_str(), i))
            .collect();
        let phrases = serde_json::from_str::<BTreeMap<String, PhraseEntry>>(phrases_json)?
            .into_iter()
            .map(|(word, p)| Phrase {
                word,
                alias: p.alias,
                slang: p.mean.is_some(),
                emojis: p
                    .chars
                    .split(' ')
                    .filter_map(|c| numbers.get(c).copied())
                    .collect(),
            })
            .collect();
        Ok(Self {
            emojis,
            phrases,
            descriptions,
        })
    }

    /// exe に埋め込んだデータ。壊れていないことはテストで確かめる
    pub fn embedded() -> Self {
        Self::parse(
            include_str!("../../../data/emoji.json"),
            include_str!("../../../data/descriptions.json"),
            include_str!("../../../data/phrases.json"),
        )
        .expect("同梱した絵文字のデータが読めない")
    }

    pub fn phrase(&self, word: &str) -> Option<&Phrase> {
        let i = self
            .phrases
            .binary_search_by(|p| p.word.as_str().cmp(word))
            .ok()?;
        self.phrases.get(i)
    }

    pub fn position(&self, char: &str) -> Option<usize> {
        self.emojis.iter().position(|e| e.char == char)
    }

    /// 基本の形か、肌の色などの違いとして一覧にある文字か
    pub fn contains(&self, char: &str) -> bool {
        self.emojis
            .iter()
            .any(|e| e.char == char || e.variants.iter().any(|v| v.char == char))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// 読み込むときは一覧に無い文字を飛ばすので、手直しの間違いはここで見つける
    #[test]
    fn phrases_use_known_emojis_once() {
        let all: BTreeMap<String, PhraseEntry> =
            serde_json::from_str(include_str!("../../../data/phrases.json")).unwrap();
        let c = Catalog::embedded();
        let known: HashSet<&str> = c.emojis.iter().map(|e| e.char.as_str()).collect();
        for (word, p) in &all {
            let mut seen = HashSet::new();
            for char in p.chars.split(' ') {
                assert!(known.contains(char), "{word} の {char} が data/emoji.json に無い");
                assert!(seen.insert(char), "{word} に {char} が 2 つある");
            }
        }
    }
}
