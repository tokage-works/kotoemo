// 画面と本体（Rust）でやり取りする形。Rust 側の serde の名前と合わせる。

export interface Variant {
  char: string;
  ja: string;
  version: number;
}

export interface Emoji {
  char: string;
  ja: string;
  group: string;
  version: number;
  variants: Variant[];
}

export const TONES = ["none", "light", "mediumLight", "medium", "mediumDark", "dark"] as const;
export type Tone = (typeof TONES)[number];

export interface Settings {
  shortcut: string;
  autostart: boolean;
  alwaysOnTop: boolean;
  /** 選んだら、コピーに加えて、直前に使っていたアプリのカーソルのある所にも入れる */
  insert: boolean;
  /** 新しい版があるか、GitHub に確かめに行く */
  checkUpdates: boolean;
  tone: Tone;
  emojiSize: number;
  width: number;
  height: number;
  /** 窓の左上。本体だけが使う */
  position: [number, number] | null;
  welcomed: boolean;
}

export type Failure = "noKey" | "badKey" | "quota" | "offline" | "server";

/** キーをどこから読んでいるか */
export type KeySource = "none" | "saved" | "env";

export interface BuildInfo {
  version: string;
  /** 1970 年からの秒。開発中の起動では 0 */
  builtAt: number;
  commit: string;
  dirty: boolean;
  dev: boolean;
}

export interface Init {
  emojis: Emoji[];
  settings: Settings;
  recent: string[];
  history: string[];
  keySource: KeySource;
  build: BuildInfo;
  /** 読めなかった保存ファイルがある */
  storeProblem: boolean;
  shortcutFailed: boolean;
  /** 自動起動のときは、窓を出さずに待つ */
  startHidden: boolean;
  /** ダウンロードまで済んだ新しい版 */
  update: string | null;
}

export interface SearchReply {
  words: number[];
  /** 調べたことのある言葉なら、通信せずに入ってくる */
  meaning: number[] | null;
}

export type MeaningReply = { ok: true; meaning: number[] } | { ok: false; reason: Failure };

export type Link = "apiKey" | "site" | "github" | "x" | "booth";
