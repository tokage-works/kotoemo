// 本体なしで画面を確かめるための仮の本体。配布物には入らない（vite.config.ts の __MOCK__）。
// URL の ?demo= で状態を選ぶ: welcome（初回）、offline（意味検索に失敗）、taken（ショートカットを登録できない）、
// nowhere（入れる先のアプリが無い）、update（新しい版がある。更新は始められない）
import emojiFile from "../../data/emoji.json";
import type { Emoji, Settings } from "../app/types";
import type { Host, HostEvent } from "./host";

const demo = new URLSearchParams(location.search).get("demo") ?? "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emojis = emojiFile.emojis as (Emoji & { kwJa: string[] })[];
let settings: Settings = {
  shortcut: "Control+Alt+KeyE",
  autostart: false,
  alwaysOnTop: true,
  insert: false,
  checkUpdates: true,
  tone: "none",
  emojiSize: 40,
  width: 560,
  height: 620,
  position: null,
  welcomed: demo !== "welcome",
};
let recent = ["✨", "🙏", "👍🏻", "😂", "🎉", "🇯🇵", "❤️"];
let history = ["クリスマス", "キラキラ", "お疲れさま", "締め切り"];
const seen = new Set<string>();
const calls: string[] = [];
let emit: (e: HostEvent) => void = () => {};

export const mockHost: Host = {
  init: async () => ({
    emojis,
    settings,
    recent,
    history,
    keySource: "env",
    build: {
      version: "0.1.0",
      builtAt: 1_782_200_000,
      commit: "0000000",
      dirty: true,
      dev: false,
    },
    storeProblem: false,
    shortcutFailed: demo === "taken",
    startHidden: false,
    update: demo === "update" ? "9.9.9" : null,
  }),
  async listen(on) {
    emit = on;
  },
  async show(focus) {
    calls.push(focus ? "show" : "rest");
  },
  async hide() {
    calls.push("hide");
  },
  async search(query) {
    const words = emojis.flatMap((e, i) => (e.ja === query || e.kwJa.includes(query) ? [i] : []));
    return { words, meaning: seen.has(query) ? meaning(query) : null };
  },
  async searchMeaning(query) {
    await wait(120);
    if (demo === "offline") return { ok: false, reason: "offline" };
    seen.add(query);
    return { ok: true, meaning: meaning(query) };
  },
  async copy(char, insert) {
    calls.push(`${insert ? "insert" : "copy"} ${char}`);
    recent = [char, ...recent.filter((c) => c !== char)];
    return { ok: true, inserted: insert && demo !== "nowhere", recent };
  },
  async saveSettings(next) {
    await wait(20);
    settings = next;
    return { ok: true, settings, message: "" };
  },
  async pauseShortcut() {},
  async saveKey(key) {
    calls.push(`key ${key.length}`);
    await wait(100);
    return {
      ok: true,
      keySource: "saved",
      message: "キーを保存しました。意味検索が使えます",
    };
  },
  removeKey: async () => ({
    ok: true,
    keySource: "none",
    message: "保存したキーを消しました",
  }),
  testKey: async () => ({
    ok: true,
    keySource: "env",
    message: "接続できました。意味検索が使えます",
  }),
  async addHistory(query) {
    history = [query, ...history.filter((h) => h !== query)];
    return history;
  },
  async removeHistory(query) {
    history = history.filter((h) => h !== query);
    return { history, ok: true };
  },
  async clear(what) {
    if (what === "recent") recent = [];
    else history = [];
    return { ok: true, recent, history };
  },
  async applyUpdate() {
    calls.push("update");
    return false;
  },
  async openLink(link) {
    calls.push(`link ${link}`);
  },
};

function meaning(query: string): number[] {
  const start = [...query].reduce((n, c) => n + (c.codePointAt(0) ?? 0), 0) % 900;
  return Array.from({ length: 60 }, (_, i) => start + i * 7).filter((i) => i < emojis.length);
}

Object.assign(window, { mock: { calls, emit: (e: HostEvent) => emit(e) } });
