// ruri-v3-30m の語の一覧から、アプリが使う小さな辞書 data/ruri-vocab.bin を作る（src-tauri/core/src/tokenizer.rs が読む）。
// モデルを替えたときだけ動かす。使い方: npm run data:vocab
import { writeFileSync } from "node:fs";
import { fetchChecked } from "../model.mjs";

const URL = "https://huggingface.co/cl-nagoya/ruri-v3-30m/resolve/24899e5de370b56d179604a007c0d727bf144504/tokenizer.json";
const SHA256 = "0a94ac9a0a02c067bdef25b72ae9f4ee33f48f552e55988d444f6d25eeb1d062";

const { model, normalizer, pre_tokenizer: pre } = JSON.parse((await fetchChecked(URL, SHA256)).toString("utf8"));
// 区切り方の前提。違えば tokenizer.rs も直す
if (
  model.type !== "Unigram" ||
  !model.byte_fallback ||
  normalizer ||
  pre.type !== "Metaspace" ||
  pre.prepend_scheme !== "never" ||
  pre.split
)
  throw new Error("語の区切り方が想定と違います");

// 語の数、語ごとの（番号、スコア、文字列の始まり）を文字列の順に、最後に文字列をまとめて並べる。数はどれも 4 バイト
const words = model.vocab.map(([text, score], id) => ({ bytes: Buffer.from(text), score, id }));
words.sort((a, b) => Buffer.compare(a.bytes, b.bytes));
const table = Buffer.alloc(4 + words.length * 12);
table.writeUInt32LE(words.length, 0);
let start = 0;
for (const [i, w] of words.entries()) {
  table.writeUInt32LE(w.id, 4 + i * 12);
  table.writeFloatLE(w.score, 8 + i * 12);
  table.writeUInt32LE(start, 12 + i * 12);
  start += w.bytes.length;
}
writeFileSync("data/ruri-vocab.bin", Buffer.concat([table, ...words.map((w) => w.bytes)]));
console.log(`${words.length} 語`);
