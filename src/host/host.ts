// 本体（Rust）に頼む操作。実物は tauri.ts、画面だけを確かめるときは mock.ts。
import type { Init, KeySource, Link, MeaningReply, SearchReply, Settings } from "../app/types";

export interface KeyReply {
  ok: boolean;
  keySource: KeySource;
  message: string;
}

export type HostEvent =
  | { type: "summoned"; visible: boolean; focused: boolean }
  | { type: "opened" }
  | { type: "openSettings" }
  | { type: "closeRequested" }
  | { type: "deactivated" }
  /** フォーカスを取らずに出している間に、Esc が押された */
  | { type: "escape" }
  | { type: "updateReady"; version: string };

export interface Host {
  init(): Promise<Init>;
  listen(on: (e: HostEvent) => void): Promise<void>;
  /** focus が false なら、使っているアプリにフォーカスを残したまま出す */
  show(focus: boolean): Promise<void>;
  hide(): Promise<void>;
  search(query: string): Promise<SearchReply>;
  searchMeaning(query: string): Promise<MeaningReply>;
  copy(char: string, insert: boolean): Promise<{ ok: boolean; inserted: boolean; recent: string[] }>;
  saveSettings(settings: Settings): Promise<{ ok: boolean; settings: Settings; message: string }>;
  pauseShortcut(paused: boolean): Promise<void>;
  saveKey(key: string): Promise<KeyReply>;
  removeKey(): Promise<KeyReply>;
  testKey(): Promise<KeyReply>;
  addHistory(query: string): Promise<string[]>;
  removeHistory(query: string): Promise<{ history: string[]; ok: boolean }>;
  clear(what: "recent" | "history"): Promise<{ ok: boolean; recent: string[]; history: string[] }>;
  /** 始められたら true。アプリはこの後すぐに終わる */
  applyUpdate(): Promise<boolean>;
  openLink(link: Link): Promise<void>;
}
