//! ruri-v3-30m の語の区切り方（Unigram）。辞書は scripts/data/vocab.mjs が作る data/ruri-vocab.bin。
//!
//! `tokenizers` クレートは、この辞書を読むだけで 100MB ほどメモリーを使う。要るのは区切る所だけなので、
//! 並べ替えた語の一覧を exe に埋め込んだまま二分探索する。

/// 文の始まりと終わり
const BOS: i32 = 1;
const EOS: i32 = 2;
/// 辞書に無い文字の点数は、いちばん低い語よりさらにこれだけ低くする（sentencepiece と同じ）
const UNKNOWN_PENALTY: f64 = 10.0;

pub struct Tokenizer {
    /// 語ごとに 12 バイト（番号、点数、文字列の始まり）。文字列の順に並ぶ
    table: &'static [u8],
    text: &'static [u8],
    /// 辞書に無い文字を分けるときの、1 バイトごとの番号
    bytes: [i32; 256],
    unknown: f64,
}

fn number(bytes: &[u8], at: usize) -> [u8; 4] {
    [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]
}

impl Tokenizer {
    pub fn embedded() -> Self {
        Self::parse(include_bytes!("../../../data/ruri-vocab.bin"))
    }

    fn parse(file: &'static [u8]) -> Self {
        let count = u32::from_le_bytes(number(file, 0)) as usize;
        let (table, text) = file[4..].split_at(count * 12);
        let mut found = Self {
            table,
            text,
            bytes: [0; 256],
            unknown: 0.0,
        };
        let lowest = (0..count).map(|i| found.score(i)).fold(f64::INFINITY, f64::min);
        found.unknown = lowest - UNKNOWN_PENALTY;
        for b in 0..=255u8 {
            let word = format!("<0x{b:02X}>");
            let i = found
                .find(word.as_bytes(), 0..count)
                .expect("辞書に 1 バイトの語が無い");
            found.bytes[usize::from(b)] = found.id(i);
        }
        found
    }

    fn len(&self) -> usize {
        self.table.len() / 12
    }

    fn id(&self, i: usize) -> i32 {
        i32::from_le_bytes(number(self.table, i * 12))
    }

    fn score(&self, i: usize) -> f64 {
        f64::from(f32::from_le_bytes(number(self.table, i * 12 + 4)))
    }

    fn start(&self, i: usize) -> usize {
        if i == self.len() {
            return self.text.len();
        }
        u32::from_le_bytes(number(self.table, i * 12 + 8)) as usize
    }

    fn word(&self, i: usize) -> &[u8] {
        &self.text[self.start(i)..self.start(i + 1)]
    }

    /// 範囲の中で、条件を満たさなくなる最初の場所
    fn partition(&self, range: std::ops::Range<usize>, before: impl Fn(&[u8]) -> bool) -> usize {
        let (mut low, mut high) = (range.start, range.end);
        while low < high {
            let mid = low + (high - low) / 2;
            if before(self.word(mid)) {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        low
    }

    fn find(&self, word: &[u8], range: std::ops::Range<usize>) -> Option<usize> {
        let end = range.end;
        let i = self.partition(range, |w| w < word);
        (i < end && self.word(i) == word).then_some(i)
    }

    /// 点数の合計がいちばん高くなる区切り方を選び、番号の並びにする。前後に文の始まりと終わりを付ける
    pub fn encode(&self, text: &str) -> Vec<i32> {
        let text = text.replace(' ', "▁");
        /// そこまでのいちばん良い区切り方。`word` が None なら辞書に無い文字
        #[derive(Clone, Copy)]
        struct Best {
            score: f64,
            from: usize,
            word: Option<usize>,
        }
        let mut best: Vec<Option<Best>> = vec![None; text.len() + 1];
        let offer = |best: &mut Vec<Option<Best>>, at: usize, new: Best| {
            if best[at].is_none_or(|old| new.score > old.score) {
                best[at] = Some(new);
            }
        };
        for (from, first) in text.char_indices() {
            let so_far = best[from].map_or(0.0, |b| b.score);
            let rest = &text[from..];
            let mut range = 0..self.len();
            let mut single = false;
            for (at, c) in rest.char_indices() {
                let word = &rest.as_bytes()[..at + c.len_utf8()];
                // この文字列で始まる語だけに絞っていく
                let low = self.partition(range.clone(), |w| w < word);
                let high = self.partition(low..range.end, |w| w.starts_with(word));
                range = low..high;
                if range.is_empty() {
                    break;
                }
                if self.word(low) == word {
                    single |= at == 0;
                    let score = so_far + self.score(low);
                    offer(
                        &mut best,
                        from + word.len(),
                        Best {
                            score,
                            from,
                            word: Some(low),
                        },
                    );
                }
            }
            if !single {
                let score = so_far + self.unknown;
                offer(
                    &mut best,
                    from + first.len_utf8(),
                    Best {
                        score,
                        from,
                        word: None,
                    },
                );
            }
        }
        let mut ids = vec![EOS];
        let mut at = text.len();
        while at > 0 {
            let b = best[at].expect("どの文字の後ろにも区切り方がある");
            match b.word {
                Some(i) => ids.push(self.id(i)),
                None => ids.extend(
                    text.as_bytes()[b.from..at]
                        .iter()
                        .rev()
                        .map(|x| self.bytes[usize::from(*x)]),
                ),
            }
            at = b.from;
        }
        ids.push(BOS);
        ids.reverse();
        ids
    }
}
