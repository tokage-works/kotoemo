import { button, el, setText } from "./dom";

export interface WelcomeProps {
  open: boolean;
  shortcut: string;
  /** ショートカットを登録できなかったときの知らせ */
  problem: string;
}

export interface WelcomeEvents {
  onDone(autostart: boolean): void;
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
  private readonly done = button("始める", {
    class: "primary",
    type: "submit",
  });
  private open = false;

  constructor(on: WelcomeEvents) {
    const form = el(
      "form",
      { class: "panel-body" },
      el("h1", {}, "ことえもの準備"),
      this.lead,
      this.problem,
      el("label", { class: "check" }, this.autostart, "Windows の起動時に立ち上げる"),
      el("div", { class: "row" }, this.done),
    );
    this.el = el("section", { class: "panel", "aria-label": "初めての設定", hidden: true }, form);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      on.onDone(this.autostart.checked);
    });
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
    if (!this.open) {
      this.open = true;
      this.done.focus();
    }
  }
}
