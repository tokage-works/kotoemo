import { describe, expect, it } from "vitest";
import {
  type Effect,
  type Event,
  initialState,
  mergeResults,
  moveSelection,
  type State,
  sections,
  shownHistory,
  showsResults,
  step,
  toned,
} from "../src/app/machine";
import type { Emoji, Init, Settings } from "../src/app/types";

const settings: Settings = {
  shortcut: "Control+Alt+KeyE",
  autostart: false,
  alwaysOnTop: true,
  insert: false,
  checkUpdates: true,
  useGemini: true,
  tone: "none",
  emojiSize: 40,
  width: 560,
  height: 620,
  position: null,
  welcomed: true,
};
const v = (char: string) => ({ char, ja: char, version: 1 });
const emojis: Emoji[] = [
  { char: "✨", ja: "きらきら", group: "A", version: 1, variants: [] },
  {
    char: "👍",
    ja: "いいね",
    group: "A",
    version: 1,
    variants: [v("👍🏻"), v("👍🏿")],
  },
  { char: "🎄", ja: "ツリー", group: "B", version: 1, variants: [] },
  {
    char: "🤝",
    ja: "握手",
    group: "B",
    version: 1,
    variants: [v("🫱🏻‍🫲🏿"), v("🤝🏿")],
  },
];
const init = (over: Partial<Init> = {}): Init => ({
  emojis,
  settings,
  recent: [],
  history: [],
  keySource: "env",
  build: { version: "0", builtAt: 0, commit: "", dirty: false, dev: true },
  storeProblem: false,
  shortcutFailed: false,
  startHidden: false,
  update: null,
  ...over,
});

/** 出来事を順に流し、最後の状態と、その間に出た「やること」を返す */
function run(from: State, ...events: Event[]): { s: State; effects: Effect[] } {
  let s = from;
  const effects: Effect[] = [];
  for (const e of events) {
    const [next, out] = step(s, e);
    s = next;
    effects.push(...out);
  }
  return { s, effects };
}
const summoned: Event = { type: "summoned", visible: false, focused: false };
const opened = (over: Partial<Init> = {}) => run(initialState(init(over)), summoned).s;
const typed = (from: State, text: string) => run(from, { type: "input", text }).s;
const kinds = (effects: Effect[]) => effects.map((e) => e.type);
const found = (request: number, words: number[], meaning: number[] | null = null): Event => ({
  type: "found",
  request,
  reply: { words, meaning },
});

describe("窓の開け閉め", () => {
  it("隠れていれば開き、操作中なら隠し、ほかのアプリの後ろなら前に出す", () => {
    const { s, effects } = run(initialState(init()), summoned);
    expect(s.base).toBe("list");
    expect(kinds(effects)).toEqual(["show", "focusSearch"]);
    expect(kinds(run(s, { type: "summoned", visible: true, focused: true }).effects)).toEqual(["hide"]);
    const back = run(s, { type: "summoned", visible: true, focused: false });
    expect(back.s.base).toBe("list");
    expect(back.effects).toEqual([
      { type: "show", focus: true },
      { type: "focusSearch", select: true },
    ]);
  });

  it("開くたびに検索欄が空になる", () => {
    const s = typed(opened(), "くり");
    const again = run(s, { type: "closeRequested" }, summoned).s;
    expect([again.query, again.base]).toEqual(["", "list"]);
  });

  it("Esc は、重ねたものがあれば閉じ、無ければ検索中でも窓を隠す", () => {
    let s = typed(opened({ history: ["a"] }), "a");
    s = run(s, { type: "historyToggled" }).s;
    s = run(s, { type: "escape" }).s;
    expect([s.overlay, s.query]).toEqual([null, "a"]);
    const r = run(s, { type: "escape" });
    expect([r.s.base, r.s.query]).toEqual(["hidden", ""]);
    expect(kinds(r.effects)).toContain("hide");
  });

  it("フォーカスを取らずに出しているときも、Esc で隠す", () => {
    const s = run(opened({ settings: { ...settings, insert: true } }), { type: "deactivated" }).s;
    expect(s.resting).toBe(true);
    const r = run(s, { type: "escape" });
    expect([r.s.base, r.s.resting, kinds(r.effects)]).toEqual(["hidden", false, ["hide"]]);
  });

  it("隠れている間に遅れて届いた検索の返事は捨てる", () => {
    const s = typed(opened(), "a");
    const hidden = run(s, { type: "closeRequested" }).s;
    expect(run(hidden, found(s.request, [0])).s).toEqual(hidden);
  });
});

describe("検索", () => {
  it("言葉の一致をすぐ出し、止まってから Gemini に聞き、後ろに足す", () => {
    const s = typed(opened(), "きら");
    const a = run(s, found(s.request, [2]), {
      type: "debounced",
      request: s.request,
    });
    expect(a.effects).toEqual([{ type: "searchMeaning", request: s.request, query: "きら" }]);
    expect([a.s.base, a.s.selected]).toEqual(["searching", 0]);
    const b = run(a.s, {
      type: "meaningFound",
      request: s.request,
      reply: { ok: true, meaning: [0, 2, 1], instead: null },
    }).s;
    expect(b.base).toBe("results");
    expect(sections(b)[0]?.items.map((x) => x.emoji)).toEqual([2, 0, 1]);
  });

  it("前の入力への返事は捨てる", () => {
    const first = typed(opened(), "a");
    const second = typed(first, "ab");
    expect(run(second, found(first.request, [0])).s).toEqual(second);
    const late = run(second, {
      type: "meaningFound",
      request: first.request,
      reply: { ok: true, meaning: [1], instead: null },
    }).s;
    expect(late).toEqual(second);
    expect(run(second, { type: "debounced", request: first.request }).effects).toEqual([]);
  });

  it("返事に意味の近いものが入っていれば（PC 内の検索、調べたことのある言葉）、後から聞かない", () => {
    const s = typed(opened(), "a");
    const r = run(s, found(s.request, [], [1]), {
      type: "debounced",
      request: s.request,
    });
    expect([r.s.base, r.effects.length, r.s.selected]).toEqual(["results", 0, 0]);
  });

  it("Gemini に失敗しても、言葉の一致は残る", () => {
    const s = typed(opened(), "a");
    const r = run(s, found(s.request, [1]), {
      type: "meaningFound",
      request: s.request,
      reply: { ok: false, reason: "offline" },
    }).s;
    expect([r.base, r.failure, sections(r)[0]?.items.length]).toEqual(["partial", "offline", 1]);
  });

  it("PC 内の検索に切り替えたら、結果を出したまま理由を覚え、次の入力で忘れる", () => {
    const s = typed(opened(), "a");
    const r = run(s, found(s.request, [1]), {
      type: "meaningFound",
      request: s.request,
      reply: { ok: true, meaning: [0], instead: "quota" },
    }).s;
    expect([r.base, r.failure, sections(r)[0]?.items.length]).toEqual(["results", "quota", 2]);
    expect(typed(r, "ab").failure).toBeNull();
    expect(run(r, { type: "input", text: "" }).s.failure).toBeNull();
  });

  it("PC 内のモデルを読めなければ、言葉の一致だけを出して理由を覚える", () => {
    const s = typed(opened({ keySource: "none" }), "a");
    const r = run(s, found(s.request, [1]), {
      type: "meaningFound",
      request: s.request,
      reply: { ok: false, reason: "model" },
    }).s;
    expect([r.base, r.failure, sections(r)[0]?.items.length]).toEqual(["partial", "model", 1]);
  });

  it("本体に頼めなかった理由は、選んでいる検索の相手に合わせる", () => {
    const failure = (over: Partial<Init>) => {
      const s = typed(opened(over), "a");
      return run(s, { type: "searchFailed", request: s.request }).s.failure;
    };
    expect(failure({})).toBe("server");
    expect(failure({ keySource: "none" })).toBe("model");
    expect(failure({ settings: { ...settings, useGemini: false } })).toBe("model");
  });

  it("先に出したものは、後から届いた結果で動かない", () => {
    expect(mergeResults([3, 1], [1, 2, 3, 0])).toEqual([3, 1, 2, 0]);
  });
});

describe("打っている間の表示", () => {
  const ids = (s: State) => sections(s)[0]?.items.map((x) => x.emoji);
  const meaning = (request: number, list: number[]): Event => ({
    type: "meaningFound",
    request,
    reply: { ok: true, meaning: list, instead: null },
  });
  const searched = () => {
    const s = typed(opened(), "a");
    return run(s, found(s.request, [0], [1, 2])).s;
  };

  it("一覧から打ち始めたら、何か見つかるまで一覧を残す", () => {
    let s = typed(opened(), "a");
    expect([showsResults(s), sections(s).length]).toEqual([false, 2]);
    s = run(s, found(s.request, [])).s;
    expect([showsResults(s), s.selected]).toEqual([false, -1]);
    s = run(s, meaning(s.request, [3])).s;
    expect([showsResults(s), ids(s), s.selected]).toEqual([true, [3], 0]);
  });

  it("次の結果が届くまで、前の結果を残す。続けて打っても空にならない", () => {
    let s = typed(typed(searched(), "ab"), "abc");
    expect(ids(s)).toEqual([0, 1, 2]);
    s = run(s, found(s.request, [2])).s;
    expect([ids(s), s.selected]).toEqual([[2, 0, 1], 0]);
    s = run(s, meaning(s.request, [3])).s;
    expect(ids(s)).toEqual([2, 3]);
  });

  it("残してある前の結果は、指すまで Enter でコピーしない", () => {
    let s = typed(searched(), "ab");
    const enter: Event = { type: "enter", close: false };
    expect(run(s, enter).effects).toEqual([]);
    s = run(s, found(s.request, [])).s;
    expect([ids(s), s.selected]).toEqual([[0, 1, 2], -1]);
    expect(run(s, enter).effects).toEqual([]);
    expect(run(s, { type: "hover", index: 1 }, enter).effects).toEqual([
      { type: "copy", char: "👍", close: false, insert: false },
    ]);
  });

  it("指していた絵文字が次の結果にもあれば、選んだままにする", () => {
    let s = typed(searched(), "ab");
    s = run(s, found(s.request, []), { type: "hover", index: 1 }).s;
    expect(run(s, meaning(s.request, [3, 2, 1])).s.selected).toBe(2);
    expect(run(s, meaning(s.request, [3, 2])).s.selected).toBe(0);
  });

  it("意味検索に失敗したら、前の結果を残さない", () => {
    let s = typed(searched(), "ab");
    s = run(s, found(s.request, [3]), { type: "searchFailed", request: s.request }).s;
    expect([s.base, ids(s)]).toEqual(["partial", [3]]);
  });
});

describe("コピー", () => {
  it("開いたままと、閉じるを分ける。失敗したら閉じない", () => {
    const s = opened();
    const r = run(s, { type: "pick", index: 0, close: true });
    expect(r.effects).toEqual([{ type: "copy", char: "✨", close: true, insert: false }]);
    const ok = run(r.s, {
      type: "copied",
      char: "✨",
      ok: true,
      close: true,
      insert: false,
      inserted: false,
      recent: ["✨"],
    });
    expect(ok.s.base).toBe("hidden");
    const bad = run(r.s, {
      type: "copied",
      char: "✨",
      ok: false,
      close: true,
      insert: false,
      inserted: false,
      recent: [],
    });
    expect([bad.s.base, bad.s.status?.kind]).toEqual(["list", "error"]);
  });

  it("最近使った並びは、次に開くまで変えない", () => {
    let s = opened({ recent: ["🎄"] });
    s = run(
      s,
      { type: "pick", index: 1, close: false },
      {
        type: "copied",
        char: "✨",
        ok: true,
        close: false,
        insert: false,
        inserted: false,
        recent: ["✨", "🎄"],
      },
    ).s;
    expect(sections(s)[0]?.items.map((x) => x.char)).toEqual(["🎄"]);
    s = run(s, { type: "closeRequested" }, summoned).s;
    expect(sections(s)[0]?.items.map((x) => x.char)).toEqual(["✨", "🎄"]);
  });

  it("コピーの返事を待つ間に押したら、最後の 1 つを続けてコピーする", () => {
    let s = opened();
    s = run(s, { type: "pick", index: 0, close: false }).s;
    const more = run(s, { type: "pick", index: 1, close: false }, { type: "pick", index: 2, close: false });
    expect(more.effects).toEqual([]);
    const next = run(more.s, {
      type: "copied",
      char: "✨",
      ok: true,
      close: false,
      insert: false,
      inserted: false,
      recent: ["✨"],
    });
    expect(next.effects).toEqual([{ type: "copy", char: "🎄", close: false, insert: false }]);
  });
});

describe("カーソルのある所に入れる", () => {
  const inserting = () => opened({ settings: { ...settings, insert: true } });
  const pick = (index: number, close = false): Event => ({ type: "pick", index, close });
  const copied = (char: string, inserted: boolean, close = false): Event => ({
    type: "copied",
    char,
    ok: true,
    close,
    insert: true,
    inserted,
    recent: [char],
  });

  it("選ぶとコピーと一緒に頼み、開いたままにする", () => {
    const r = run(inserting(), pick(0));
    expect(r.effects).toEqual([{ type: "copy", char: "✨", close: false, insert: true }]);
    const done = run(r.s, copied("✨", true)).s;
    expect([done.base, done.status]).toEqual(["list", { kind: "info", text: "✨ を入れました" }]);
  });

  it("入れられなかったら、閉じるはずのときも開いたままにして知らせる", () => {
    const s = run(inserting(), pick(0, true)).s;
    expect(run(s, copied("✨", true, true)).s.base).toBe("hidden");
    const missed = run(s, copied("✨", false, true)).s;
    expect([missed.base, missed.status?.kind]).toEqual(["list", "error"]);
  });

  it("返事を待つ間に押したものは、押した順に全部入れる", () => {
    let r = run(inserting(), pick(0), pick(1), pick(2));
    const order = r.effects.concat();
    for (const char of ["✨", "👍", "🎄"]) {
      r = run(r.s, copied(char, true));
      order.push(...r.effects);
    }
    expect(order.map((e) => e.type === "copy" && e.char)).toEqual(["✨", "👍", "🎄"]);
    expect(r.s.busy.copy).toBe(false);
  });
});

describe("フォーカスを使っているアプリに返す", () => {
  const inserting = { settings: { ...settings, insert: true } };
  const rest: Effect = { type: "show", focus: false };
  const front: Effect = { type: "show", focus: true };
  const again: Event = { type: "summoned", visible: true, focused: false };
  /** 絵文字を入れた後のように、操作が使っているアプリに戻った状態 */
  const rested = (over: Partial<Init> = {}) => run(opened({ ...inserting, ...over }), { type: "deactivated" }).s;

  it("設定がオンでもオフでも、どこから開いても、すぐ検索欄に打てる", () => {
    for (const over of [{}, inserting])
      for (const from of [summoned, { type: "opened" } as const]) {
        const r = run(initialState(init(over)), from);
        expect([r.s.resting, r.effects]).toEqual([false, [front, { type: "focusSearch", select: false }]]);
      }
  });

  it("操作中のショートカットは隠し、返した後のショートカットは検索欄に戻る", () => {
    const pressed: Event = { type: "summoned", visible: true, focused: true };
    expect(kinds(run(opened(inserting), pressed).effects)).toEqual(["hide"]);
    const back = run(rested(), again);
    expect([back.s.resting, back.effects]).toEqual([false, [front, { type: "focusSearch", select: true }]]);
  });

  it("検索欄を押すか、設定を開くと取る", () => {
    const s = rested();
    expect(run(s, { type: "searchPressed" }).effects).toEqual([front, { type: "focusSearch", select: false }]);
    const panel = run(s, { type: "settingsToggled" });
    expect([panel.s.resting, panel.effects]).toEqual([false, [front]]);
  });

  it("取っていないときは、選んだり閉じたりしても検索欄にカーソルを入れない", () => {
    const s = rested({ history: ["a"] });
    expect(run(s, { type: "historyToggled" }, { type: "dismiss" }).effects).toEqual([]);
    const picked = run(s, { type: "variants", index: 1 }, { type: "pickVariant", index: 1, close: false });
    expect(kinds(picked.effects)).toEqual(["copy"]);
  });

  it("ほかのアプリが前に出たら、取らない形に戻る。検索の途中なら言葉は残す", () => {
    const s = typed(opened(inserting), "a");
    const left = run(s, { type: "deactivated" });
    expect([left.s.resting, left.s.query, left.effects]).toEqual([true, "a", [rest]]);
    expect(run(left.s, { type: "deactivated" }).effects).toEqual([]);
    expect(run(opened(), { type: "deactivated" }).effects).toEqual([]);
    const panel = run(s, { type: "settingsToggled" }, { type: "deactivated" });
    expect(panel.s.resting).toBe(false);
  });
});

describe("更新", () => {
  it("隠れている間に届いた新しい版も覚え、押したら 1 回だけ始める", () => {
    const s = run(initialState(init()), { type: "updateReady", version: "2.0.0" }, summoned).s;
    expect(s.update).toBe("2.0.0");
    const r = run(s, { type: "updatePressed" }, { type: "updatePressed" });
    expect(r.effects).toEqual([{ type: "applyUpdate" }]);
    const failed = run(r.s, { type: "updateFailed" }).s;
    expect([failed.updateMessage?.kind, failed.busy.update]).toEqual(["error", false]);
  });

  it("新しい版が無ければ、何も始めない", () => {
    expect(run(opened(), { type: "updatePressed" }).effects).toEqual([]);
  });
});

describe("履歴", () => {
  it("検索結果を見てからコピー・消去・閉じるをした言葉だけを残す", () => {
    const s = typed(opened(), "くり");
    expect(kinds(run(s, { type: "input", text: "くりす" }).effects)).not.toContain("addHistory");
    const shown = run(s, found(s.request, [], [2])).s;
    expect(run(shown, { type: "input", text: "" }).effects).toEqual([{ type: "addHistory", query: "くり" }]);
    expect(kinds(run(shown, { type: "closeRequested" }).effects)).toEqual(["addHistory", "hide"]);
    const copied = run(
      shown,
      { type: "enter", close: false },
      { type: "copied", char: "🎄", ok: true, close: false, insert: false, inserted: false, recent: [] },
    );
    expect(copied.effects.filter((e) => e.type === "addHistory")).toHaveLength(1);
    const closed = run(
      shown,
      { type: "enter", close: true },
      { type: "copied", char: "🎄", ok: true, close: true, insert: false, inserted: false, recent: [] },
    );
    expect(closed.effects.filter((e) => e.type === "addHistory")).toHaveLength(1);
  });

  it("検索欄に文字があっても絞らず、選ぶとすぐ検索する", () => {
    let s = typed(opened({ history: ["クリスマス", "お正月"] }), "正");
    s = run(s, { type: "historyToggled" }).s;
    expect([shownHistory(s), s.historyIndex]).toEqual([["クリスマス", "お正月"], 0]);
    const r = run(s, { type: "move", direction: "down" }, { type: "enter", close: false });
    expect([r.s.query, r.s.overlay]).toEqual(["お正月", null]);
    expect(kinds(r.effects)).toEqual(["search", "debounce"]);
  });

  it("新しい順に 10 件だけ出し、その中で選ぶ", () => {
    const history = Array.from({ length: 12 }, (_, i) => String(i));
    let s = run(opened({ history }), { type: "historyToggled" }).s;
    expect(shownHistory(s)).toEqual(history.slice(0, 10));
    for (let i = 0; i < 12; i++) s = run(s, { type: "move", direction: "down" }).s;
    expect(s.historyIndex).toBe(9);
  });

  it("消した後も、選んでいる場所が一覧の中に収まる", () => {
    let s = run(opened({ history: ["a", "b"] }), { type: "historyToggled" }, { type: "move", direction: "down" }).s;
    const r = run(s, { type: "historyRemoveSelected" });
    expect(r.effects).toEqual([{ type: "removeHistory", query: "b" }]);
    s = run(r.s, { type: "historyChanged", history: ["a"], ok: true }).s;
    expect(s.historyIndex).toBe(0);
  });
});

describe("肌の色などの違い", () => {
  it("いつもの色を当てる。2 人の色が違うものは選ばない", () => {
    expect(toned(emojis[1] as Emoji, "light")).toBe("👍🏻");
    expect(toned(emojis[3] as Emoji, "dark")).toBe("🤝🏿");
    expect(toned(emojis[0] as Emoji, "dark")).toBe("✨");
    expect(toned(emojis[1] as Emoji, "medium")).toBe("👍");
  });

  it("違いを選んでコピーする。違いが無ければ開かない", () => {
    const s = run(opened(), { type: "variants", index: 1 }).s;
    const r = run(s, { type: "pickVariant", index: 2, close: false });
    expect(r.effects[0]).toEqual({ type: "copy", char: "👍🏿", close: false, insert: false });
    expect(r.s.overlay).toBeNull();
    expect(run(opened(), { type: "variants", index: 0 }).s.overlay).toBeNull();
  });

  it("開いている間に届いた検索の返事は、下で反映される", () => {
    let s = typed(opened(), "a");
    s = run(s, found(s.request, [1]), { type: "variants", index: 0 }).s;
    s = run(s, {
      type: "meaningFound",
      request: s.request,
      reply: { ok: true, meaning: [0], instead: null },
    }).s;
    expect([s.overlay, s.base, sections(s)[0]?.items.length]).toEqual(["variants", "results", 2]);
  });
});

describe("矢印キー", () => {
  // 3 列で、1 つ目の節に 4 個、2 つ目に 5 個
  const go = (from: number, dir: "left" | "right" | "up" | "down") => moveSelection([4, 5], 3, from, dir);
  it("節をまたいで、同じ列へ動く", () => {
    expect(go(-1, "down")).toBe(0);
    expect(go(0, "down")).toBe(3);
    expect(go(2, "down")).toBe(3);
    expect(go(3, "down")).toBe(4);
    expect(go(5, "up")).toBe(3);
    expect(go(4, "up")).toBe(3);
    expect(go(1, "up")).toBe(-1);
    expect(go(8, "right")).toBe(8);
    expect(go(8, "down")).toBe(8);
  });
  it("空の節は飛ばし、何も無ければ動かない", () => {
    expect(moveSelection([2, 0, 2], 3, 0, "down")).toBe(2);
    expect(moveSelection([0], 3, -1, "down")).toBe(-1);
  });
});

describe("設定", () => {
  it("保存に失敗したら元に戻す。待つ間に変えたものは、返事の後に続けて保存する", () => {
    const a = run(opened(), { type: "settingsToggled" }, { type: "settingChanged", patch: { tone: "dark" } });
    expect(a.s.settings.tone).toBe("dark");
    const more = run(
      a.s,
      { type: "settingChanged", patch: { autostart: true } },
      { type: "settingChanged", patch: { tone: "light" } },
    );
    expect([more.effects, more.s.settings.autostart]).toEqual([[], true]);
    const saved = run(more.s, {
      type: "settingsSaved",
      ok: true,
      message: "",
      settings: a.s.settings,
    });
    expect(saved.effects).toMatchObject([{ type: "saveSettings", settings: { autostart: true, tone: "light" } }]);
    const back = run(a.s, {
      type: "settingsSaved",
      ok: false,
      message: "だめ",
      settings,
    }).s;
    expect([back.settings.tone, back.settingsMessage?.text]).toEqual(["none", "だめ"]);
  });

  it("検索の相手を変えると保存し、前のキーの知らせを消す", () => {
    const s = run(
      opened(),
      { type: "settingsToggled" },
      { type: "keyResult", keySource: "saved", ok: true, message: "これからは Gemini で検索します" },
    ).s;
    expect(run(s, { type: "settingChanged", patch: { tone: "dark" } }).s.keyMessage).toEqual(s.keyMessage);
    const r = run(s, { type: "settingChanged", patch: { useGemini: false } });
    expect(r.s.keyMessage).toBeNull();
    expect(r.effects).toMatchObject([{ type: "saveSettings", settings: { useGemini: false } }]);
  });

  it("キーを待っている間は今のショートカットを止め、やめたら戻す", () => {
    const s = run(opened(), { type: "settingsToggled" }, { type: "captureStarted" });
    expect(s.effects).toEqual([{ type: "pauseShortcut", paused: true }]);
    expect(run(s.s, { type: "escape" }).effects).toEqual([{ type: "pauseShortcut", paused: false }]);
    expect(run(s.s, { type: "escape" }).s.overlay).toBe("settings");
    expect(kinds(run(s.s, { type: "closeRequested" }).effects)).toEqual(["pauseShortcut", "hide"]);
  });

  it("大きさは 16〜96 に収まり、戻すと 24 になる", () => {
    let s = opened();
    for (let i = 0; i < 20; i++) {
      s = run(s, { type: "zoom", step: 1 }).s;
      s = run(s, {
        type: "settingsSaved",
        ok: true,
        message: "",
        settings: s.settings,
      }).s;
    }
    expect(s.settings.emojiSize).toBe(96);
    expect(run(s, { type: "zoom", step: 0 }).s.settings.emojiSize).toBe(24);
    const small = opened({ settings: { ...settings, emojiSize: 16 } });
    expect(run(small, { type: "zoom", step: -1 }).effects).toEqual([]);
  });
});

describe("大きさの保存", () => {
  it("保存を待つ間もすぐ変わり、最後の大きさを保存する", () => {
    let s = run(opened(), { type: "zoom", step: 1 }, { type: "zoom", step: 1 }, { type: "zoom", step: 1 }).s;
    expect(s.settings.emojiSize).toBe(64);
    const r = run(s, {
      type: "settingsSaved",
      ok: true,
      message: "",
      settings: { ...settings, emojiSize: 48 },
    });
    expect(r.effects).toMatchObject([{ type: "saveSettings", settings: { emojiSize: 64 } }]);
    s = run(r.s, {
      type: "settingsSaved",
      ok: true,
      message: "",
      settings: r.s.settings,
    }).s;
    expect([s.settings.emojiSize, s.busy.settings]).toEqual([64, false]);
  });
});

describe("初回の案内", () => {
  it("終えるまで、検索などは受けない", () => {
    const s = opened({ settings: { ...settings, welcomed: false } });
    expect(s.overlay).toBe("welcome");
    expect(run(s, { type: "input", text: "a" }).s).toEqual(s);
    const r = run(s, { type: "welcomeDone", autostart: true });
    expect(r.s.overlay).toBeNull();
    expect(r.s.settings).toMatchObject({ welcomed: true, autostart: true });
    expect(kinds(r.effects)).toEqual(["saveSettings", "focusSearch"]);
  });
});

describe("レビューで見つかった動き", () => {
  const searched = () => {
    const s = run(opened({ history: ["a", "b"] }), { type: "input", text: "a" }).s;
    return run(s, { type: "found", request: s.request, reply: { words: [0], meaning: [1] } }).s;
  };

  it("消した検索語は、隠したり検索欄を空にしたりしても履歴に戻らない", () => {
    expect(kinds(run(searched(), { type: "closeRequested" }).effects)).toContain("addHistory");
    const cleared = run(searched(), { type: "settingsToggled" }, { type: "historyCleared" }).s;
    expect(kinds(run(cleared, { type: "closeRequested" }).effects)).toEqual(["hide"]);
    const removed = run(searched(), { type: "historyToggled" }, { type: "historyPicked", index: 0 }).s;
    const again = run(removed, { type: "found", request: removed.request, reply: { words: [0], meaning: [1] } }).s;
    const gone = run(again, { type: "historyToggled" }, { type: "historyRemoved", index: 0 }, { type: "escape" }).s;
    expect(kinds(run(gone, { type: "escape" }).effects)).toEqual(["hide"]);
    expect(run(gone, { type: "input", text: "" }).effects).toEqual([]);
    // 次に検索した言葉は、また残る
    const next = run(gone, { type: "input", text: "b" }).s;
    const found = run(next, { type: "found", request: next.request, reply: { words: [0], meaning: [1] } }).s;
    expect(kinds(run(found, { type: "closeRequested" }).effects)).toContain("addHistory");
  });

  it("違いの一覧を開いたまま打ったら、閉じて検索する", () => {
    const s = run(opened(), { type: "input", text: "a" }).s;
    const open = { ...s, overlay: "variants" as const, variants: { emoji: 0, index: 0, anchor: 0 } };
    const r = run(open, { type: "input", text: "ab" });
    expect([r.s.overlay, r.s.variants, r.s.query]).toEqual([null, null, "ab"]);
  });

  it("使えないキーは理由を出し、キー待ちを続ける", () => {
    const s = run(opened(), { type: "settingsToggled" }, { type: "captureStarted" }, { type: "captureRejected" }).s;
    expect([s.capturing, s.settingsMessage?.kind]).toEqual([true, "error"]);
  });
});
