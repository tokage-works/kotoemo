//! 同梱する絵文字の一覧。元は scripts/data で作る data/*.json。

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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

pub struct Catalog {
    pub emojis: Vec<Emoji>,
    /// `emojis` と同じ並び。説明が無いもの（国や地域の旗）は None
    pub descriptions: Vec<Option<Description>>,
}

#[derive(Deserialize)]
struct EmojiFile {
    emojis: Vec<Emoji>,
}

impl Catalog {
    pub fn parse(emoji_json: &str, descriptions_json: &str) -> serde_json::Result<Self> {
        let emojis = serde_json::from_str::<EmojiFile>(emoji_json)?.emojis;
        let mut all: HashMap<String, Description> = serde_json::from_str(descriptions_json)?;
        let descriptions = emojis.iter().map(|e| all.remove(&e.char)).collect();
        Ok(Self { emojis, descriptions })
    }

    /// exe に埋め込んだデータ。壊れていないことはテストで確かめる
    pub fn embedded() -> Self {
        Self::parse(
            include_str!("../../../data/emoji.json"),
            include_str!("../../../data/descriptions.json"),
        )
        .expect("同梱した絵文字のデータが読めない")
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
