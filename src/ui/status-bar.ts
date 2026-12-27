import { button, el, icon, setText } from "./dom";

export interface StatusBarProps {
  kind: "info" | "error";
  text: string;
  canShrink: boolean;
  canGrow: boolean;
}

export interface StatusBarEvents {
  onZoom(step: 1 | -1): void;
}

export class StatusBar {
  readonly el: HTMLElement;
  private readonly text = el("span", { class: "status-text", role: "status" });
  private readonly shrink = button("絵文字を小さくする（Ctrl+-）", { class: "icon-button" }, icon("minus"));
  private readonly grow = button("絵文字を大きくする（Ctrl++）", { class: "icon-button" }, icon("plus"));

  constructor(on: StatusBarEvents) {
    this.el = el("footer", { class: "status-bar" }, this.text, this.shrink, this.grow);
    this.shrink.addEventListener("click", () => on.onZoom(-1));
    this.grow.addEventListener("click", () => on.onZoom(1));
  }

  render(p: StatusBarProps) {
    this.el.dataset.kind = p.kind;
    setText(this.text, p.text);
    this.shrink.disabled = !p.canShrink;
    this.grow.disabled = !p.canGrow;
  }
}
