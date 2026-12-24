// Unicode と CLDR の元データから、アプリが使う絵文字の一覧 data/emoji.json を作る。
// 肌の色・性別・向きだけが違うものは 1 つにまとめ、違いは variants に入れる（docs/spec.md 4.2）。
// 使い方: npm run data:emoji
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const EMOJI_VERSION = "18.0";
const CLDR_TAG = "release-49-1";
const CACHE = "data/cache";
const cldr = (dir, lang) => `https://raw.githubusercontent.com/unicode-org/cldr/${CLDR_TAG}/common/${dir}/${lang}.xml`;
const SOURCES = {
  "emoji-test.txt": "https://www.unicode.org/Public/emoji/latest/emoji-test.txt",
  "ja.xml": cldr("annotations", "ja"),
  "ja-derived.xml": cldr("annotationsDerived", "ja"),
  "en.xml": cldr("annotations", "en"),
  "en-derived.xml": cldr("annotationsDerived", "en"),
};

async function source(name) {
  const path = join(CACHE, name);
  if (!existsSync(path)) {
    const res = await fetch(SOURCES[name]);
    if (!res.ok) throw new Error(`${name} を取得できません（${res.status}）`);
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(path, await res.text());
  }
  return readFileSync(path, "utf8");
}

const VS16 = "\uFE0F";
const TONE = /[\u{1F3FB}-\u{1F3FF}]/gu;
/** CLDR は異体字セレクターを省いて書くので、外してそろえる */
export const plain = (s) => s.replaceAll(VS16, "");

const unescapeXml = (s) =>
  s.replace(/&(lt|gt|amp|quot|apos);/g, (_, n) => ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" })[n]);

function annotations(...xmls) {
  const out = new Map();
  for (const xml of xmls)
    for (const [, cp, tts, body] of xml.matchAll(/<annotation cp="([^"]+)"( type="tts")?[^>]*>([^<]*)</g)) {
      const key = plain(unescapeXml(cp));
      const e = out.get(key) ?? { name: "", keywords: [] };
      if (tts) e.name = unescapeXml(body).trim();
      else
        e.keywords = unescapeXml(body)
          .split("|")
          .map((s) => s.trim())
          .filter(Boolean);
      out.set(key, e);
    }
  return out;
}

function parseTest(text) {
  const version = /^# Version: (\S+)/m.exec(text)[1];
  if (version !== EMOJI_VERSION) throw new Error(`emoji-test.txt が ${version}。想定は ${EMOJI_VERSION}`);
  const list = [];
  let group = "";
  let subgroup = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("# group: ")) group = line.slice(9).trim();
    else if (line.startsWith("# subgroup: ")) subgroup = line.slice(12).trim();
    const m = /^([0-9A-F ]+?)\s*; fully-qualified\s*# \S+ E(\d+\.\d+) (.+)$/.exec(line);
    if (!m) continue;
    const char = String.fromCodePoint(...m[1].split(" ").map((h) => Number.parseInt(h, 16)));
    list.push({
      char,
      version: Number(m[2]),
      en: m[3].trim(),
      group,
      subgroup,
    });
  }
  return list;
}

/** 肌の色・性別・向きを外した「基本の形」の候補を、近い順に返す */
function baseCandidates(char) {
  const noTone = plain(char.replace(TONE, ""));
  const noDirection = noTone.replace(/\u200D\u27A1$/u, "");
  const noSign = noDirection.replace(/\u200D[\u2640\u2642]/gu, "");
  const person = noSign.replace(/^[\u{1F468}\u{1F469}]\u200D/u, "\u{1F9D1}\u200D");
  return [person, noSign, noDirection, noTone];
}

function main(texts) {
  const list = parseTest(texts.test);
  const ja = annotations(texts.ja, texts.jaDerived);
  const en = annotations(texts.en, texts.enDerived);
  const byPlain = new Map(list.map((e) => [plain(e.char), e]));
  const byName = new Map(list.map((e) => [e.en, e]));

  const baseOf = (e) => {
    if (e.group === "Flags") return e;
    for (const c of baseCandidates(e.char)) {
      const hit = byPlain.get(c);
      if (hit) {
        if (hit === e) break;
        return baseOf(hit);
      }
    }
    // 「handshake: light skin tone, …」「kiss: man, man」のように、名前の前半が基本の形の名前になっているもの
    const [head, tail] = e.en.split(/: (.+)/);
    // ひげや髪型（「person: red hair」）は見た目が大きく違い、それ自体を探すので分けたままにする
    const isLook = ["person", "man", "woman"].includes(head);
    if (tail && !isLook && byName.has(head) && byName.get(head) !== e) return baseOf(byName.get(head));
    return e;
  };

  const groups = new Map();
  for (const e of list) {
    const base = baseOf(e);
    if (!groups.has(base)) groups.set(base, []);
    if (e !== base) groups.get(base).push(e);
  }

  const missing = [];
  const out = [...groups].map(([e, variants]) => {
    const j = ja.get(plain(e.char)) ?? { name: "", keywords: [] };
    const n = en.get(plain(e.char)) ?? { name: "", keywords: [] };
    if (!j.name) missing.push(`${e.char} ${e.en}`);
    return {
      char: e.char,
      ja: j.name || n.name || e.en,
      en: n.name || e.en,
      kwJa: j.keywords,
      kwEn: n.keywords,
      group: e.group,
      subgroup: e.subgroup,
      version: e.version,
      variants: variants.map((v) => ({
        char: v.char,
        ja: ja.get(plain(v.char))?.name || v.en,
        version: v.version,
      })),
    };
  });
  return { out, missing, total: list.length };
}

const { out, missing, total } = main({
  test: await source("emoji-test.txt"),
  ja: await source("ja.xml"),
  jaDerived: await source("ja-derived.xml"),
  en: await source("en.xml"),
  enDerived: await source("en-derived.xml"),
});
const head = JSON.stringify({ emoji: EMOJI_VERSION, cldr: CLDR_TAG });
writeFileSync("data/emoji.json", `{"source":${head},"emojis":[\n${out.map((e) => JSON.stringify(e)).join(",\n")}\n]}\n`);
console.log(`全 ${total} 個 → まとめて ${out.length} 個（違い ${total - out.length} 個）`);
console.log(`日本語の名前が無い: ${missing.length} 個`, missing.slice(0, 40).join(" / "));
