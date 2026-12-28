// ルートの状態機械（docs/spec.md 9 章）。画面も本体も触らず、出来事から次の状態と「やること」を決める。
// 部品はどれも、ここが決めた状態を表示し、操作をここへ届けるだけにする。
import type { BuildInfo, Emoji, Failure, Init, KeySource, Link, MeaningReply, SearchReply, Settings } from "./types";

export const MIN_SIZE = 16;
export const MAX_SIZE = 96;
export const DEFAULT_SIZE = 24;
const SIZE_STEP = 8;
/** 入力が止まってから Gemini に送るまで（ミリ秒） */
export const DEBOUNCE_MS = 300;

/** 前の結果から残して見せる数の上限 */
const CARRY_MAX = 100;

/** 履歴の一覧に出す数 */
const HISTORY_SHOWN = 10;

/** 重ねて出すものを除いた、下地の状態 */
export type Base = "hidden" | "list" | "searching" | "results" | "partial";
export type Overlay = "history" | "variants" | "settings" | "welcome";

export interface Item {
  /** 絵文字の番号（emojis の並び） */
  emoji: number;
  /** 実際に見せてコピーする文字。肌の色などを含む */
  char: string;
}

export interface Section {
  id: string;
  items: Item[];
}

export interface Status {
  kind: "info" | "error";
  text: string;
}

export interface State {
  base: Base;
  overlay: Overlay | null;
  emojis: Emoji[];
  /** この Windows では絵にならない絵文字の番号 */
  hidden: ReadonlySet<number>;
  settings: Settings;
  keySource: KeySource;
  build: BuildInfo;
  query: string;
  /** 今の検索の番号。古い返事を見分ける */
  request: number;
  words: number[] | null;
  meaning: number[] | null;
  /** 次の結果が届くまで残しておく、前の結果。一覧から検索を始めたときは null で、一覧を残す */
  carried: number[] | null;
  failure: Failure | null;
  /** 選んでいる場所（全部の節を通した番号）。無ければ -1 */
  selected: number;
  columns: number;
  recent: string[];
  /** 今見せている並び。次に窓を開くまで変えない */
  shownRecent: string[];
  history: string[];
  historyIndex: number;
  /** 違いの一覧を出している絵文字と、その中で選んでいる場所 */
  variants: { emoji: number; index: number; anchor: number } | null;
  status: Status | null;
  /** 本体の返事を待っている操作。待つ間は同じ種類の操作を受けない */
  busy: { copy: boolean; settings: boolean; key: boolean; update: boolean };
  /** コピーの返事を待つ間に押されたもの。コピーだけならいちばん新しい 1 つ、カーソルのある所にも入れるなら全部 */
  nextCopies: { char: string; close: boolean }[];
  keyMessage: Status | null;
  settingsMessage: Status | null;
  /** 最近使った絵文字や検索履歴を消した結果 */
  recordMessage: Status | null;
  /** ショートカットを決めるために、キーを待っている */
  capturing: boolean;
  /** 保存の返事を待つ間に変えた設定。見た目は先に変え、返事が来てから保存する */
  pending: Partial<Settings> | null;
  /** 今の検索語は履歴に残さない。消した言葉が、隠したときに戻るのを防ぐ */
  forget: boolean;
  /** 今の検索結果の中で、絵文字を指したか */
  pointed: boolean;
  /**
   * フォーカスを取らずに出しているか。使っているアプリにカーソルがあり、キー入力は届かない。
   * 「カーソルのある所に入れる」がオンのとき、絵文字を入れた後や、ほかのアプリに移った後にこうなる
   */
  resting: boolean;
  /** ダウンロードまで済んだ新しい版 */
  update: string | null;
  updateMessage: Status | null;
  /** 開くたびに増える。画面は、変わったら一覧を先頭に戻す */
  visit: number;
}

export type Direction = "left" | "right" | "up" | "down";

export type Event =
  | { type: "summoned"; visible: boolean; focused: boolean }
  | { type: "opened" }
  | { type: "openSettings" }
  | { type: "closeRequested" }
  /** ほかのアプリが前に出た */
  | { type: "deactivated" }
  | { type: "searchPressed" }
  | { type: "input"; text: string }
  | { type: "debounced"; request: number }
  | { type: "found"; request: number; reply: SearchReply }
  | { type: "meaningFound"; request: number; reply: MeaningReply }
  | { type: "searchFailed"; request: number }
  | { type: "columns"; columns: number }
  | { type: "move"; direction: Direction }
  | { type: "hover"; index: number }
  | { type: "pick"; index: number; close: boolean }
  | { type: "enter"; close: boolean }
  | { type: "escape" }
  | {
      type: "copied";
      char: string;
      ok: boolean;
      close: boolean;
      /** カーソルのある所にも入れるよう頼んだか、入れられたか */
      insert: boolean;
      inserted: boolean;
      recent: string[];
    }
  | { type: "variants"; index: number }
  | { type: "variantsOfSelected" }
  | { type: "pickVariant"; index: number; close: boolean }
  | { type: "dismiss" }
  | { type: "historyToggled" }
  | { type: "historyPicked"; index: number }
  | { type: "historyRemoved"; index: number }
  | { type: "historyRemoveSelected" }
  | { type: "historyChanged"; history: string[]; ok: boolean }
  | { type: "zoom"; step: 1 | -1 | 0 }
  | { type: "settingsToggled" }
  | { type: "settingChanged"; patch: Partial<Settings> }
  | { type: "settingsSaved"; settings: Settings; ok: boolean; message: string }
  | { type: "captureStarted" }
  | { type: "captureStopped" }
  /** ショートカットに使えないキーが押された */
  | { type: "captureRejected" }
  | { type: "keySubmitted"; key: string }
  | { type: "keyRemoved" }
  | { type: "keyTested" }
  | { type: "keyResult"; keySource: KeySource; ok: boolean; message: string }
  | { type: "recentCleared" }
  | { type: "historyCleared" }
  | { type: "cleared"; what: "recent" | "history"; ok: boolean; recent: string[]; history: string[] }
  | { type: "linkPressed"; link: Link }
  | { type: "updateReady"; version: string }
  | { type: "updatePressed" }
  | { type: "updateFailed" }
  | { type: "welcomeDone"; autostart: boolean }
  | { type: "sectionPicked"; id: string };

export type Effect =
  /** focus が false なら、使っているアプリにフォーカスを残す */
  | { type: "show"; focus: boolean }
  | { type: "hide" }
  | { type: "focusSearch"; select: boolean }
  /** 選んでいる絵文字が見えるところまで動かす */
  | { type: "reveal"; index: number }
  | { type: "scrollTo"; id: string }
  | { type: "search"; request: number; query: string }
  | { type: "debounce"; request: number }
  | { type: "searchMeaning"; request: number; query: string }
  | { type: "copy"; char: string; close: boolean; insert: boolean }
  | { type: "addHistory"; query: string }
  | { type: "removeHistory"; query: string }
  | { type: "saveSettings"; settings: Settings; previous: Settings }
  | { type: "pauseShortcut"; paused: boolean }
  | { type: "saveKey"; key: string }
  | { type: "removeKey" }
  | { type: "testKey" }
  | { type: "clear"; what: "recent" | "history" }
  | { type: "openLink"; link: Link }
  /** うまくいけば、アプリが終わって新しい版で起動し直す */
  | { type: "applyUpdate" };

export type Step = [State, Effect[]];

export function initialState(init: Init): State {
  return {
    base: "hidden",
    overlay: null,
    emojis: init.emojis,
    hidden: new Set(),
    settings: init.settings,
    keySource: init.keySource,
    build: init.build,
    query: "",
    request: 0,
    words: null,
    meaning: null,
    carried: null,
    failure: null,
    selected: -1,
    columns: 1,
    recent: init.recent,
    shownRecent: init.recent,
    history: init.history,
    historyIndex: -1,
    variants: null,
    status: startStatus(init),
    busy: { copy: false, settings: false, key: false, update: false },
    nextCopies: [],
    keyMessage: null,
    settingsMessage: init.shortcutFailed ? shortcutTaken : null,
    recordMessage: null,
    capturing: false,
    pending: null,
    forget: false,
    pointed: false,
    resting: false,
    update: init.update,
    updateMessage: null,
    visit: 0,
  };
}

const shortcutTaken: Status = {
  kind: "error",
  text: "このショートカットは、ほかのアプリが使っています。別のキーにしてください",
};

function startStatus(init: Init): Status | null {
  return init.storeProblem
    ? {
        kind: "error",
        text: "保存したファイルの一部を読めなかったので、初期値で始めました",
      }
    : null;
}

// ---- 表示するものを、状態から決める ----

const TONE_MARK: Record<string, string> = {
  light: "\u{1F3FB}",
  mediumLight: "\u{1F3FC}",
  medium: "\u{1F3FD}",
  mediumDark: "\u{1F3FE}",
  dark: "\u{1F3FF}",
};
const plain = (s: string) => s.replaceAll("\uFE0F", "");
const withoutTone = (s: string) => plain(s.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, ""));

/** いつもの肌の色を当てた文字。その色が無い絵文字は、そのまま */
export function toned(e: Emoji, tone: Settings["tone"]): string {
  const mark = TONE_MARK[tone];
  if (!mark) return e.char;
  const hit = e.variants.find((v) => {
    const marks = v.char.match(/[\u{1F3FB}-\u{1F3FF}]/gu);
    return marks?.every((m) => m === mark) && withoutTone(v.char) === plain(e.char);
  });
  return hit?.char ?? e.char;
}

/** 言葉の一致を先に、意味の近さをその後ろに。先に出したものの位置は動かさない */
export function mergeResults(words: number[], meaning: number[] | null): number[] {
  const seen = new Set(words);
  return [...words, ...(meaning ?? []).filter((i) => !seen.has(i))];
}

/** 今の状態で見せる検索結果。意味の近いものが届くまでは、前の結果を後ろに残す。1 文字ごとに画面が空になるのを防ぐ */
function resultsOf(s: State): number[] {
  const rest = s.base === "searching" ? (s.meaning ?? s.carried) : s.meaning;
  return mergeResults(s.words ?? [], rest).filter((i) => !s.hidden.has(i));
}

/** 検索結果を見せるか。一覧から打ち始めて、まだ何も見つかっていない間は、一覧のままにする */
export function showsResults(s: State): boolean {
  return isSearch(s.base) && !(s.base === "searching" && s.carried === null && !s.words?.length);
}

export function sections(s: State): Section[] {
  const item = (i: number): Item => ({
    emoji: i,
    char: toned(s.emojis[i] as Emoji, s.settings.tone),
  });
  if (showsResults(s)) return [{ id: "results", items: resultsOf(s).map(item) }];
  const at = new Map<string, number>();
  s.emojis.forEach((e, i) => {
    at.set(e.char, i);
    for (const v of e.variants) at.set(v.char, i);
  });
  const recent = s.shownRecent.flatMap((char) => {
    const emoji = at.get(char);
    return emoji === undefined || s.hidden.has(emoji) ? [] : [{ emoji, char }];
  });
  const groups = new Map<string, Item[]>();
  s.emojis.forEach((e, i) => {
    if (s.hidden.has(i)) return;
    const list = groups.get(e.group) ?? [];
    list.push(item(i));
    groups.set(e.group, list);
  });
  const out: Section[] = recent.length ? [{ id: "recent", items: recent }] : [];
  for (const [id, items] of groups) out.push({ id, items });
  return out;
}

/** 履歴の一覧に出すもの。検索欄に文字があっても絞らない */
export function shownHistory(s: State): string[] {
  return s.history.slice(0, HISTORY_SHOWN);
}

const isSearch = (b: Base) => b === "searching" || b === "results" || b === "partial";

/** 節をまたいで、見た目どおりに上下左右へ動かす */
export function moveSelection(lengths: number[], columns: number, from: number, dir: Direction): number {
  const total = lengths.reduce((a, b) => a + b, 0);
  if (total === 0) return -1;
  if (from < 0) return dir === "down" || dir === "right" ? 0 : -1;
  if (dir === "left") return Math.max(0, from - 1);
  if (dir === "right") return Math.min(total - 1, from + 1);
  let start = 0;
  let k = 0;
  while (k < lengths.length && from >= start + (lengths[k] ?? 0)) start += lengths[k++] ?? 0;
  const length = lengths[k] ?? 0;
  const local = from - start;
  const column = local % columns;
  if (dir === "down") {
    if (local + columns < length) return from + columns;
    const lastRow = Math.floor((length - 1) / columns);
    if (Math.floor(local / columns) < lastRow) return start + length - 1;
    const next = lengths.findIndex((n, i) => i > k && n > 0);
    return next < 0 ? from : start + length + Math.min(column, (lengths[next] ?? 1) - 1);
  }
  if (local >= columns) return from - columns;
  let prev = k - 1;
  while (prev >= 0 && !lengths[prev]) prev--;
  if (prev < 0) return -1;
  const n = lengths[prev] ?? 0;
  const lastRowStart = Math.floor((n - 1) / columns) * columns;
  return start - n + Math.min(lastRowStart + column, n - 1);
}

// ---- 出来事を受ける ----

const none: Effect[] = [];
const show: Effect = { type: "show", focus: true };
const flat = (s: State) => sections(s).flatMap((x) => x.items);

/** 検索結果を見ているときの言葉だけを履歴に残す。入力の途中は残さない */
function rememberQuery(s: State): Effect[] {
  const query = s.query.trim();
  if (s.forget) return none;
  return (s.base === "results" || s.base === "partial") && query ? [{ type: "addHistory", query }] : none;
}

function toList(s: State): State {
  return {
    ...s,
    base: "list",
    query: "",
    request: s.request + 1,
    words: null,
    meaning: null,
    carried: null,
    failure: null,
    selected: -1,
    forget: false,
    pointed: false,
  };
}

function hide(s: State): Step {
  const paused: Effect[] = s.capturing ? [{ type: "pauseShortcut", paused: false }] : none;
  return [
    {
      ...toList(s),
      base: "hidden",
      resting: false,
      overlay: null,
      variants: null,
      historyIndex: -1,
      capturing: false,
      status: null,
      keyMessage: null,
      recordMessage: null,
      // 初回の案内は、終えるまで同じ知らせを出す
      settingsMessage: s.overlay === "welcome" ? s.settingsMessage : null,
      nextCopies: [],
    },
    [...rememberQuery(s), ...paused, { type: "hide" }],
  ];
}

/** 検索欄に打てるように、フォーカスを取る */
function activate(s: State, select: boolean): Step {
  return [{ ...s, resting: false }, [show, { type: "focusSearch", select }]];
}

function open(s: State): Step {
  return [
    {
      ...toList(s),
      resting: false,
      overlay: s.settings.welcomed ? null : "welcome",
      shownRecent: s.recent,
      visit: s.visit + 1,
    },
    [show, { type: "focusSearch", select: false }],
  ];
}

function search(s: State, text: string): Step {
  if (!text.trim()) return [{ ...toList(s), query: text, overlay: null, variants: null, historyIndex: -1 }, rememberQuery(s)];
  const request = s.request + 1;
  const next: State = {
    ...s,
    base: "searching",
    overlay: null,
    variants: null,
    forget: false,
    pointed: false,
    historyIndex: -1,
    query: text,
    request,
    words: null,
    meaning: null,
    // 返事が届く前に次の文字が来たら、残しているものをそのまま持ち越す
    carried: s.words && showsResults(s) ? resultsOf(s).slice(0, CARRY_MAX) : s.carried,
    failure: null,
    status: null,
  };
  return [
    next,
    [
      { type: "search", request, query: text.trim() },
      { type: "debounce", request },
    ],
  ];
}

/** 結果が入れ替わったとき、自分で指した絵文字が残っていれば選んだままにし、無ければ先頭を選ぶ */
function settle(before: State, after: State): State {
  const items = flat(after);
  const first = items.length ? 0 : -1;
  const old = before.pointed || before.variants ? flat(before)[before.selected] : undefined;
  const kept = old ? items.findIndex((x) => x.emoji === old.emoji) : -1;
  const variants = after.variants && { ...after.variants, anchor: kept };
  return { ...after, variants, selected: kept < 0 ? first : kept, pointed: after.pointed && kept >= 0 };
}

function copy(s: State, char: string, close: boolean): Step {
  const { insert } = s.settings;
  if (s.busy.copy) return [{ ...s, nextCopies: [...(insert ? s.nextCopies : []), { char, close }] }, none];
  return [{ ...s, busy: { ...s.busy, copy: true } }, [{ type: "copy", char, close, insert }]];
}

function save(s: State, patch: Partial<Settings>): Step {
  const settings = { ...s.settings, ...patch };
  if (s.busy.settings) return [{ ...s, settings, pending: { ...s.pending, ...patch } }, none];
  return [
    {
      ...s,
      settings,
      settingsMessage: null,
      busy: { ...s.busy, settings: true },
    },
    [{ type: "saveSettings", settings, previous: s.settings }],
  ];
}

function openVariants(s: State, index: number): Step {
  const item = flat(s)[index];
  const emoji = item && s.emojis[item.emoji];
  if (!item || !emoji || s.overlay) return [s, none];
  if (emoji.variants.length === 0)
    return [
      {
        ...s,
        selected: index,
        status: {
          kind: "info",
          text: `${item.char} に肌の色などの違いはありません`,
        },
      },
      none,
    ];
  const list = [emoji.char, ...emoji.variants.map((v) => v.char)];
  const at = Math.max(0, list.indexOf(item.char));
  return [
    {
      ...s,
      overlay: "variants",
      selected: index,
      variants: { emoji: item.emoji, index: at, anchor: index },
    },
    none,
  ];
}

function closeOverlay(s: State): Step {
  if (s.overlay === "settings") {
    const paused: Effect[] = s.capturing ? [{ type: "pauseShortcut", paused: false }] : none;
    return [
      {
        ...toList(s),
        overlay: null,
        capturing: false,
        keyMessage: null,
        settingsMessage: null,
        recordMessage: null,
      },
      [...paused, { type: "focusSearch", select: false }],
    ];
  }
  return [{ ...s, overlay: null, variants: null, historyIndex: -1 }, [{ type: "focusSearch", select: false }]];
}

/** 違いの一覧で、横に並べる数 */
export const VARIANT_COLUMNS = 6;

export function step(s: State, e: Event): Step {
  const [next, effects] = decide(s, e);
  // フォーカスを取らずに出している間は、検索欄にカーソルを入れない
  return [next, next.resting ? effects.filter((x) => x.type !== "focusSearch") : effects];
}

function decide(s: State, e: Event): Step {
  if (s.overlay === "welcome" && !WELCOME_EVENTS.has(e.type)) return [s, none];
  if (s.base === "hidden" && !HIDDEN_EVENTS.has(e.type)) return [s, none];

  switch (e.type) {
    case "summoned":
      if (!e.visible || s.base === "hidden") return open(s);
      return e.focused ? hide(s) : activate(s, s.overlay === null);
    case "opened":
      return s.base === "hidden" ? open(s) : [{ ...s, resting: false }, [show]];
    case "openSettings": {
      const [shown, effects] = s.base === "hidden" ? open(s) : ([{ ...s, resting: false }, [show]] as Step);
      if (shown.overlay === "welcome") return [shown, effects];
      return [{ ...shown, overlay: "settings", variants: null }, effects.filter((x) => x.type !== "focusSearch")];
    }
    case "closeRequested":
      return hide(s);
    case "deactivated":
      // 設定では、ほかのアプリからキーを写してきて貼ることがあるので、フォーカスを取れるままにする
      if (!s.settings.insert || s.resting || s.overlay === "settings" || s.overlay === "welcome") return [s, none];
      return [{ ...s, resting: true }, [{ type: "show", focus: false }]];
    case "searchPressed":
      return s.resting ? activate(s, false) : [s, none];

    case "input":
      if (s.overlay === "settings" || s.overlay === "welcome") return [s, none];
      return search(s, e.text);
    case "found": {
      if (e.request !== s.request || s.base !== "searching") return [s, none];
      const next: State = {
        ...s,
        words: e.reply.words,
        meaning: e.reply.meaning,
      };
      if (e.reply.meaning) next.base = "results";
      // 残してある前の結果は、指すまで選ばない。打ってすぐの Enter で、前の言葉の絵文字をコピーしないように
      const hit = e.reply.meaning ? flat(next).length : e.reply.words.some((i) => !s.hidden.has(i));
      return [{ ...next, pointed: false, selected: hit ? 0 : -1 }, none];
    }
    case "debounced":
      if (e.request !== s.request || s.base !== "searching") return [s, none];
      return [s, [{ type: "searchMeaning", request: s.request, query: s.query.trim() }]];
    case "meaningFound": {
      if (e.request !== s.request || s.base !== "searching") return [s, none];
      const next: State = e.reply.ok
        ? { ...s, base: "results", meaning: e.reply.meaning, failure: e.reply.instead }
        : { ...s, base: "partial", failure: e.reply.reason };
      next.words ??= [];
      return [settle(s, next), none];
    }
    case "searchFailed":
      if (e.request !== s.request || s.base !== "searching") return [s, none];
      // 本体に頼めなかったとき。Gemini を使っていなければ、相手は PC 内のモデル
      return [settle(s, { ...s, base: "partial", words: s.words ?? [], failure: usesGemini(s) ? "server" : "model" }), none];

    case "columns":
      return [{ ...s, columns: Math.max(1, e.columns) }, none];
    case "move":
      return move(s, e.direction);
    case "hover":
      if (s.overlay) return [s, none];
      return [
        {
          ...s,
          pointed: true,
          selected: e.index,
          status: s.status?.kind === "info" ? null : s.status,
        },
        none,
      ];
    case "pick": {
      const item = flat(s)[e.index];
      if (!item || s.overlay) return [s, none];
      return copy({ ...s, selected: e.index }, item.char, e.close);
    }
    case "enter": {
      if (s.overlay === "history") return pickHistory(s, s.historyIndex);
      if (s.overlay === "variants") return pickVariant(s, s.variants?.index ?? -1, e.close);
      const item = s.base === "searching" && !s.words ? undefined : flat(s)[s.selected];
      return item && !s.overlay ? copy(s, item.char, e.close) : [s, none];
    }
    case "copied": {
      const done: State = {
        ...s,
        busy: { ...s.busy, copy: false },
        nextCopies: [],
      };
      if (!e.ok) {
        const text = `${e.char} をコピーできませんでした。もう一度押してください`;
        return [{ ...done, status: { kind: "error", text } }, none];
      }
      const missed = e.insert && !e.inserted;
      const status: Status = missed
        ? { kind: "error", text: `${e.char} を入れられませんでした。コピーはしたので、Ctrl+V で貼れます` }
        : { kind: "info", text: `${e.char} を${e.insert ? "入れました" : "コピーしました"}` };
      const next: State = { ...done, recent: e.recent, status };
      const [following, ...rest] = s.nextCopies;
      if (following) {
        const [after, effects] = copy(next, following.char, following.close);
        return [{ ...after, nextCopies: rest }, [...rememberQuery(s), ...effects]];
      }
      // 入れられなかったときは、隠すと理由が見えないので開いたままにする
      return e.close && !missed ? hide(next) : [next, rememberQuery(s)];
    }

    case "variants":
      return openVariants(s, e.index);
    case "variantsOfSelected":
      return openVariants(s, s.selected);
    case "pickVariant":
      return s.overlay === "variants" ? pickVariant(s, e.index, e.close) : [s, none];

    case "historyToggled":
      if (s.overlay === "history") return closeOverlay(s);
      if (s.overlay) return [s, none];
      return [
        {
          ...s,
          overlay: "history",
          historyIndex: shownHistory(s).length ? 0 : -1,
        },
        [{ type: "focusSearch", select: false }],
      ];
    case "historyPicked":
      return pickHistory(s, e.index);
    case "historyRemoved":
      return removeHistory(s, e.index);
    case "historyRemoveSelected":
      return removeHistory(s, s.historyIndex);
    case "historyChanged": {
      const status: Status | null = e.ok ? s.status : { kind: "error", text: "検索履歴を消せませんでした" };
      const next = { ...s, history: e.history, status };
      return [
        {
          ...next,
          historyIndex: Math.min(s.historyIndex, shownHistory(next).length - 1),
        },
        none,
      ];
    }

    case "dismiss":
      return s.overlay === "history" || s.overlay === "variants" ? closeOverlay(s) : [s, none];
    case "escape":
      if (s.capturing) return [{ ...s, capturing: false }, [{ type: "pauseShortcut", paused: false }]];
      return s.overlay ? closeOverlay(s) : hide(s);

    case "zoom": {
      const size = e.step === 0 ? DEFAULT_SIZE : s.settings.emojiSize + e.step * SIZE_STEP;
      const emojiSize = Math.min(MAX_SIZE, Math.max(MIN_SIZE, size));
      if (emojiSize === s.settings.emojiSize) return [s, none];
      return save(s, { emojiSize });
    }
    case "sectionPicked":
      return s.overlay || showsResults(s) || s.base === "hidden" ? [s, none] : [s, [{ type: "scrollTo", id: e.id }]];

    case "settingsToggled":
      if (s.overlay === "settings") return closeOverlay(s);
      return [
        { ...s, resting: false, overlay: "settings", variants: null, historyIndex: -1 },
        [...rememberQuery(s), ...(s.resting ? [show] : none)],
      ];
    case "settingChanged": {
      // 検索の相手を変えたら、キーの知らせ（「これからは Gemini で…」など）は古くなる
      const keyMessage = e.patch.useGemini === undefined ? s.keyMessage : null;
      const [next, effects] = save({ ...s, capturing: false, keyMessage }, e.patch);
      return [next, s.capturing && !effects.length ? [{ type: "pauseShortcut", paused: false }] : effects];
    }
    case "settingsSaved": {
      const next: State = {
        ...s,
        settings: e.settings,
        pending: null,
        busy: { ...s.busy, settings: false },
        settingsMessage: e.ok ? null : { kind: "error", text: e.message },
        status: e.ok || s.overlay ? s.status : { kind: "error", text: e.message },
      };
      return s.pending ? save(next, s.pending) : [next, none];
    }
    case "captureStarted":
      if (s.capturing || s.busy.settings) return [s, none];
      return [{ ...s, capturing: true, settingsMessage: null }, [{ type: "pauseShortcut", paused: true }]];
    case "captureStopped":
      return s.capturing ? [{ ...s, capturing: false }, [{ type: "pauseShortcut", paused: false }]] : [s, none];

    case "captureRejected": {
      if (!s.capturing) return [s, none];
      const text = "このキーは使えません。英字、数字、F1〜F24、矢印などと、Ctrl や Alt を組み合わせてください";
      return [{ ...s, settingsMessage: { kind: "error", text } }, none];
    }

    case "keySubmitted": {
      const key = e.key.trim();
      if (s.busy.key || !key) return [s, none];
      return [withKeyBusy(s, "キーを確かめています"), [{ type: "saveKey", key }]];
    }
    case "keyRemoved":
      return s.busy.key ? [s, none] : [withKeyBusy(s, "キーを消しています"), [{ type: "removeKey" }]];
    case "keyTested":
      return s.busy.key ? [s, none] : [withKeyBusy(s, "接続を確かめています"), [{ type: "testKey" }]];
    case "keyResult": {
      const keyMessage: Status = {
        kind: e.ok ? "info" : "error",
        text: e.message,
      };
      // 返事を待たずに設定を閉じたときは、下の欄に出す
      const status = s.overlay === null && s.base !== "hidden" ? keyMessage : s.status;
      return [
        {
          ...s,
          keySource: e.keySource,
          keyMessage,
          status,
          busy: { ...s.busy, key: false },
        },
        none,
      ];
    }

    case "recentCleared":
      return [s, [{ type: "clear", what: "recent" }]];
    case "historyCleared":
      return [{ ...s, forget: true }, [{ type: "clear", what: "history" }]];
    case "cleared": {
      const name = e.what === "recent" ? "最近使った絵文字" : "検索履歴";
      const recordMessage: Status = e.ok
        ? { kind: "info", text: `${name}を消しました` }
        : { kind: "error", text: `${name}を消せませんでした` };
      const shownRecent = e.what === "recent" ? e.recent : s.shownRecent;
      return [{ ...s, recent: e.recent, shownRecent, history: e.history, recordMessage }, none];
    }
    case "linkPressed":
      return [s, [{ type: "openLink", link: e.link }]];
    case "updateReady":
      return [{ ...s, update: e.version }, none];
    case "updatePressed":
      if (!s.update || s.busy.update) return [s, none];
      return [{ ...s, updateMessage: null, busy: { ...s.busy, update: true } }, [{ type: "applyUpdate" }]];
    case "updateFailed": {
      const text = "更新を始められませんでした。ことえもを終了して、もう一度起動してください";
      return [{ ...s, updateMessage: { kind: "error", text }, busy: { ...s.busy, update: false } }, none];
    }
    case "welcomeDone": {
      if (s.overlay !== "welcome" || s.busy.settings) return [s, none];
      const [next, effects] = save({ ...s, overlay: null }, { welcomed: true, autostart: e.autostart });
      return [next, [...effects, { type: "focusSearch", select: false }]];
    }
  }
}

const WELCOME_EVENTS = new Set<Event["type"]>([
  "summoned",
  "opened",
  "openSettings",
  "closeRequested",
  "columns",
  "linkPressed",
  "updateReady",
  "welcomeDone",
  "settingsSaved",
]);

/** 隠れている間に届いてよいもの。遅れて届いた検索の返事などは捨てる */
const HIDDEN_EVENTS = new Set<Event["type"]>([
  "summoned",
  "opened",
  "openSettings",
  "columns",
  "updateReady",
  "updateFailed",
  "copied",
  "historyChanged",
  "settingsSaved",
  "keyResult",
  "cleared",
]);

/** Gemini で探しているか。違えば PC 内のモデル */
export const usesGemini = (s: State) => s.keySource !== "none" && s.settings.useGemini;

const withKeyBusy = (s: State, text: string): State => ({
  ...s,
  busy: { ...s.busy, key: true },
  keyMessage: { kind: "info", text },
});

function move(s: State, direction: Direction): Step {
  if (s.overlay === "history") {
    const n = shownHistory(s).length;
    if (!n || direction === "left" || direction === "right") return [s, none];
    const to = s.historyIndex + (direction === "down" ? 1 : -1);
    return [{ ...s, historyIndex: Math.min(n - 1, Math.max(0, to)) }, none];
  }
  if (s.overlay === "variants" && s.variants) {
    const n = (s.emojis[s.variants.emoji]?.variants.length ?? 0) + 1;
    const index = moveSelection([n], VARIANT_COLUMNS, s.variants.index, direction);
    return [{ ...s, variants: { ...s.variants, index: Math.max(0, index) } }, none];
  }
  if (s.overlay) return [s, none];
  const lengths = sections(s).map((x) => x.items.length);
  const selected = moveSelection(lengths, s.columns, s.selected, direction);
  const status = s.status?.kind === "info" ? null : s.status;
  const index = showsResults(s) && lengths[0] ? Math.max(0, selected) : selected;
  return [{ ...s, pointed: true, status, selected: index }, index < 0 ? none : [{ type: "reveal", index }]];
}

function pickHistory(s: State, index: number): Step {
  const query = shownHistory(s)[index];
  return s.overlay === "history" && query !== undefined ? search(s, query) : [s, none];
}

function removeHistory(s: State, index: number): Step {
  const query = shownHistory(s)[index];
  if (s.overlay !== "history" || query === undefined) return [s, none];
  return [{ ...s, forget: s.forget || query === s.query.trim() }, [{ type: "removeHistory", query }]];
}

function pickVariant(s: State, index: number, close: boolean): Step {
  const emoji = s.variants && s.emojis[s.variants.emoji];
  const char = emoji && (index === 0 ? emoji.char : emoji.variants[index - 1]?.char);
  if (!char) return [s, none];
  const [next, effects] = copy({ ...s, overlay: null, variants: null }, char, close);
  return [next, [...effects, { type: "focusSearch", select: false }]];
}
