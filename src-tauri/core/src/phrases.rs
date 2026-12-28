//! 言葉の辞書（data/phrases.json）で、入力に近い言葉の絵文字に点を付ける（docs/spec.md 6.3）。
//! 俗語や長い言い回しのように、絵文字の説明文と直接は比べにくい言葉を補う。

use crate::catalog::Catalog;
use crate::vectors::dot;
use std::sync::Arc;

/// 入力に近い言葉を、この数だけ見る
const NEAR: usize = 20;
/// いちばん近い言葉との差がこれだけ開くごとに、重みを約 1/3 にする
const FADE: f64 = 0.02;
/// 小さいほど、合う順の前の方の絵文字だけを強くする
const RANK: f64 = 5.0;

pub struct Phrases {
    dim: usize,
    data: &'static [u8],
    /// ベクトルと同じ並びの、合う順の絵文字の番号
    emojis: Vec<Arc<[u16]>>,
    all: usize,
}

pub fn length(v: &[i8]) -> f64 {
    f64::from(dot(v, v.iter().copied())).sqrt().max(1.0)
}

fn signed(v: &[u8]) -> impl Iterator<Item = i8> + '_ {
    v.iter().map(|b| *b as i8)
}

fn size_of(v: &[u8]) -> f64 {
    let sum: i32 = signed(v).map(|x| i32::from(x) * i32::from(x)).sum();
    f64::from(sum).sqrt().max(1.0)
}

impl Phrases {
    /// `words` は、ベクトルの並びの順の、辞書の言葉
    pub fn parse<'a>(
        words: impl Iterator<Item = &'a str>,
        dim: usize,
        bytes: &'static [u8],
        catalog: &Catalog,
    ) -> Result<Self, String> {
        let emojis = words
            .map(|w| {
                catalog
                    .phrase(w)
                    .map(|p| p.emojis.clone())
                    .ok_or_else(|| format!("辞書に無い言葉のベクトルがある: {w}"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        if dim == 0 || bytes.len() != emojis.len() * dim {
            return Err("辞書の言葉の数と大きさが合わない".into());
        }
        Ok(Self {
            dim,
            data: bytes,
            emojis,
            all: catalog.emojis.len(),
        })
    }

    /// 絵文字の番号ごとの点（0〜1）。入力のベクトルが長ければ、辞書と同じ次元までを使う
    pub fn points(&self, query: &[i8]) -> Vec<f64> {
        let query = &query[..self.dim.min(query.len())];
        let size = length(query);
        let mut near: Vec<(f64, &Arc<[u16]>)> = self
            .data
            .chunks_exact(self.dim)
            .zip(&self.emojis)
            .map(|(v, emojis)| {
                let near = f64::from(dot(query, signed(v))) / (size * size_of(v));
                (near, emojis)
            })
            .collect();
        near.sort_by(|a, b| b.0.total_cmp(&a.0));
        near.truncate(NEAR);
        let mut points = vec![0.0; self.all];
        let Some(best) = near.first().map(|n| n.0) else {
            return points;
        };
        let weights: Vec<f64> = near.iter().map(|n| ((n.0 - best) / FADE).exp()).collect();
        let total: f64 = weights.iter().sum();
        for ((_, emojis), weight) in near.iter().zip(&weights) {
            for (rank, e) in emojis.iter().enumerate() {
                points[usize::from(*e)] += weight / total * RANK / (RANK + rank as f64);
            }
        }
        points
    }
}
