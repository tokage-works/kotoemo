// 使っている Windows で絵にならない絵文字を見つける（docs/spec.md 4 章）。
import type { Emoji } from "./types";

/** これより前の版は、Windows 11 なら必ず出るので調べない */
const CHECK_FROM = 15;
const SIZE = 24;
export const EMOJI_FONT = '"Segoe UI Emoji"';
export const FLAG_FONT = '"Twemoji Country Flags"';

export interface Probes {
  emoji(char: string): boolean;
  /** 国旗は同梱のフォントで出す。そのフォントに無い旗は、地域の文字が 2 つ並ぶ */
  flag(char: string): boolean;
}

/** 描いてみて、文字が無いときの印と同じ絵になるか、2 つ以上の絵に分かれるなら「出ない」とみなす */
export async function canvasProbes(): Promise<Probes> {
  await document.fonts.load(`${SIZE}px ${FLAG_FONT}`, "🇯🇵").catch(() => []);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE * 2;
  canvas.height = SIZE * 1.5;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return { emoji: () => true, flag: () => true };
  g.font = `${SIZE}px ${FLAG_FONT}, ${EMOJI_FONT}`;
  g.textBaseline = "top";
  const draw = (text: string) => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillText(text, 0, 2);
    return new Uint32Array(g.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  };
  const missing = draw("\u{10FFFD}");
  const unit = g.measureText("😀").width;
  const single = (char: string) => g.measureText(char).width < unit * 1.25;
  return {
    flag: single,
    emoji: (char) => single(char) && draw(char).some((v, i) => v !== missing[i]),
  };
}

/** 番号は本体と共通なので、一覧から抜かずに、出ない絵文字の番号を返す */
export function findUnsupported(emojis: Emoji[], probes: Probes): { hidden: Set<number>; emojis: Emoji[] } {
  const works = (char: string, version: number) => version < CHECK_FROM || probes.emoji(char);
  const hidden = new Set<number>();
  const list = emojis.map((e, i) => {
    if (e.group === "Flags") {
      if (!probes.flag(e.char)) hidden.add(i);
      return e;
    }
    if (!works(e.char, e.version)) hidden.add(i);
    const variants = e.variants.filter((v) => works(v.char, v.version));
    return variants.length === e.variants.length ? e : { ...e, variants };
  });
  return { hidden, emojis: list };
}
