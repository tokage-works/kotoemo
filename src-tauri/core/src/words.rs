//! 言葉の一致（docs/spec.md 6.1）。名前・キーワードの全体か先頭が合うものを、PC の中だけで探す。

use crate::catalog::Catalog;
use std::collections::HashMap;
use std::sync::Arc;
use unicode_normalization::UnicodeNormalization;

/// 先頭だけが合うものは、入力の途中で大量に出るので数を絞る。残りは意味の近さに任せる
const MAX_PREFIX: usize = 10;
/// 辞書の言葉と全体が合ったときに、先に出す絵文字の数。残りは意味の近さに任せる
const MAX_PHRASE: usize = 8;

/// ひらがなとカタカナ、全角と半角、大文字と小文字、空白の数の違いをなくす
pub fn normalize(s: &str) -> String {
    let folded: String = s
        .nfkc()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            '\u{30A1}'..='\u{30F6}' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            _ => c,
        })
        .collect();
    folded.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 国旗の名前は「旗: 日本」の形なので、国の名前だけでも探せるようにする
fn names(name: &str) -> impl Iterator<Item = String> + '_ {
    let country = name.strip_prefix("旗: ").or_else(|| name.strip_prefix("flag: "));
    std::iter::once(name).chain(country).map(normalize)
}

struct Entry {
    names: Vec<String>,
    keywords: Vec<String>,
    words: Vec<String>,
}

pub struct WordIndex {
    entries: Vec<Entry>,
    /// 書き方の違いも含めた辞書の言葉
    phrases: HashMap<String, Meaning>,
}

struct Meaning {
    /// 普通の言葉の見出しか。俗語と別名は、普通の言葉と同じ書き方で意味が違うことがある
    plain: bool,
    /// 合う順の、絵文字の番号
    emojis: Arc<[u16]>,
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Name,
    Keyword,
    /// 俗語と同じ書き方の、普通の言葉
    Plain(usize),
    Phrase(usize),
    Word(usize),
    NamePrefix,
    KeywordPrefix,
}

impl WordIndex {
    pub fn new(catalog: &Catalog) -> Self {
        let norm = |list: &[String]| list.iter().map(|s| normalize(s)).collect::<Vec<_>>();
        let entries = catalog
            .emojis
            .iter()
            .zip(&catalog.descriptions)
            .map(|(e, d)| Entry {
                names: names(&e.ja).chain(names(&e.en)).collect(),
                keywords: norm(&e.kw_ja).into_iter().chain(norm(&e.kw_en)).collect(),
                words: d.as_ref().map(|d| norm(&d.words)).unwrap_or_default(),
            })
            .collect();
        // 同じ書き方が重なれば、見出しの言葉を優先する
        let heads = catalog.phrases.iter().map(|p| (&p.word, p, !p.slang));
        let aliases = catalog
            .phrases
            .iter()
            .flat_map(|p| p.alias.iter().map(move |a| (a, p, false)));
        let mut phrases = HashMap::new();
        for (word, p, plain) in heads.chain(aliases) {
            phrases.entry(normalize(word)).or_insert_with(|| Meaning {
                plain,
                emojis: p.emojis.clone(),
            });
        }
        Self { entries, phrases }
    }

    /// 一致の強い順の、絵文字の番号
    pub fn search(&self, query: &str) -> Vec<usize> {
        let q = normalize(query);
        if q.is_empty() {
            return Vec::new();
        }
        let prefix_ok = q.chars().count() >= 2;
        let phrase = self.phrases.get(&q);
        let rank = |number: usize, e: &Entry| {
            if e.names.contains(&q) {
                Some(Rank::Name)
            } else if e.keywords.contains(&q) {
                Some(Rank::Keyword)
            } else if let Some(p) = phrase {
                // 辞書の絵文字は合う順に選んであるので、普通の言葉なら、説明文の言葉や先頭の一致は混ぜない
                let word = e.words.iter().position(|w| !p.plain && *w == q);
                let place = || {
                    p.emojis
                        .iter()
                        .take(MAX_PHRASE)
                        .position(|i| usize::from(*i) == number)
                };
                word.map(Rank::Plain).or_else(|| place().map(Rank::Phrase))
            } else if let Some(i) = e.words.iter().position(|w| *w == q) {
                Some(Rank::Word(i))
            } else if prefix_ok && e.names.iter().any(|n| n.starts_with(&q)) {
                Some(Rank::NamePrefix)
            } else if prefix_ok && e.keywords.iter().chain(&e.words).any(|k| k.starts_with(&q)) {
                Some(Rank::KeywordPrefix)
            } else {
                None
            }
        };
        let mut hits: Vec<(Rank, usize)> = self
            .entries
            .iter()
            .enumerate()
            .filter_map(|(i, e)| rank(i, e).map(|r| (r, i)))
            .collect();
        hits.sort();
        let exact = hits.iter().take_while(|(r, _)| *r < Rank::NamePrefix).count();
        hits.truncate(exact + MAX_PREFIX);
        hits.into_iter().map(|(_, i)| i).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(query: &str) -> Vec<String> {
        let c = Catalog::embedded();
        WordIndex::new(&c)
            .search(query)
            .into_iter()
            .map(|i| c.emojis[i].char.clone())
            .collect()
    }

    #[test]
    fn folds_kana_width_and_case() {
        assert_eq!(normalize(" ｷﾗｷﾗ　Ａbc "), "きらきら abc");
        assert_eq!(normalize("ヴァイオリン"), "ゔぁいおりん");
    }

    #[test]
    fn hiragana_and_katakana_find_the_same() {
        assert_eq!(chars("きらきら"), chars("キラキラ"));
        assert_eq!(chars("キラキラ")[0], "✨");
    }

    #[test]
    fn finds_english_and_country_flags() {
        assert!(chars("Christmas").contains(&"🎄".to_string()));
        assert_eq!(chars("日本")[0], "🇯🇵");
        assert_eq!(chars("japan")[0], "🇯🇵");
    }

    #[test]
    fn slang_finds_what_it_means_in_any_spelling() {
        let c = Catalog::embedded();
        let p = c.phrase("二日酔い").unwrap();
        let first = &c.emojis[usize::from(p.emojis[0])].char;
        assert!(chars("二日酔い").contains(first));
        assert_eq!(chars("フツカヨイ"), chars("ふつかよい"));
        for p in &c.phrases {
            assert!(p.emojis.len() >= 10, "{} の絵文字が少ない", p.word);
        }
    }

    #[test]
    fn slang_does_not_hide_the_plain_meaning() {
        for (query, char) in [("とり", "🐦"), ("バックアップ", "💾"), ("現場", "👷")] {
            assert!(
                chars(query)[..8].contains(&char.to_string()),
                "{query} で {char} が出ない"
            );
        }
    }

    #[test]
    fn middle_of_a_word_does_not_match() {
        assert!(!chars("リスマスツ").contains(&"🎄".to_string()));
    }

    #[test]
    fn empty_and_single_letter_stay_small() {
        assert!(chars("  ").is_empty());
        assert!(chars("a").len() < 60);
    }
}
