import { button, el } from "./dom";

export interface SectionBarProps {
  visible: boolean;
  sections: { id: string; name: string; icon: string }[];
}

/** カテゴリーの先頭へ動くためのボタン */
export class SectionBar {
  readonly el = el("nav", { class: "section-bar", "aria-label": "カテゴリー" });
  private shown = "";

  constructor(on: { onPick(id: string): void }) {
    this.el.addEventListener("click", (e) => {
      const b = (e.target as Element).closest<HTMLElement>("[data-id]");
      if (b?.dataset.id) on.onPick(b.dataset.id);
    });
  }

  render(p: SectionBarProps) {
    this.el.hidden = !p.visible;
    const key = p.sections.map((s) => s.id).join();
    if (key === this.shown) return;
    this.shown = key;
    this.el.replaceChildren(
      ...p.sections.map((s) => button(s.name, { "data-id": s.id, tabindex: "-1" }, el("span", { class: "emoji" }, s.icon))),
    );
  }
}
