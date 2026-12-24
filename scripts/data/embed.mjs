// 説明文から絵文字のベクトルを作り、data/vectors.bin と data/vectors.json に書く（docs/spec.md 6.3、6.4）。
// 説明が変わった絵文字だけを作り直す。使い方: npm run data:embed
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
  chars: items.map((x) => x.char),
  hashes: items.map((x) => x.hash),
};
writeFileSync("data/vectors.json", `${JSON.stringify(meta)}\n`);
console.log(`${items.length} 個のうち ${todo.length} 個を作り直しました。上限で切った成分 ${clipped} 個`);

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
    const max = Math.max(...values.map(Math.abs));
    colorVectors[b * BATCH + i] = Buffer.from(Int8Array.from(values, (x) => Math.round((x / max) * 127)).buffer);
  });
});
writeFileSync("data/color-vectors.bin", Buffer.concat(colorVectors));
// 丸を先に、ハートを後に。色の並びは表のまま
const palette = (list) => [0, 1].flatMap((k) => list.flatMap((c) => EMOJI_OF[c][k] ?? []));
writeFileSync("data/color-vectors.json", `${JSON.stringify(colors.map(([theme, list]) => ({ theme, chars: palette(list) })))}\n`);
console.log(`色の題材 ${colors.length} 個`);
