//! 検索の質を測る（docs/spec.md 6.5）。アプリと同じ検索を通し、data/eval.json の「出てほしい絵文字」が
//! 上位 10 件・40 件に入る割合を、検索語の種類ごとに出す。
//!   npm run data:eval             Gemini（検索語の数だけ問い合わせる）
//!   npm run data:eval -- --local  PC 内のモデル（通信しない）
//! 「（確認用）」の検索語は、--final を付けたときだけ、種類ごとの平均だけを出す。

use kotoemo_core::local::{Embedder, dev_path};
use kotoemo_core::{catalog::Catalog, gemini, local_index::LocalIndex, vectors, words::WordIndex};
use std::time::Instant;

#[derive(serde::Deserialize)]
struct Case {
    query: String,
    /// 検索語の種類。無ければ、調整に使っている基本の検索語
    #[serde(default = "basic")]
    kind: String,
    top10: Vec<String>,
    top40: Vec<String>,
}

fn basic() -> String {
    "基本".into()
}

/// 1 つの種類の、入った割合の合計
#[derive(Default)]
struct Sum {
    kind: String,
    count: usize,
    top10: f64,
    top40: f64,
    all: f64,
}

/// 意味の近い順の絵文字と、かかった時間（ミリ秒）
type Answer = (Vec<usize>, f64);

fn ask_local(cases: &[Case], catalog: &Catalog) -> Vec<Answer> {
    let embedder = Embedder::load(&dev_path()).expect("モデルが無ければ npm run model で取ってくる");
    let index = LocalIndex::embedded(catalog);
    cases
        .iter()
        .map(|c| {
            let started = Instant::now();
            let found = index.search(&embedder.embed(&c.query).expect("ベクトルにできない"));
            (found, started.elapsed().as_secs_f64() * 1000.0)
        })
        .collect()
}

/// 8 件ずつ並行して問い合わせる
fn ask_gemini(cases: &[Case], catalog: &Catalog) -> Vec<Answer> {
    let key = &std::env::var("GEMINI_API_KEY").unwrap_or_default();
    let index = &vectors::VectorIndex::embedded(catalog);
    let meta = &index.meta;
    let one = |c: &Case| {
        let started = Instant::now();
        let text = meta.query.replace("{}", &c.query);
        let v = gemini::embed(key, &meta.model, meta.dim, &text).expect("Gemini");
        let wait = started.elapsed().as_secs_f64() * 1000.0;
        (index.search(&vectors::quantize(&v)), wait)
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
    let local = std::env::args().any(|a| a == "--local");
    let last = std::env::args().any(|a| a == "--final");
    let mut cases: Vec<Case> = serde_json::from_str(include_str!("../../../data/eval.json")).unwrap();
    let hidden = |c: &Case| c.kind.contains("（確認用）");
    cases.retain(|c| last || !hidden(c));
    let catalog = Catalog::embedded();
    let words = WordIndex::new(&catalog);
    let answers = if local {
        ask_local(&cases, &catalog)
    } else {
        ask_gemini(&cases, &catalog)
    };
    let mut sums: Vec<Sum> = Vec::new();
    let mut waits = Vec::new();
    for (c, (found, wait)) in cases.iter().zip(answers) {
        waits.push(wait);
        let mut order = words.search(&c.query);
        for i in found {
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
        let at = sums.iter().position(|s| s.kind == c.kind).unwrap_or_else(|| {
            sums.push(Sum {
                kind: c.kind.clone(),
                ..Sum::default()
            });
            sums.len() - 1
        });
        let sum = &mut sums[at];
        sum.count += 1;
        sum.top10 += x / c.top10.len() as f64;
        sum.top40 += y / c.top40.len() as f64;
        sum.all += (x + y) / (c.top10.len() + c.top40.len()) as f64;
        if hidden(c) {
            continue;
        }
        println!(
            "{}\t{x}/{}\t{y}/{}\t{}",
            c.query,
            c.top10.len(),
            c.top40.len(),
            chars[..chars.len().min(30)].concat()
        );
    }
    waits.sort_by(f64::total_cmp);
    for s in &sums {
        let percent = |x: f64| x / s.count as f64 * 100.0;
        println!(
            "{}（{} 個）  上位10件 {:.1}%  上位40件 {:.1}%  合わせて {:.1}%",
            s.kind,
            s.count,
            percent(s.top10),
            percent(s.top40),
            percent(s.all)
        );
    }
    println!(
        "返事（ミリ秒） 中央 {:.1}  最大 {:.1}",
        waits[waits.len() / 2],
        waits[waits.len() - 1]
    );
}
