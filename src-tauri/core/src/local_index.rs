//! PC 内の意味検索で比べる、絵文字側のベクトル（docs/spec.md 6.3）。
//! data/local-vectors.* は examples/embed_local.rs が、アプリと同じ計算で作る。

use crate::catalog::Catalog;
use crate::local::{DIM, FILE};
use crate::phrases::{Phrases, length};
use crate::vectors::{Themes, dot, quantize, ranked};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 説明 2 通りと、連想するテーマの重み。Gemini の側（scripts/data/embed.mjs）と同じ
pub const WEIGHTS: [f32; 3] = [1.0, 1.0, 0.7];
/// 絵文字の言葉のうち、入力に近い方からこの数だけを平均する
const NEAR_WORDS: usize = 3;
/// 入力した言葉が、色の題材と同じ話だとみなす近さ
const SAME_THEME: f64 = 0.94;
/// 言葉の辞書の点の重み
const PHRASE_WEIGHT: f64 = 0.8;

#[derive(Serialize, Deserialize)]
pub struct Meta {
    pub model: String,
    /// 元にした文の指紋。説明文を直したのに作り直していないことを、テストで見つける
    pub source: String,
    pub chars: Vec<String>,
    /// 絵文字ごとの、言葉の番号
    pub words: Vec<Vec<usize>>,
    /// 1.0 を 8 ビットのいくつにしたか
    pub text_scale: f32,
    pub word_scale: f32,
}

pub struct LocalIndex {
    /// ベクトルの並び → 絵文字の番号
    emoji: Vec<usize>,
    words: Vec<Vec<usize>>,
    text_scale: f64,
    word_scale: f64,
    text_data: &'static [u8],
    word_data: &'static [u8],
    phrases: Phrases,
    themes: Themes,
}

impl LocalIndex {
    pub fn embedded(catalog: &Catalog) -> Self {
        Self::parse(
            include_str!("../../../data/local-vectors.json"),
            include_bytes!("../../../data/local-vectors.bin"),
            catalog,
        )
        .expect("同梱した PC 内の検索のデータが読めない")
    }

    /// `bytes` は、絵文字、言葉、辞書の言葉、色の題材の順に並ぶ
    fn parse(meta: &str, bytes: &'static [u8], catalog: &Catalog) -> Result<Self, String> {
        let meta: Meta = serde_json::from_str(meta).map_err(|e| e.to_string())?;
        if meta.model != FILE || meta.words.len() != meta.chars.len() {
            return Err("モデルか数が合わない".into());
        }
        let emoji = meta
            .chars
            .iter()
            .map(|c| {
                catalog
                    .position(c)
                    .ok_or_else(|| format!("一覧に無い絵文字のベクトルがある: {c}"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let count = meta.words.iter().flatten().max().map_or(0, |i| i + 1);
        let texts = emoji.len() * DIM;
        let words = count * DIM;
        let phrases = catalog.phrases.len() * DIM;
        if bytes.len() < texts + words + phrases || meta.words.iter().any(Vec::is_empty) {
            return Err("ベクトルの数と大きさが合わない".into());
        }
        let (text_data, rest) = bytes.split_at(texts);
        let (word_data, rest) = rest.split_at(words);
        let (phrase_data, theme_data) = rest.split_at(phrases);
        let names = catalog.phrases.iter().map(|p| p.word.as_str());
        Ok(Self {
            emoji,
            words: meta.words,
            text_scale: meta.text_scale.into(),
            word_scale: meta.word_scale.into(),
            text_data,
            word_data,
            phrases: Phrases::parse(names, DIM, phrase_data, catalog)?,
            themes: Themes::parse(theme_data, DIM, SAME_THEME, catalog)?,
        })
    }

    /// 近い順の、絵文字の番号。説明文との近さに、その絵文字の言葉のうち近いものとの近さと、言葉の辞書の点を足す
    pub fn search(&self, query: &[f32]) -> Vec<usize> {
        if query.len() != DIM {
            return Vec::new();
        }
        let query = quantize(query);
        let size = length(&query);
        let points = self.phrases.points(&query);
        let near = |data: &[u8], scale: f64| -> Vec<f64> {
            data.as_chunks::<DIM>()
                .0
                .iter()
                .map(|v| f64::from(dot(&query, v.iter().map(|b| *b as i8))) / (scale * size))
                .collect()
        };
        let texts = near(self.text_data, self.text_scale);
        let words = near(self.word_data, self.word_scale);
        let scored = texts
            .iter()
            .zip(&self.words)
            .zip(&self.emoji)
            .map(|((text, own), emoji)| {
                let mut best = [f64::NEG_INFINITY; NEAR_WORDS];
                for w in own {
                    let mut x = words[*w];
                    for b in &mut best {
                        if x > *b {
                            std::mem::swap(b, &mut x);
                        }
                    }
                }
                let used = own.len().min(NEAR_WORDS);
                let words = best[..used].iter().sum::<f64>() / used as f64;
                (text + words + PHRASE_WEIGHT * points[*emoji], *emoji)
            })
            .collect();
        ranked(scored, self.themes.find(&query))
    }
}

/// ベクトルの元になる文。作るときと、作り直し忘れを調べるときに使う
pub struct Source {
    pub chars: Vec<String>,
    /// 絵文字ごとの、説明 2 通りとテーマ
    pub texts: Vec<[String; 3]>,
    pub words: Vec<String>,
    pub words_of: Vec<Vec<usize>>,
    pub phrases: Vec<String>,
    pub themes: Vec<String>,
}

#[derive(Deserialize)]
struct Look {
    look: String,
    link: String,
    #[serde(default)]
    feel: String,
    #[serde(rename = "use")]
    scene: String,
    words: Vec<String>,
}

#[derive(Deserialize)]
struct Full {
    #[serde(flatten)]
    first: Look,
    alt: Look,
    themes: Vec<String>,
}

impl Look {
    fn text(&self) -> String {
        let feel = if self.feel.is_empty() {
            "なし"
        } else {
            &self.feel
        };
        format!(
            "見た目：{}。連想：{}。気持ち：{feel}。使う場面：{}。言葉：{}",
            self.look,
            self.link,
            self.scene,
            self.words.join("、")
        )
    }
}

impl Source {
    pub fn embedded(catalog: &Catalog) -> Self {
        let all: HashMap<String, Full> =
            serde_json::from_str(include_str!("../../../data/descriptions.json")).expect("説明文が読めない");
        let mut out = Self {
            chars: Vec::new(),
            texts: Vec::new(),
            words: Vec::new(),
            words_of: Vec::new(),
            phrases: catalog.phrases.iter().map(|p| p.word.clone()).collect(),
            themes: Themes::names(),
        };
        let mut numbers: HashMap<&str, usize> = HashMap::new();
        for e in &catalog.emojis {
            let Some(d) = all.get(&e.char) else { continue };
            out.chars.push(e.char.clone());
            out.texts
                .push([d.first.text(), d.alt.text(), d.themes.join("、")]);
            let mut own = Vec::new();
            for word in d
                .first
                .words
                .iter()
                .chain(&d.alt.words)
                .chain(&d.themes)
                .chain(&e.kw_ja)
            {
                let next = numbers.len();
                let i = *numbers.entry(word).or_insert(next);
                if i == out.words.len() {
                    out.words.push(word.clone());
                }
                if !own.contains(&i) {
                    own.push(i);
                }
            }
            out.words_of.push(own);
        }
        out
    }

    /// 文が 1 文字でも変われば変わる値（FNV-1a）
    pub fn fingerprint(&self) -> String {
        let texts = self.texts.iter().flatten();
        let all = self
            .chars
            .iter()
            .chain(texts)
            .chain(&self.words)
            .chain(&self.phrases)
            .chain(&self.themes);
        let mut hash = 0xcbf2_9ce4_8422_2325_u64;
        for b in all.flat_map(|s| s.bytes().chain([0])) {
            hash = (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
        }
        format!("{hash:016x}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local::{Embedder, dev_path};

    fn embedder() -> Embedder {
        Embedder::load(&dev_path()).expect("モデルが無ければ npm run model で取ってくる")
    }

    #[test]
    fn data_is_made_from_the_current_descriptions() {
        let meta: Meta = serde_json::from_str(include_str!("../../../data/local-vectors.json")).unwrap();
        let source = Source::embedded(&Catalog::embedded());
        assert_eq!(
            meta.source,
            source.fingerprint(),
            "npm run data:embed:local で作り直す"
        );
        assert_eq!(meta.chars, source.chars);
    }

    /// 8 ビットの計算は CPU の命令によって少し変わる。どの CPU でも、作ったときの値から離れないこと
    #[test]
    fn this_cpu_gives_the_same_vectors_as_the_bundled_data() {
        let catalog = Catalog::embedded();
        let index = LocalIndex::embedded(&catalog);
        let source = Source::embedded(&catalog);
        let embedder = embedder();
        for word in [
            "クリスマス",
            "キラキラ",
            "星",
            "嬉しい",
            "海",
            "寿司",
            "失恋",
            "christmas",
            "誕生日",
            "応援",
        ] {
            let i = source
                .words
                .iter()
                .position(|w| w == word)
                .unwrap_or_else(|| panic!("{word} が無い"));
            let bundled = index.word_data[i * DIM..(i + 1) * DIM].iter().map(|b| *b as i8);
            let now = quantize(&embedder.embed(word).unwrap());
            let length = |v: &[i8]| f64::from(dot(v, v.iter().copied())).sqrt();
            let old: Vec<i8> = bundled.collect();
            let near = f64::from(dot(&now, old.iter().copied())) / (length(&now) * length(&old));
            println!("{word} {near:.4}");
            assert!(near >= 0.98, "{word} {near}");
        }
    }

    #[test]
    fn finds_related_emoji_without_network() {
        let catalog = Catalog::embedded();
        let index = LocalIndex::embedded(&catalog);
        let embedder = embedder();
        let found = |q: &str| -> Vec<&str> {
            index
                .search(&embedder.embed(q).unwrap())
                .into_iter()
                .map(|i| catalog.emojis[i].char.as_str())
                .collect()
        };
        let christmas = found("クリスマス");
        assert_eq!(christmas.len(), crate::vectors::MAX_RESULTS);
        for c in ["🎄", "🎅", "🎁", "🔴", "🟢"] {
            assert!(christmas.contains(&c), "{c}");
        }
        assert!(found("お金がない")[..10].contains(&"💸"));
        assert!(index.search(&[1.0, 2.0]).is_empty());
    }
}
