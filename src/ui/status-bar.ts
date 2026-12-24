import { el, setText } from "./dom";

export interface StatusBarProps {
  kind: "info" | "error";
  text: string;
}

export class StatusBar {
  readonly el = el("footer", { class: "status-bar", role: "status" });

  render(p: StatusBarProps) {
    this.el.dataset.kind = p.kind;
    setText(this.el, p.text);
  }
}
