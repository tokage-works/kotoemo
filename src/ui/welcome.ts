import { button, el, setText } from "./dom";

export interface WelcomeProps {
  open: boolean;
  shortcut: string;
  hasKey: boolean;
  /** ショートカットを登録できなかったときの知らせ */
  problem: string;
}

export interface WelcomeEvents {
  onDone(autostart: boolean, key: string): void;
  onKeyLink(): void;
}

/** 初回だけ出す案内 */
export class Welcome {
  readonly el: HTMLElement;
  private readonly lead = el("p", {});
  private readonly problem = el("p", {
    class: "message",
    "data-kind": "error",
  });
  private readonly autostart = el("input", { type: "checkbox" });
  private readonly key = el("input", {
    type: "password",
    autocomplete: "off",
    "aria-label": "Gemini の API キー",
    placeholder: "キーを貼り付ける（後からでもよい）",
  });
  private readonly keyPart: HTMLElement;
  private readonly done = button("始める", {
    class: "primary",
    type: "submit",
  });
  private open = false;

  constructor(on: WelcomeEvents) {
    const link = button("キーを作るページを開く", { class: "link" });
    this.keyPart = el(
      "div",
      { class: "stack" },
      el("h2", {}, "意味検索に使う Gemini の API キー"),
      el(
        "p",
        { class: "note" },
        "無くても、名前やキーワードが一致する絵文字は探せます。入れると、検索した言葉が Google に送られます。",
      ),
      this.key,
      el("div", { class: "row" }, link),
    );
    const form = el(
      "form",
      { class: "panel-body" },
      el("h1", {}, "ことえもの準備"),
      this.lead,
      this.problem,
      el("label", { class: "check" }, this.autostart, "Windows の起動時に立ち上げる"),
      this.keyPart,
      el("div", { class: "row" }, this.done),
    );
    this.el = el("section", { class: "panel", "aria-label": "初めての設定", hidden: true }, form);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      on.onDone(this.autostart.checked, this.key.value);
      this.key.value = "";
    });
    link.addEventListener("click", () => on.onKeyLink());
  }

  render(p: WelcomeProps) {
    this.el.hidden = !p.open;
    if (!p.open) {
      this.open = false;
      return;
    }
    setText(this.lead, `どのアプリを使っていても、${p.shortcut} を押すとこの窓が開きます。もう一度押すと隠れます。`);
    setText(this.problem, p.problem);
    this.problem.hidden = !p.problem;
    this.keyPart.hidden = p.hasKey;
    if (!this.open) {
      this.open = true;
      this.done.focus();
    }
  }
}
