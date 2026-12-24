import { describe, expect, it } from "vitest";
import { findUnsupported } from "../src/app/support";
import type { Emoji } from "../src/app/types";

const emoji = (char: string, version: number, group = "Objects", variants: Emoji["variants"] = []) =>
  ({
    char,
    ja: char,
    en: char,
    group,
    subgroup: "",
    version,
    variants,
  }) as Emoji;

describe("絵にならない絵文字", () => {
  it("新しい版と国旗だけを調べ、番号は動かさずに隠す", () => {
    const asked: string[] = [];
    const list = [
      emoji("古", 1),
      emoji("新", 17),
      emoji("旗", 16, "Flags"),
      emoji("違", 1, "Objects", [{ char: "違い", ja: "", version: 17 } as Emoji["variants"][number]]),
    ];
    const r = findUnsupported(list, {
      emoji: (c) => asked.push(c) < 0,
      flag: () => false,
    });
    expect([...r.hidden]).toEqual([1, 2]);
    expect(asked).toEqual(["新", "違い"]);
    expect(r.emojis.map((e) => e.char)).toEqual(["古", "新", "旗", "違"]);
    expect(r.emojis[3]?.variants).toEqual([]);
  });
});
