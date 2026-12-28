//! PC 内の意味検索で比べる、絵文字側のベクトルを作り、data/local-vectors.* に書く（docs/spec.md 6.3）。
//! 使い方: npm run data:embed:local（通信しない）

use kotoemo_core::catalog::Catalog;
use kotoemo_core::local::{DIM, Embedder, FILE, dev_path};
use kotoemo_core::local_index::{Meta, Source, WEIGHTS};
use std::fs;

/// 全部のベクトルを同じ倍率で 8 ビットに縮める。長さの差を残すため
fn shrink(vectors: &[Vec<f32>]) -> (f32, Vec<u8>) {
    let max = vectors.iter().flatten().fold(0.0f32, |m, x| m.max(x.abs()));
    let scale = 127.0 / max;
    let bytes = vectors
        .iter()
        .flatten()
        .map(|x| (x * scale).round() as i8 as u8)
        .collect();
    (scale, bytes)
}

fn main() {
    let source = Source::embedded(&Catalog::embedded());
    let path = dev_path();
    // 1 つの計算は 1 本のスレッドで動くので、分けて並行に動かす
    let threads = std::thread::available_parallelism().map_or(1, |n| (n.get() / 2).max(1));
    let all = |texts: &[&str]| -> Vec<Vec<f32>> {
        let size = texts.len().div_ceil(threads).max(1);
        std::thread::scope(|s| {
            let jobs: Vec<_> = texts
                .chunks(size)
                .map(|part| {
                    s.spawn(|| {
                        let e = Embedder::load(&path).expect("モデルが無ければ npm run model で取ってくる");
                        part.iter()
                            .map(|t| e.embed(t).expect("ベクトルにできない"))
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            jobs.into_iter().flat_map(|j| j.join().unwrap()).collect()
        })
    };
    let strs = |list: &[String]| all(&list.iter().map(String::as_str).collect::<Vec<_>>());

    let parts = all(&source
        .texts
        .iter()
        .flatten()
        .map(String::as_str)
        .collect::<Vec<_>>());
    let total: f32 = WEIGHTS.iter().sum();
    let texts: Vec<Vec<f32>> = parts
        .as_chunks::<{ WEIGHTS.len() }>()
        .0
        .iter()
        .map(|p| {
            (0..DIM)
                .map(|i| p.iter().zip(WEIGHTS).map(|(v, w)| v[i] * w).sum::<f32>() / total)
                .collect()
        })
        .collect();
    let (text_scale, mut bytes) = shrink(&texts);
    let (word_scale, words) = shrink(&strs(&source.words));
    let (_, phrases) = shrink(&strs(&source.phrases));
    let (_, themes) = shrink(&strs(&source.themes));
    bytes.extend(words);
    bytes.extend(phrases);
    bytes.extend(themes);
    let meta = Meta {
        model: FILE.into(),
        source: source.fingerprint(),
        chars: source.chars,
        words: source.words_of,
        text_scale,
        word_scale,
    };
    fs::write("data/local-vectors.bin", &bytes).unwrap();
    fs::write(
        "data/local-vectors.json",
        serde_json::to_string(&meta).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "絵文字 {} 個、言葉 {} 個、辞書の言葉 {} 個、{:.1} MB",
        meta.chars.len(),
        source.words.len(),
        source.phrases.len(),
        bytes.len() as f64 / 1e6
    );
}
