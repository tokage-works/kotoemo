// 「クリスマスなら赤と緑」のような、題材に似合う色の表を Gemini で作り、data/colors.json に書く（docs/spec.md 6.3）。
// ファイルがあれば何もしない。手で直した後は npm run data:embed だけでよい。使い方: npm run data:colors
import { existsSync, writeFileSync } from "node:fs";
import { call } from "./gemini.mjs";

const PATH = "data/colors.json";
if (existsSync(PATH)) {
  console.log(`${PATH} があるので作りません。作り直すときは消してください。`);
  process.exit(0);
}
const COLORS = ["赤", "橙", "黄", "緑", "青", "水色", "紫", "ピンク", "茶", "黒", "白", "灰"];
const KINDS = [
  "日本と世界の行事・記念日・お祝い",
  "季節・月・天気・時間帯",
  "気分・感情・人の印象・雰囲気の言葉",
  "場所・風景・自然・旅",
  "音楽・ファッション・部屋・文化のスタイルや流行の言葉",
  "食べ物や飲み物の種類、スポーツ、仕事や学校や暮らしの場面",
];

const table = {};
await Promise.all(
  KINDS.map(async (kind) => {
    const res = await call("gemini-3.8-flash", "generateContent", {
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `「${kind}」の中から、日本で暮らす多くの人が決まった配色を思い浮かべる題材を 25 個挙げ、それぞれの色を選んでください。

- 題材は、検索欄に打つような短い言葉にする。似た題材を重ねない
- 色は 1〜3 個。その題材らしさが出る順に並べ、当てはまる色だけにする
- 色がはっきり決まらない題材は挙げない
- 使える色: ${COLORS.join("、")}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: { theme: { type: "STRING" }, colors: { type: "ARRAY", items: { type: "STRING", enum: COLORS } } },
            required: ["theme", "colors"],
          },
        },
      },
    });
    for (const { theme, colors } of JSON.parse(res.candidates[0].content.parts.map((p) => p.text ?? "").join("")))
      table[theme] ??= [...new Set(colors)].slice(0, 3);
  }),
);
const lines = Object.entries(table).map(([theme, colors]) => `${JSON.stringify(theme)}: ${JSON.stringify(colors)}`);
writeFileSync(PATH, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${lines.length} 個の題材`);
