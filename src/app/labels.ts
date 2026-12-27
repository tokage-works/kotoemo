// 画面に出す名前と文。
import type { Failure, Settings, Tone } from "./types";

export const GROUPS: Record<string, { name: string; icon: string }> = {
  recent: { name: "最近使った絵文字", icon: "🕘" },
  "Smileys & Emotion": { name: "顔と気持ち", icon: "😀" },
  "People & Body": { name: "人と体", icon: "👋" },
  "Animals & Nature": { name: "動物と自然", icon: "🐻" },
  "Food & Drink": { name: "食べ物と飲み物", icon: "🍎" },
  "Travel & Places": { name: "旅行と場所", icon: "🚗" },
  Activities: { name: "行事と遊び", icon: "⚽" },
  Objects: { name: "物", icon: "💡" },
  Symbols: { name: "記号", icon: "❤️" },
  Flags: { name: "旗", icon: "🏁" },
};

export const TONE_NAMES: Record<Tone, { name: string; sample: string }> = {
  none: { name: "指定なし", sample: "👋" },
  light: { name: "薄い", sample: "👋🏻" },
  mediumLight: { name: "やや薄い", sample: "👋🏼" },
  medium: { name: "中間", sample: "👋🏽" },
  mediumDark: { name: "やや濃い", sample: "👋🏾" },
  dark: { name: "濃い", sample: "👋🏿" },
};

/** 意味検索ができず、言葉の一致だけになったときの理由 */
export const FAILURES: Record<Failure, string> = {
  badKey: "Gemini の API キーが使えません。設定で確かめてください",
  quota: "Gemini の利用上限に達したので、言葉が一致したものだけを出しています",
  offline: "Gemini に接続できないので、言葉が一致したものだけを出しています",
  server: "Gemini から結果が返らないので、言葉が一致したものだけを出しています",
  model: "PC 内の検索が使えないので、言葉が一致したものだけを出しています",
};

/** Gemini に失敗して、PC 内の検索に切り替えたときの理由 */
export const SWITCHED: Record<Exclude<Failure, "model">, string> = {
  badKey: "API キーが使えないので、PC 内の検索に切り替えました。設定で確かめてください",
  quota: "Gemini の利用上限に達したので、PC 内の検索に切り替えました",
  offline: "Gemini に接続できないので、PC 内の検索に切り替えました",
  server: "Gemini から結果が返らないので、PC 内の検索に切り替えました",
};

/** `Control+Alt+KeyE` を `Ctrl+Alt+E` にする */
export function shortcutLabel(shortcut: Settings["shortcut"]): string {
  const names: Record<string, string> = {
    Control: "Ctrl",
    Super: "Win",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
  };
  return shortcut
    .split("+")
    .map((k) => names[k] ?? k.replace(/^(Key|Digit)(?=.$)/, ""))
    .join("+");
}

export interface KeyPress {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

/** 記号のキーは、キーボードの配列によって Windows での番号が変わり、別のキーが登録されてしまうので使わせない */
const USABLE =
  /^(Key[A-Z]|Digit\d|Numpad\d|F([1-9]|1\d|2[0-4])|Space|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|Delete)$/;

/** 押したキーを、ショートカットの書き方にする。修飾キーだけのうちは null、使えないキーなら空文字 */
export function shortcutFrom(k: KeyPress): string | null {
  if (!k.code || /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(k.code)) return null;
  if (!USABLE.test(k.code)) return "";
  const mods = [k.ctrl && "Control", k.alt && "Alt", k.shift && "Shift", k.meta && "Super"].filter(Boolean);
  return [...mods, k.code].join("+");
}
