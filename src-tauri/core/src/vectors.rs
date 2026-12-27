//! 意味の近さ（docs/spec.md 6.3、6.4）。絵文字のベクトルは 8 ビットに縮めて同梱する。

use crate::catalog::Catalog;
use serde::Deserialize;

/// 意味が近いものを出す数
pub const MAX_RESULTS: usize = 60;

/// 入力した言葉が、色の題材と同じ話だとみなす近さ。「聖夜」と「クリスマス」で 0.945、
/// 「会議」のような関係の無い言葉は、いちばん近い題材でも 0.9 に届かない
const SAME_THEME: f64 = 0.94;
/// 似合う色の丸とハートを差し込む場所。直接の連想より後ろに置く
const COLOR_AT: usize = 24;

/// 「クリスマスなら赤と緑」のような、題材と、似合う色の絵文字（data/colors.json）
#[derive(Deserialize)]
struct ColorTheme {
    theme: String,
    chars: Vec<String>,
}

/// 色の題材と、そのベクトル。題材は共通で、ベクトルはモデルごとに違う
pub struct Themes {
    chars: Vec<Vec<usize>>,
    data: Vec<i8>,
    dim: usize,
    /// 入力した言葉が、題材と同じ話だとみなす近さ
    same: f64,
}

impl Themes {
    fn list() -> Vec<ColorTheme> {
        serde_json::from_str(include_str!("../../../data/color-vectors.json")).expect("色の題材が読めない")
    }

    pub fn names() -> Vec<String> {
        Self::list().into_iter().map(|t| t.theme).collect()
    }

    pub fn parse(bytes: &[u8], dim: usize, same: f64, catalog: &Catalog) -> Result<Self, String> {
        let list = Self::list();
        if bytes.len() != list.len() * dim {
            return Err("色の題材の数と大きさが合わない".into());
        }
        let chars = list
            .iter()
            .map(|t| {
                t.chars
                    .iter()
                    .map(|c| catalog.position(c))
                    .collect::<Option<_>>()
                    .ok_or_else(|| format!("一覧に無い色の絵文字がある: {}", t.theme))
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            chars,
            data: bytes.iter().map(|b| *b as i8).collect(),
            dim,
            same,
        })
    }

    /// 入力した言葉と同じ話の題材があれば、似合う色の絵文字
    pub fn find(&self, query: &[i8]) -> &[usize] {
        let length = |v: &[i8]| f64::from(dot(v, v.iter().copied())).sqrt();
        let size = length(query);
        self.data
            .chunks_exact(self.dim)
            .zip(&self.chars)
            .map(|(v, chars)| {
                let near = f64::from(dot(query, v.iter().copied())) / (size * length(v)).max(1.0);
                (near, chars)
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .filter(|(near, _)| *near >= self.same)
            .map_or(&[], |(_, chars)| chars)
    }
}

/// 点数の高い順に並べ、直接の連想の後ろに色を差し込む
pub fn ranked(mut scored: Vec<(f64, usize)>, colors: &[usize]) -> Vec<usize> {
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut order: Vec<usize> = scored.into_iter().take(MAX_RESULTS).map(|(_, e)| e).collect();
    let near = &order[..COLOR_AT.min(order.len())];
    let colors: Vec<usize> = colors.iter().copied().filter(|c| !near.contains(c)).collect();
    let at = near.len();
    let mut rest = order.split_off(at);
    rest.retain(|e| !colors.contains(e));
    order.extend(colors);
    order.extend(rest);
    order.truncate(MAX_RESULTS);
    order
}

#[derive(Debug, Clone, Deserialize)]
pub struct Meta {
    pub model: String,
    pub dim: usize,
    /// 入力した言葉をベクトルにするときの文。`{}` に言葉が入る
    pub query: String,
    pub chars: Vec<String>,
}

pub struct VectorIndex {
    pub meta: Meta,
    data: Vec<i8>,
    /// ベクトルの並び → 絵文字の番号
    emoji: Vec<usize>,
    themes: Themes,
}

/// 入力した言葉のベクトルを縮める。並べる順番は向きだけで決まるので、いちばん大きな成分を 127 にする
pub fn quantize(v: &[f32]) -> Vec<i8> {
    let max = v.iter().fold(0.0f32, |m, x| m.max(x.abs()));
    if max == 0.0 {
        return vec![0; v.len()];
    }
    v.iter().map(|x| (x / max * 127.0).round() as i8).collect()
}

impl VectorIndex {
    pub fn parse(
        meta_json: &str,
        bytes: &[u8],
        theme_bytes: &[u8],
        catalog: &Catalog,
    ) -> Result<Self, String> {
        let meta: Meta = serde_json::from_str(meta_json).map_err(|e| e.to_string())?;
        if meta.dim == 0 || bytes.len() != meta.chars.len() * meta.dim {
            return Err("ベクトルの数と大きさが合わない".into());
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
        let data: Vec<i8> = bytes.iter().map(|b| *b as i8).collect();
        let themes = Themes::parse(theme_bytes, meta.dim, SAME_THEME, catalog)?;
        Ok(Self {
            meta,
            data,
            emoji,
            themes,
        })
    }

    pub fn embedded(catalog: &Catalog) -> Self {
        Self::parse(
            include_str!("../../../data/vectors.json"),
            include_bytes!("../../../data/vectors.bin"),
            include_bytes!("../../../data/color-vectors.bin"),
            catalog,
        )
        .expect("同梱したベクトルが読めない")
    }

    /// 近い順の、絵文字の番号。次元数の違うベクトルは比べない。
    /// 絵文字の側の長さは、説明どうしの向きがそろっているほど長く、わざとそろえていない（scripts/data/embed.mjs）
    pub fn search(&self, query: &[i8]) -> Vec<usize> {
        if query.len() != self.meta.dim {
            return Vec::new();
        }
        let scored = self
            .data
            .chunks_exact(self.meta.dim)
            .zip(&self.emoji)
            .map(|(v, e)| (f64::from(dot(query, v.iter().copied())), *e))
            .collect();
        ranked(scored, self.themes.find(query))
    }
}

pub fn dot(a: &[i8], b: impl Iterator<Item = i8>) -> i32 {
    a.iter().zip(b).map(|(x, y)| i32::from(*x) * i32::from(y)).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_vectors_cover_every_described_emoji() {
        let c = Catalog::embedded();
        let v = VectorIndex::embedded(&c);
        let described = c.descriptions.iter().filter(|d| d.is_some()).count();
        assert_eq!(v.meta.chars.len(), described);
        assert!(v.meta.query.contains("{}"));
    }

    #[test]
    fn nearest_to_its_own_vector_is_itself_or_close() {
        let c = Catalog::embedded();
        let v = VectorIndex::embedded(&c);
        for i in [0, 100, 700] {
            let own = &v.data[i * v.meta.dim..(i + 1) * v.meta.dim];
            assert!(v.search(own)[..3].contains(&v.emoji[i]));
        }
    }

    #[test]
    fn colors_of_the_theme_come_after_the_closest_ones() {
        let c = Catalog::embedded();
        let v = VectorIndex::embedded(&c);
        let at = Themes::names().iter().position(|t| t == "クリスマス").unwrap();
        let found = v.search(&v.themes.data[at * v.meta.dim..(at + 1) * v.meta.dim]);
        let place = |ch: &str| found.iter().position(|i| c.emojis[*i].char == ch);
        assert!(place("🎄").unwrap() < 10);
        assert_eq!(place("🔴"), Some(COLOR_AT));
        assert_eq!(place("🟢"), Some(COLOR_AT + 1));
        assert_eq!(found.len(), MAX_RESULTS);
        let mut unique = found.clone();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), found.len());
        assert!(v.themes.find(&vec![1; v.meta.dim]).is_empty());
    }

    #[test]
    fn wrong_size_returns_nothing() {
        let c = Catalog::embedded();
        assert!(VectorIndex::embedded(&c).search(&[1, 2, 3]).is_empty());
    }

    #[test]
    fn quantize_keeps_direction() {
        assert_eq!(quantize(&[0.5, -1.0, 0.0]), vec![64, -127, 0]);
        assert_eq!(quantize(&[0.0, 0.0]), vec![0, 0]);
    }
}
