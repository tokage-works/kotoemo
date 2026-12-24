// 絵文字ごとの検索用の説明を Gemini で作り、data/descriptions.json に書く（docs/spec.md 6.3）。
// 既に説明があるものは作り直さないので、手で直したものも残る。作り直したいものは、その行を消してから動かす。
// 使い方: npm run data:describe
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { call, pool } from "./gemini.mjs";

const MODEL = "gemini-3.8-flash";
const PATH = "data/descriptions.json";
const BATCH = 20;
const { emojis } = JSON.parse(readFileSync("data/emoji.json", "utf8"));
const done = existsSync(PATH) ? JSON.parse(readFileSync(PATH, "utf8")) : {};

const FIELDS = {
  look: "見た目。何が描かれ、どの色が目立つか。色の名前を必ず入れる（40字以内）",
  link: "連想する行事・季節・場所・文化・物事。見た目や色だけが理由の連想も、自然なら入れる（60字以内）",
  feel: "表す感情や、かもし出す雰囲気。無ければ空文字（40字以内）",
  use: "SNS やチャットで実際に使われる場面や意味。日本で特有の使い方があれば優先（50字以内）",
  themes:
    "どんなテーマで絵文字を探す人に、この絵文字も見せたいか。行事・季節・気分・状況・生活の場面・色や雰囲気の言葉を幅広く。名前の言い換えは書かない。12〜18個",
  words: "この絵文字を探す人が検索欄に打ちそうな言葉。話し言葉・ネットの言い回し・抽象的な言葉・英語も混ぜる。10〜14語",
};
const text = { type: "STRING" };
const schema = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "INTEGER" },
      look: text,
      link: text,
      feel: text,
      use: text,
      themes: { type: "ARRAY", items: text },
      words: { type: "ARRAY", items: text },
    },
    required: ["id", "look", "link", "feel", "use", "themes", "words"],
  },
};

const prompt = (
  batch,
) => `あなたは絵文字の辞書を作る編集者です。言葉やイメージから絵文字を探す検索ツールのために、絵文字の説明を日本語で書いてください。

各項目に書くこと:
${Object.entries(FIELDS)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join("\n")}

守ること:
- その絵文字に本当に当てはまることだけを書く。何にでも言えること（「かわいい絵文字」「投稿の装飾に使う」など）は書かない
- 似た絵文字どうしで、違いが分かるように書く
- 連想は、多くの人が納得するものに限る。こじつけは書かない
- 文は「です・ます」にせず、短い語句を「、」で並べる

対象（id、絵文字、名前、キーワード）:
${batch.map((e, i) => `${i}\t${e.char}\t${e.ja} / ${e.en}\t${e.kwJa.join("、")}`).join("\n")}`;

/** 国や地域の旗は、色や形で上位に出ると邪魔になるので、名前だけで探せればよい */
const isPlaceFlag = (e) => ["country-flag", "subdivision-flag"].includes(e.subgroup);

const save = () => {
  const lines = emojis.filter((e) => done[e.char]).map((e) => `${JSON.stringify(e.char)}: ${JSON.stringify(done[e.char])}`);
  writeFileSync(PATH, `{\n${lines.join(",\n")}\n}\n`);
};

let tokens = 0;
async function describe(targets, store) {
  const batches = Array.from({ length: Math.ceil(targets.length / BATCH) }, (_, i) => targets.slice(i * BATCH, (i + 1) * BATCH));
  await pool(batches, 30, async (batch) => {
    try {
      const res = await call(MODEL, "generateContent", {
        contents: [{ role: "user", parts: [{ text: prompt(batch) }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      });
      tokens += res.usageMetadata?.totalTokenCount ?? 0;
      const items = JSON.parse(res.candidates[0].content.parts.map((p) => p.text ?? "").join(""));
      for (const { id, ...rest } of items) if (batch[id]) store(batch[id].char, rest);
      save();
    } catch (e) {
      console.log(`${batch[0].char} から ${batch.length} 個は失敗: ${e.message}`);
    }
  });
}

// 1 回の生成では連想に偏りが出る。2 通り作って合わせると、検索の質が上がった（docs/spec.md 6.5）
const targets = emojis.filter((e) => !isPlaceFlag(e));
await describe(
  targets.filter((e) => !done[e.char]),
  (char, { look, link, feel, use, themes, words }) => {
    done[char] = { look, link, feel, use, themes, words };
  },
);
await describe(
  targets.filter((e) => done[e.char] && !done[e.char].alt),
  (char, { look, link, feel, use, words }) => {
    done[char].alt = { look, link, feel, use, words };
  },
);
const left = targets.filter((e) => !done[e.char]?.alt);
console.log(`使ったトークン ${tokens}。足りないもの ${left.length} 個`, left.map((e) => e.char).join(""));
if (left.length) console.log("もう一度 npm run data:describe を動かすと、足りないものだけを作ります");
