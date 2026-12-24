import { el } from "./dom";

export interface VariantsProps {
  open: boolean;
  title: string;
  items: { char: string; name: string }[];
  selected: number;
  columns: number;
  anchor: DOMRect | null;
}

export class VariantsPopup {
  readonly el = el("div", {
    class: "menu variants",
    role: "listbox",
    hidden: true,
  });
  private shown = "";

  constructor(on: { onPick(index: number, ctrl: boolean): void }) {
    this.el.addEventListener("click", (e) => {
      const cell = (e.target as Element).closest<HTMLElement>("[data-index]");
      if (cell) on.onPick(Number(cell.dataset.index), e.ctrlKey);
    });
  }

  render(p: VariantsProps) {
    this.el.hidden = !p.open;
    if (!p.open) {
      this.shown = "";
      return;
    }
    const key = p.items.map((i) => i.char).join();
    if (key !== this.shown) {
      this.shown = key;
      this.el.setAttribute("aria-label", p.title);
      this.el.style.setProperty("--columns", String(p.columns));
      const cells = p.items.map((v, i) =>
        el(
          "div",
          {
            class: "cell",
            role: "option",
            "aria-label": v.name,
            id: `variant-${i}`,
            "data-index": String(i),
          },
          v.char,
        ),
      );
      this.el.replaceChildren(el("p", { class: "menu-title" }, p.title), el("div", { class: "cells" }, ...cells));
      this.place(p.anchor);
    }
    for (const [i, c] of [...this.el.querySelectorAll(".cell")].entries()) {
      c.setAttribute("aria-selected", String(i === p.selected));
      if (i === p.selected) c.scrollIntoView({ block: "nearest" });
    }
  }

  /** 選んだ絵文字の下か上に、窓からはみ出さないように置く */
  private place(anchor: DOMRect | null) {
    const box = this.el.getBoundingClientRect();
    const a = anchor ?? new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0);
    const left = Math.max(8, Math.min(a.left, innerWidth - box.width - 8));
    const below = a.bottom + 4;
    const top = below + box.height <= innerHeight - 8 ? below : Math.max(8, a.top - box.height - 4);
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }
}
