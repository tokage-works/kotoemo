// 言葉の辞書を Gemini で作り、data/phrases.json に書く（docs/spec.md 6.3）。俗語・場面の言い回し・普通の言葉ごとに、合う絵文字を持つ。
// 絵文字がまだ無い言葉にだけ絵文字を選ぶので、手で直したものは残る。選び直したいものは、その言葉の chars を消してから動かす。
// 普通の言葉としてもよく打たれる俗語（「現場」など）は、両方の意味を mean に書き、両方の絵文字を持たせる。
//   npm run data:phrases -- --check で、今ある俗語を全部調べ直す。新しく足した俗語は、いつも調べる。
// 出すのは絵文字だけなので、固有名詞、性的な言葉、きつい言葉も対象から外さない。
// 使い方: npm run data:phrases（-- --add slang で俗語、scene で場面、word で普通の言葉も、新しく集めて足す）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { call, pool } from "./gemini.mjs";

const MODEL = "gemini-3.8-flash";
const PATH = "data/phrases.json";
const EACH = 60;
const BATCH = 15;
/** 同じ言葉に別々に選ばせる回数。1 回より 3 回の多数決の方が、検索の質が 3〜6 ポイント高かった */
const VOTES = 3;
const KEEP = 36;
const PARALLEL = 100;

const SLANG = [
  "SNS やチャットで使う若者言葉・略語",
  "驚き・笑い・感動・共感などの、ネットでの反応の言葉",
  "推し活・アイドル・ライブ・オタク文化の言葉",
  "恋愛・友達付き合い・家族の言葉",
  "人の性格・見た目・ふるまいのタイプを表す言葉",
  "仕事・会社・学校・勉強の言葉",
  "お金・買い物・暮らし・住まいの言葉",
  "食べ物・お酒・ダイエット・健康・体調・睡眠の言葉",
  "ゲーム・アニメ・漫画・動画配信の言葉",
  "掲示板やブログの頃から長く使われているネットの言葉",
  "落ち込み・疲れ・怒り・焦り・不安など、よくない気分を表すくだけた言葉",
  "うれしい・楽しい・褒める・応援するなど、よい気分を表すくだけた言葉",
  "ファッション・美容・旅行・車・スポーツなど趣味の言葉",
  "話し言葉でよく使う、たとえや大げさな言い回し",
  "性・下ネタ・夜の遊びなど、大人の話題の言葉",
  "悪口・ののしり・皮肉・自虐の言葉",
];
const SCENES = [
  "仕事や職場での出来事と気持ち",
  "学校・勉強・試験・部活での出来事と気持ち",
  "恋愛や片思い、結婚の場面",
  "友達や知り合いとの付き合い、連絡のやり取り",
  "家族・子育て・親戚との場面",
  "食事・料理・外食・お酒の場面",
  "ダイエット・運動・スポーツの場面",
  "病気・けが・体の不調",
  "睡眠・疲れ・休み・くつろぎの場面",
  "天気・気温・季節の変わり目",
  "行事・記念日・お祝い・別れの場面",
  "旅行・お出かけ・乗り物・移動の場面",
  "家事・買い物・お金・引っ越しなど暮らしの場面",
  "動物・植物・自然と触れ合う場面",
  "音楽・映画・読書・ゲーム・ものづくりなど趣味の場面",
  "失敗・困りごと・災難・焦る場面",
  "うれしい・楽しい・達成した・感動した場面",
  "悲しい・寂しい・悔しい・不安な場面",
  "怒り・いらいら・あきれ・退屈・気まずさの場面",
  "お礼・謝る・頼む・断る・励ます・あいさつなど、相手に伝える場面",
];
const WORDS = [
  "行事・記念日・季節・月・時間帯",
  "気持ちや気分を表す言葉（名詞・形容詞・動詞）",
  "あいさつ・返事・あいづち・お礼・謝る言葉",
  "色や質感、見た目の印象を表す言葉（「〜くて〜な」のような組み合わせも）",
  "食べ物・飲み物の種類や味を表す言葉",
  "場所・建物・乗り物・旅",
  "自然・天気・生き物・植物",
  "仕事・学校・事務・お金の言葉",
  "趣味・スポーツ・音楽・芸術・遊び",
  "暮らし・健康・美容・家族・人生の出来事",
  "抽象的な言葉（成長、自由、秘密、時間など）や雰囲気の言葉",
  "英語でよく打たれる言葉や短い言い回し",
  "漫画・アニメ・映画・ドラマ・小説・童話の作品名",
  "ゲームの作品名と、作品やゲームのキャラクターの名前",
  "歌手・俳優・芸人・配信者・スポーツ選手・歴史上の人物の名前",
  "会社・ブランド・店・商品・アプリ・サービスの名前",
  "国・都市・観光地・テーマパーク・球団・チームの名前",
  "神話・宗教・占い・妖怪・伝説の言葉",
];

const { emojis } = JSON.parse(readFileSync("data/emoji.json", "utf8"));
const plain = (s) => s.replaceAll("\uFE0F", "");
const base = new Map(emojis.flatMap((e) => [...e.variants, e].map((v) => [plain(v.char), e.char])));
/** 絵文字の名前やキーワードになっている普通の言葉。俗語の別名に混じると、その言葉の検索を俗語の意味に変えてしまう */
const same = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, " ")
    .trim();
const ordinary = new Set(emojis.flatMap((e) => [e.ja, ...e.kwJa]).map(same));
const phrases = existsSync(PATH) ? JSON.parse(readFileSync(PATH, "utf8")) : {};
const save = () => {
  const lines = Object.entries(phrases).map(([word, p]) => `${JSON.stringify(word)}: ${JSON.stringify(p)}`);
  writeFileSync(PATH, `{\n${lines.join(",\n")}\n}\n`);
};

let tokens = 0;
const text = { type: "STRING" };
const list = { type: "ARRAY", items: text };
async function ask(prompt, properties) {
  const res = await call(MODEL, "generateContent", {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      thinkingConfig: { thinkingLevel: "low" },
      responseMimeType: "application/json",
      responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties, required: Object.keys(properties) } },
    },
  });
  tokens += res.usageMetadata?.totalTokenCount ?? 0;
  return JSON.parse(res.candidates[0].content.parts.map((p) => p.text ?? "").join(""));
}

const ASK = {
  slang: (
    kind,
  ) => `「${kind}」の中から、日本でよく通じる俗語やくだけた言い回しを ${EACH} 個挙げてください。絵文字を探す検索ツールで、打たれた俗語の意味を知るために使います。

- word: 検索欄に打つような短い形。いちばん普通の書き方
- alias: 同じ意味で使う、書き方の違い・略した形・動詞や名詞にした形。2〜5 個。意味の違う言葉は入れない
- mean: 俗語を使わずに言い換えた意味。気持ちや場面が分かるように、20〜40 字
- よく使われるものから順に挙げる
- 字のとおりの意味しかない普通の言葉は挙げない`,
  scene: (
    kind,
  ) => `「${kind}」について、絵文字を探す人が検索欄に打ちそうな、気持ちや場面を説明する言い回しを ${EACH} 個挙げてください。

- word: 8〜20 文字ほどの、話し言葉に近い短い文か句。だれにでもある具体的な場面にする
- よい気分、よくない気分、複雑な気分を混ぜ、似た場面を重ねない`,
  word: (kind) => `「${kind}」の中から、絵文字を探す人が検索欄に打ちそうな言葉を ${EACH} 個挙げてください。

- word: 1〜10 文字ほどの言葉。多くの人が使うものから順に挙げる
- 似た言葉を重ねない`,
};

/** 1 つの種類について 2 回聞く。2 回目は、1 回目に出なかったものを挙げさせる */
async function collect([type, kind], known) {
  // 俗語だけは数が限られるので、今あるものも伝えて、重なりを避ける
  const own = type === "slang" ? Object.keys(phrases).filter((w) => phrases[w].mean) : [];
  for (let round = 0; round < 2; round++) {
    const more = own.length ? `\n- 次のものは除く: ${own.join("、")}` : "";
    const shape = type === "slang" ? { word: text, alias: list, mean: text } : { word: text };
    const items = await ask(ASK[type](kind) + more, shape);
    for (const { word, alias = [], mean } of items) {
      own.push(word);
      // 俗語の別名になっているだけの普通の言葉は、見出しとして足す。検索では見出しが別名に勝つ
      if (type === "slang" ? known.has(word) : phrases[word]) continue;
      const others = [...new Set(alias)].filter((a) => a !== word && !known.has(a) && !ordinary.has(same(a)));
      for (const w of [word, ...others]) known.add(w);
      phrases[word] = mean ? { alias: others, mean } : {};
    }
  }
}

/** 普通の言葉としてもよく打たれる書き方を探し、普通の意味も持たせる。別名なら、別の見出しに分ける */
async function separate(words) {
  const found = new Map();
  const jobs = Array.from({ length: Math.ceil(words.length / 40) }, (_, i) => words.slice(i * 40, (i + 1) * 40));
  const all = Array.from({ length: VOTES }, () => jobs).flat();
  await pool(
    all,
    PARALLEL,
    tried(async (batch) => {
      const items = await ask(
        `次は、俗語の辞書です。書き方は「/」で区切ってあります。この中から、俗語ではない普通の言葉としてもよく使われ、そのときの意味が辞書の意味と大きく違う書き方だけを挙げてください。

- 例: 「現場」がライブ会場なら、普通は工事や作業の場所。「トリ」が鍵なら、普通は鳥。「草原」が大笑いなら、普通は草の生えた野原
- ひらがなとカタカナ、大文字と小文字の違いは無いものとして考える
- 普通の意味の方が、検索欄に打たれることが多いか、同じくらい多いものに限る。意味が近いもの、俗語としてしか使わないものは挙げない。無ければ空でよい
- word: 書き方。渡したものをそのまま書く
- plain: 普通の意味。10〜25 字

辞書:
${batch.map((w) => `- ${[w, ...phrases[w].alias].join(" / ")}：${phrases[w].mean}`).join("\n")}`,
        { word: text, plain: text },
      );
      for (const [word, plain] of new Map(items.map((x) => [x.word, x.plain]))) {
        const head = batch.find((w) => w === word) ?? batch.find((w) => phrases[w].alias.includes(word));
        if (!head) continue;
        const f = found.get(word) ?? { head, plain, count: 0 };
        f.count++;
        found.set(word, f);
      }
    }),
  );
  const changed = [];
  for (const [word, { head, plain, count }] of found) {
    if (count < 2) continue;
    const mean = `${plain.replace(/。$/, "")}。俗語では、${phrases[head].mean}`;
    if (word === head) {
      phrases[word] = { ...phrases[word], mean };
      delete phrases[word].chars;
    } else {
      phrases[head].alias = phrases[head].alias.filter((a) => a !== word);
      phrases[word] ??= { alias: [], mean };
    }
    changed.push(word);
  }
  console.log(`普通の意味も持たせた言葉 ${changed.length} 個: ${changed.join("、")}`);
}

async function choose(batch) {
  const items = await ask(
    `次の言葉で絵文字を検索した人に見せる絵文字を、合う順に選んでください。

- chars: 36〜40 個。初めの 10 個は、その言葉と聞いてすぐ思い浮かぶもの。続けて、その気持ちの顔、使う場面の物や場所、連想するもの、色や雰囲気の合うもの
- 俗語は、かっこの中の意味で選ぶ。字のとおりの意味だけで合うものは入れない
- かっこの中に「俗語では」とある言葉は、普通の意味と俗語の意味の両方で選ぶ。初めの 10 個は、両方を交互に並べる
- 1 個ずつ、Unicode の絵文字で書く。肌の色や性別の違いは付けない
- word: 渡した言葉をそのまま書く

言葉:
${batch.map((w) => (phrases[w].mean ? `- ${w}（${phrases[w].mean}）` : `- ${w}`)).join("\n")}`,
    { word: text, chars: list },
  );
  for (const { word, chars } of items) {
    const w = phrases[word] ? word : batch.find((b) => word.startsWith(`${b}（`));
    const picked = [...new Set(chars.map((c) => base.get(plain(c))).filter(Boolean))];
    // 応答が崩れると数個しか残らないことがある。そういう回は数えない
    if (w && picked.length >= 20) votes.get(w)?.push(picked);
  }
}

/** 上に選ばれたものほど強い 1 票として足す */
function settle(ballots) {
  const points = {};
  for (const chars of ballots) for (const [i, c] of chars.entries()) points[c] = (points[c] ?? 0) + 1 / (5 + i);
  return Object.keys(points)
    .sort((a, b) => points[b] - points[a])
    .slice(0, KEEP)
    .join(" ");
}

/** 失敗したものは飛ばす。もう一度動かせば足せる */
const tried = (fn) => (item) => fn(item).catch((e) => console.log(`失敗: ${e.message}`));
const slang = () => Object.keys(phrases).filter((w) => phrases[w].mean && !phrases[w].mean.includes("。俗語では、"));

const add = process.argv.includes("--add") ? process.argv[process.argv.indexOf("--add") + 1] : undefined;
if (add || !existsSync(PATH)) {
  const known = new Set(Object.entries(phrases).flatMap(([word, p]) => [word, ...(p.alias ?? [])]));
  const all = { slang: SLANG, scene: SCENES, word: WORDS };
  const kinds = Object.entries(all).flatMap(([type, list]) => (add && add !== type ? [] : list.map((k) => [type, k])));
  await pool(
    kinds,
    PARALLEL,
    tried((kind) => collect(kind, known)),
  );
  await separate(slang().filter((w) => !phrases[w].chars));
  save();
  console.log(`言葉 ${Object.keys(phrases).length} 個、トークン ${tokens}`);
}

if (process.argv.includes("--check")) {
  await separate(slang());
  save();
}

const votes = new Map();
const todo = Object.keys(phrases).filter((w) => !phrases[w].chars);
for (const w of todo) votes.set(w, []);
// 回ごとに組み合わせを変え、同じ組の言葉に引きずられないようにする
const batches = Array.from({ length: VOTES }, () => {
  const mixed = todo.map((w) => [Math.random(), w]).sort((a, b) => a[0] - b[0]);
  return Array.from({ length: Math.ceil(todo.length / BATCH) }, (_, i) =>
    mixed.slice(i * BATCH, (i + 1) * BATCH).map(([, w]) => w),
  );
}).flat();
let done = 0;
await pool(
  batches,
  PARALLEL,
  tried(async (batch) => {
    await choose(batch);
    if (++done % 50 === 0) console.log(`${done} / ${batches.length}`);
  }),
);
for (const [w, ballots] of votes) if (ballots.length >= 2) phrases[w].chars = settle(ballots);
save();
console.log(`言葉 ${Object.keys(phrases).length} 個、トークン ${tokens}`);
const left = Object.keys(phrases).filter((w) => !phrases[w].chars);
if (left.length) {
  console.error(`絵文字がまだ無い言葉が ${left.length} 個。もう一度動かすと選び直す: ${left.join("、")}`);
  process.exitCode = 1;
}
