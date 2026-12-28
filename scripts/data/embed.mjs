// 説明文から絵文字のベクトルを作り、data/vectors.* に書く。言葉の辞書のベクトルは data/phrase-vectors.* に書く（docs/spec.md 6.3、6.4）。
// 説明が変わった絵文字と、新しい言葉だけを作り直す。使い方: npm run data:embed
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { call, pool } from "./gemini.mjs";

const MODEL = "gemini-embedding-2";
const DIM = 1536;
/** 入力した言葉をベクトルにするときの文。絵文字の側の「テーマ」も同じ形にする */
const QUERY = "task: sentence similarity | query: 「{}」に関連する、または雰囲気の合う絵文字";
const WEIGHTS = [1, 1, 0.7];
/** 8 ビットに縮めるときの倍率。全部の絵文字で同じにする。理由は combine に書いた */
const SCALE = 160;
/** 言葉の辞書は数が多いので、前の方の次元だけを使う。1536 次元と比べて、質は変わらなかった */
const PHRASE_DIM = 512;
const BATCH = 99;

const { emojis } = JSON.parse(readFileSync("data/emoji.json", "utf8"));
const descriptions = JSON.parse(readFileSync("data/descriptions.json", "utf8"));

const body = (d) =>
  `task: sentence similarity | query: 見た目：${d.look}。連想：${d.link}。気持ち：${d.feel || "なし"}。使う場面：${d.use}。言葉：${d.words.join("、")}`;
const texts = (d) => [body(d), body(d.alt), QUERY.replace("{}", d.themes.join("」「"))];
const hash = (list) =>
  createHash("sha256")
    .update(JSON.stringify([MODEL, DIM, WEIGHTS, SCALE, list]))
    .digest("hex")
    .slice(0, 12);

const old = new Map();
if (existsSync("data/vectors.json")) {
  const meta = JSON.parse(readFileSync("data/vectors.json", "utf8"));
  const bin = readFileSync("data/vectors.bin");
  for (const [i, c] of meta.chars.entries()) old.set(`${c} ${meta.hashes[i]}`, bin.subarray(i * meta.dim, (i + 1) * meta.dim));
}

const items = emojis
  .filter((e) => descriptions[e.char])
  .map((e) => {
    const list = texts(descriptions[e.char]);
    return { char: e.char, list, hash: hash(list) };
  });
const todo = items.filter((x) => !old.has(`${x.char} ${x.hash}`));

const jobs = todo.flatMap((x) => x.list.map((text, k) => ({ x, k, text })));
const batches = Array.from({ length: Math.ceil(jobs.length / BATCH) }, (_, i) => jobs.slice(i * BATCH, (i + 1) * BATCH));
await pool(batches, 16, async (batch) => {
  const res = await call(MODEL, "batchEmbedContents", {
    requests: batch.map((j) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text: j.text }] },
      outputDimensionality: DIM,
    })),
  });
  batch.forEach((j, i) => {
    j.x.vectors ??= [];
    j.x.vectors[j.k] = res.embeddings[i].values;
  });
});

/** 向きだけを使うものは、いちばん大きな成分を 127 にして縮める */
function shrink(values) {
  const max = Math.max(...values.map(Math.abs));
  return Buffer.from(Int8Array.from(values, (x) => Math.round((x / max) * 127)).buffer);
}

let clipped = 0;
/**
 * 重みを付けて足し、8 ビットに縮める。足した後の長さはそろえない。
 * 3 つの説明が同じ向きを指すほど長くなり、その差を残すと検索の質が約 3 ポイント上がった
 */
function combine(vectors) {
  const sum = vectors[0].map((_, i) => vectors.reduce((s, v, k) => s + WEIGHTS[k] * v[i], 0));
  return Buffer.from(
    Int8Array.from(sum, (x) => {
      const v = Math.round(x * SCALE);
      if (Math.abs(v) > 127) clipped++;
      return Math.max(-127, Math.min(127, v));
    }).buffer,
  );
}

const rows = items.map((x) => (x.vectors ? combine(x.vectors) : old.get(`${x.char} ${x.hash}`)));
writeFileSync("data/vectors.bin", Buffer.concat(rows));
const meta = {
  model: MODEL,
  dim: DIM,
  query: QUERY,
  scale: SCALE * WEIGHTS.reduce((s, w) => s + w),
  chars: items.map((x) => x.char),
  hashes: items.map((x) => x.hash),
};
writeFileSync("data/vectors.json", `${JSON.stringify(meta)}\n`);
console.log(`${items.length} 個のうち ${todo.length} 個を作り直しました。上限で切った成分 ${clipped} 個`);

// ---- 言葉の辞書（data/phrases.json） ----

const phraseMeta = { model: MODEL, query: QUERY, dim: PHRASE_DIM };
const phraseRows = new Map();
if (existsSync("data/phrase-vectors.json")) {
  const { words, ...rest } = JSON.parse(readFileSync("data/phrase-vectors.json", "utf8"));
  const bin = readFileSync("data/phrase-vectors.bin");
  if (JSON.stringify(rest) === JSON.stringify(phraseMeta))
    for (const [i, w] of words.entries()) phraseRows.set(w, bin.subarray(i * PHRASE_DIM, (i + 1) * PHRASE_DIM));
}
const words = Object.keys(JSON.parse(readFileSync("data/phrases.json", "utf8")));
const newWords = words.filter((w) => !phraseRows.has(w));
const wordBatches = Array.from({ length: Math.ceil(newWords.length / BATCH) }, (_, i) =>
  newWords.slice(i * BATCH, (i + 1) * BATCH),
);
await pool(wordBatches, 16, async (batch) => {
  const res = await call(MODEL, "batchEmbedContents", {
    requests: batch.map((word) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text: QUERY.replace("{}", word) }] },
      outputDimensionality: DIM,
    })),
  });
  res.embeddings.forEach(({ values }, i) => {
    phraseRows.set(batch[i], shrink(values.slice(0, PHRASE_DIM)));
  });
});
writeFileSync("data/phrase-vectors.bin", Buffer.concat(words.map((w) => phraseRows.get(w))));
writeFileSync("data/phrase-vectors.json", `${JSON.stringify({ ...phraseMeta, words })}\n`);
console.log(`辞書の言葉 ${words.length} 個のうち ${newWords.length} 個を作り直しました`);

// ---- 題材に似合う色（data/colors.json） ----

const EMOJI_OF = {
  赤: ["🔴", "❤️"],
  橙: ["🟠", "🧡"],
  黄: ["🟡", "💛"],
  緑: ["🟢", "💚"],
  青: ["🔵", "💙"],
  水色: ["🩵"],
  紫: ["🟣", "💜"],
  ピンク: ["🩷"],
  茶: ["🟤", "🤎"],
  黒: ["⚫", "🖤"],
  白: ["⚪", "🤍"],
  灰: ["🩶"],
};
const colors = Object.entries(JSON.parse(readFileSync("data/colors.json", "utf8")));
const colorVectors = [];
const colorBatches = Array.from({ length: Math.ceil(colors.length / BATCH) }, (_, i) => colors.slice(i * BATCH, (i + 1) * BATCH));
await pool(colorBatches, 4, async (batch, b) => {
  const res = await call(MODEL, "batchEmbedContents", {
    requests: batch.map(([theme]) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text: QUERY.replace("{}", theme) }] },
      outputDimensionality: DIM,
    })),
  });
  res.embeddings.forEach(({ values }, i) => {
    colorVectors[b * BATCH + i] = shrink(values);
  });
});
writeFileSync("data/color-vectors.bin", Buffer.concat(colorVectors));
// 丸を先に、ハートを後に。色の並びは表のまま
const palette = (list) => [0, 1].flatMap((k) => list.flatMap((c) => EMOJI_OF[c][k] ?? []));
writeFileSync("data/color-vectors.json", `${JSON.stringify(colors.map(([theme, list]) => ({ theme, chars: palette(list) })))}\n`);
console.log(`色の題材 ${colors.length} 個`);
