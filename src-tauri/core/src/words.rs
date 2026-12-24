//! 言葉の一致（docs/spec.md 6.1）。名前・キーワードの全体か先頭が合うものを、PC の中だけで探す。

use crate::catalog::Catalog;
use unicode_normalization::UnicodeNormalization;

/// 先頭だけが合うものは、入力の途中で大量に出るので数を絞る
const MAX_PREFIX: usize = 40;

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
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Name,
    Keyword,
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
        Self { entries }
    }

    /// 一致の強い順の、絵文字の番号
    pub fn search(&self, query: &str) -> Vec<usize> {
        let q = normalize(query);
        if q.is_empty() {
            return Vec::new();
        }
        let prefix_ok = q.chars().count() >= 2;
        let rank = |e: &Entry| {
            if e.names.contains(&q) {
                Some(Rank::Name)
            } else if e.keywords.contains(&q) {
                Some(Rank::Keyword)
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
            .filter_map(|(i, e)| rank(e).map(|r| (r, i)))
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
    fn middle_of_a_word_does_not_match() {
        assert!(!chars("リスマスツ").contains(&"🎄".to_string()));
    }

    #[test]
    fn empty_and_single_letter_stay_small() {
        assert!(chars("  ").is_empty());
        assert!(chars("a").len() < 60);
    }
}
