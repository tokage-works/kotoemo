//! 検索の質を測る（docs/spec.md 6.5）。アプリと同じ検索を通し、data/eval.json の「出てほしい絵文字」が
//! 上位 10 件・40 件に入る割合を出す。使い方: npm run data:eval（Gemini に検索語の数だけ問い合わせる）

use kotoemo_core::{catalog::Catalog, gemini, vectors, words::WordIndex};
use std::time::Instant;

#[derive(serde::Deserialize)]
struct Case {
    query: String,
    top10: Vec<String>,
    top40: Vec<String>,
}

/// 8 件ずつ並行して問い合わせ、ベクトルとかかった時間を返す
fn ask(cases: &[Case], key: &str, meta: &vectors::Meta) -> Vec<(Vec<f32>, u128)> {
    let one = |c: &Case| {
        let started = Instant::now();
        let text = meta.query.replace("{}", &c.query);
        let v = gemini::embed(key, &meta.model, meta.dim, &text).expect("Gemini");
        (v, started.elapsed().as_millis())
    };
    cases
        .chunks(8)
        .flat_map(|chunk| {
            std::thread::scope(|s| {
                let jobs: Vec<_> = chunk.iter().map(|c| s.spawn(|| one(c))).collect();
                jobs.into_iter().map(|j| j.join().unwrap()).collect::<Vec<_>>()
            })
        })
        .collect()
}

fn main() {
    let key = std::env::var("GEMINI_API_KEY").unwrap_or_default();
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../data/eval.json")).unwrap();
    let catalog = Catalog::embedded();
    let words = WordIndex::new(&catalog);
    let index = vectors::VectorIndex::embedded(&catalog);
    let (mut a, mut b, mut all) = (0.0, 0.0, 0.0);
    let mut waits = Vec::new();
    for (c, (v, wait)) in cases.iter().zip(ask(&cases, &key, &index.meta)) {
        waits.push(wait);
        let mut order = words.search(&c.query);
        for i in index.search(&vectors::quantize(&v)) {
            if !order.contains(&i) {
                order.push(i);
            }
        }
        let chars: Vec<&str> = order.iter().map(|i| catalog.emojis[*i].char.as_str()).collect();
        let within = |want: &[String], n: usize| {
            want.iter()
                .filter(|w| chars.iter().take(n).any(|x| x == w))
                .count() as f64
        };
        let (x, y) = (within(&c.top10, 10), within(&c.top40, 40));
        a += x / c.top10.len() as f64;
        b += y / c.top40.len() as f64;
        all += (x + y) / (c.top10.len() + c.top40.len()) as f64;
        println!(
            "{}\t{x}/{}\t{y}/{}\t{}",
            c.query,
            c.top10.len(),
            c.top40.len(),
            chars[..chars.len().min(30)].concat()
        );
    }
    let n = cases.len() as f64;
    waits.sort_unstable();
    println!(
        "上位10件 {:.1}%  上位40件 {:.1}%  合わせて {:.1}%",
        a / n * 100.0,
        b / n * 100.0,
        all / n * 100.0
    );
    println!(
        "Gemini の返事（ミリ秒） 中央 {}  最大 {}",
        waits[waits.len() / 2],
        waits[waits.len() - 1]
    );
}
