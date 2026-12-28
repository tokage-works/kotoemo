import type { Link } from "../app/types";
import { button, el, icon, setText } from "./dom";

export interface Message {
  kind: "info" | "error";
  text: string;
}

export interface SettingsPanelProps {
  open: boolean;
  disabled: boolean;
  shortcut: string;
  capturing: boolean;
  autostart: boolean;
  alwaysOnTop: boolean;
  insert: boolean;
  checkUpdates: boolean;
  /** ダウンロードまで済んだ新しい版 */
  update: string | null;
  updating: boolean;
  updateMessage: Message | null;
  tones: { id: string; name: string; sample: string; checked: boolean }[];
  /** 意味検索の欄の先頭に書くこと。選ぶ所を見れば分かるときは null */
  keyText: string | null;
  /** キーがあり、付属のモデルと Gemini のどちらで探すかを選べるか */
  canChooseEngine: boolean;
  useGemini: boolean;
  keyBusy: boolean;
  canRemoveKey: boolean;
  canTestKey: boolean;
  keyMessage: Message | null;
  message: Message | null;
  recordMessage: Message | null;
  version: string;
  /** ビルドの日時とコミット。開発中は空 */
  built: string;
}

export interface SettingsPanelEvents {
  onClose(): void;
  onCapture(): void;
  onCaptureEnd(): void;
  onAutostart(on: boolean): void;
  onAlwaysOnTop(on: boolean): void;
  onInsert(on: boolean): void;
  onCheckUpdates(on: boolean): void;
  onUseGemini(on: boolean): void;
  onUpdate(): void;
  onLink(link: Link): void;
  onTone(id: string): void;
  onKeySubmit(key: string): void;
  onKeyRemove(): void;
  onKeyTest(): void;
  onKeyLink(): void;
  onClearRecent(): void;
  onClearHistory(): void;
}

const LINKS: [Link, string][] = [
  ["github", "GitHub"],
  ["x", "X"],
  ["booth", "BOOTH"],
];

function linkButton(text: string, onClick: () => void): HTMLButtonElement {
  const node = button(text, { class: "link" });
  node.addEventListener("click", onClick);
  return node;
}

export class SettingsPanel {
  readonly el: HTMLElement;
  private readonly close = button("設定を閉じる", { class: "icon-button" }, icon("back"));
  private readonly shortcut = button("", { class: "shortcut" });
  private readonly autostart = el("input", { type: "checkbox" });
  private readonly onTop = el("input", { type: "checkbox" });
  private readonly insert = el("input", { type: "checkbox" });
  private readonly tones = el("div", {
    class: "tones",
    role: "radiogroup",
    "aria-label": "いつもの肌の色",
  });
  private readonly keyState = el("p", { class: "note" });
  private readonly bundled = el("input", { type: "radio", name: "engine" });
  private readonly gemini = el("input", { type: "radio", name: "engine" });
  private readonly engines = el(
    "div",
    { class: "choices", role: "radiogroup", "aria-label": "意味検索に使うもの", hidden: true },
    el("label", {}, this.bundled, "付属のモデル（ruri）"),
    el("label", {}, this.gemini, "Gemini"),
  );
  private readonly keyInput = el("input", {
    type: "password",
    autocomplete: "off",
    "aria-label": "Gemini の API キー",
    placeholder: "キーを貼り付ける",
  });
  private readonly keySave = button("保存", { type: "submit" });
  private readonly keyTest = button("接続を確かめる");
  private readonly keyRemove = button("保存したキーを消す");
  private readonly keyMessage = el("p", { class: "message", role: "status" });
  private readonly message = el("p", { class: "message", role: "status" });
  private readonly recordMessage = el("p", { class: "message", role: "status" });
  private readonly checkUpdates = el("input", { type: "checkbox" });
  private readonly updateText = el("span", {});
  private readonly updateNow = button("再起動して更新する");
  private readonly updateRow = el("div", { class: "row", hidden: true }, this.updateText, this.updateNow);
  private readonly updateMessage = el("p", { class: "message", role: "status" });
  private readonly version = el("p", { class: "version" });
  private readonly built = el("p", { class: "note version" });
  private open = false;

  constructor(on: SettingsPanelEvents) {
    const link = button("キーを作るページを開く", { class: "link" });
    const clearRecent = button("最近使った絵文字を消す");
    const clearHistory = button("検索履歴を消す");
    const form = el("form", { class: "row" }, this.keyInput, this.keySave);
    this.el = el(
      "section",
      { class: "panel", "aria-label": "設定", hidden: true },
      el("header", { class: "panel-head" }, this.close, el("h1", {}, "設定")),
      el(
        "div",
        { class: "panel-body" },
        this.message,
        el("h2", {}, "開き方"),
        el("div", { class: "row" }, el("span", { class: "label" }, "ショートカット"), this.shortcut),
        el("label", { class: "check" }, this.autostart, "Windows の起動時に立ち上げる"),
        el("label", { class: "check" }, this.onTop, "常に手前に表示する"),
        el("h2", {}, "選んだとき"),
        el("label", { class: "check" }, this.insert, "カーソルのある所に入れる"),
        el(
          "p",
          { class: "note" },
          "使っているアプリに Ctrl+V を送ります。入れた後は、カーソルがそのアプリに戻ります。続けて検索するときは、ショートカットを押してから打ちます。",
        ),
        el("h2", {}, "いつもの肌の色"),
        this.tones,
        el("h2", {}, "意味検索"),
        this.keyState,
        this.engines,
        el("p", { class: "note" }, "Gemini は、API キーを入れると使えます。付属のモデルより、関連の強いものが上に並びます。"),
        form,
        el("div", { class: "row" }, this.keyTest, this.keyRemove, link),
        this.keyMessage,
        el("p", { class: "note" }, "キーは Windows の資格情報マネージャーに保存します。"),
        el("h2", {}, "記録"),
        el("div", { class: "row" }, clearRecent, clearHistory),
        this.recordMessage,
        el("h2", {}, "このアプリについて"),
        el("div", {}, this.version, this.built),
        this.updateRow,
        this.updateMessage,
        el("label", { class: "check" }, this.checkUpdates, "新しい版を自動で確かめる"),
        el("p", { class: "note" }, "起動した後と 6 時間ごとに、GitHub へ確かめに行きます。検索した言葉は送りません。"),
        el(
          "div",
          { class: "credits" },
          el(
            "span",
            {},
            "制作 ",
            linkButton("tokage works", () => on.onLink("site")),
          ),
          ...LINKS.map(([id, text]) => linkButton(text, () => on.onLink(id))),
        ),
      ),
    );
    this.close.addEventListener("click", () => on.onClose());
    this.shortcut.addEventListener("click", () => on.onCapture());
    this.shortcut.addEventListener("blur", () => on.onCaptureEnd());
    this.autostart.addEventListener("change", () => on.onAutostart(this.autostart.checked));
    this.onTop.addEventListener("change", () => on.onAlwaysOnTop(this.onTop.checked));
    this.insert.addEventListener("change", () => on.onInsert(this.insert.checked));
    this.checkUpdates.addEventListener("change", () => on.onCheckUpdates(this.checkUpdates.checked));
    this.gemini.addEventListener("change", () => on.onUseGemini(true));
    this.bundled.addEventListener("change", () => on.onUseGemini(false));
    this.updateNow.addEventListener("click", () => on.onUpdate());
    this.tones.addEventListener("change", (e) => on.onTone((e.target as HTMLInputElement).value));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      on.onKeySubmit(this.keyInput.value);
      this.keyInput.value = "";
    });
    this.keyTest.addEventListener("click", () => on.onKeyTest());
    this.keyRemove.addEventListener("click", () => on.onKeyRemove());
    link.addEventListener("click", () => on.onKeyLink());
    clearRecent.addEventListener("click", () => on.onClearRecent());
    clearHistory.addEventListener("click", () => on.onClearHistory());
  }

  render(p: SettingsPanelProps) {
    this.el.hidden = !p.open;
    if (!p.open) {
      this.keyInput.value = "";
      this.open = false;
      return;
    }
    setText(this.shortcut, p.capturing ? "使うキーを押す（Esc でやめる）" : p.shortcut);
    this.shortcut.dataset.capturing = String(p.capturing);
    this.autostart.checked = p.autostart;
    this.onTop.checked = p.alwaysOnTop;
    this.insert.checked = p.insert;
    this.checkUpdates.checked = p.checkUpdates;
    this.updateRow.hidden = !p.update;
    setText(this.updateText, `新しい版 ${p.update ?? ""} があります。`);
    this.updateNow.disabled = p.updating;
    showMessage(this.updateMessage, p.updateMessage);
    if (!this.tones.childElementCount)
      this.tones.append(
        ...p.tones.map((t) =>
          el(
            "label",
            { title: t.name },
            el("input", { type: "radio", name: "tone", value: t.id }),
            el("span", { class: "emoji" }, t.sample),
            t.name,
          ),
        ),
      );
    for (const [i, input] of [...this.tones.querySelectorAll("input")].entries()) input.checked = p.tones[i]?.checked ?? false;
    this.keyState.hidden = p.keyText === null;
    setText(this.keyState, p.keyText ?? "");
    this.engines.hidden = !p.canChooseEngine;
    this.gemini.checked = p.useGemini;
    this.bundled.checked = !p.useGemini;
    // キーを確かめた後の知らせは、選んでいる方で変わる
    this.gemini.disabled = p.keyBusy;
    this.bundled.disabled = p.keyBusy;
    this.keySave.disabled = p.keyBusy;
    this.keyTest.disabled = p.keyBusy || !p.canTestKey;
    this.keyRemove.hidden = !p.canRemoveKey;
    this.keyRemove.disabled = p.keyBusy;
    showMessage(this.keyMessage, p.keyMessage);
    showMessage(this.message, p.message);
    showMessage(this.recordMessage, p.recordMessage);
    setText(this.version, p.version);
    setText(this.built, p.built);
    if (!this.open) {
      this.open = true;
      this.el.querySelector(".panel-body")?.scrollTo(0, 0);
      this.close.focus();
    }
  }
}

function showMessage(node: HTMLElement, m: Message | null) {
  node.hidden = !m;
  node.dataset.kind = m?.kind ?? "info";
  setText(node, m?.text ?? "");
}
