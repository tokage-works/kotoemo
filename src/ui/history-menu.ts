import { button, el, icon } from "./dom";

export interface HistoryMenuProps {
  open: boolean;
  items: string[];
  selected: number;
  emptyText: string;
}

export interface HistoryMenuEvents {
  onPick(index: number): void;
  onRemove(index: number): void;
}

export class HistoryMenu {
  readonly el = el("div", {
    class: "menu history",
    role: "listbox",
    "aria-label": "検索履歴",
    hidden: true,
  });
  private shown = "";

  constructor(on: HistoryMenuEvents) {
    this.el.addEventListener("click", (e) => {
      const target = e.target as Element;
      const row = target.closest<HTMLElement>("[data-index]");
      if (!row) return;
      const index = Number(row.dataset.index);
      if (target.closest(".remove")) on.onRemove(index);
      else on.onPick(index);
    });
  }

  render(p: HistoryMenuProps) {
    this.el.hidden = !p.open;
    if (!p.open) return;
    const key = JSON.stringify([p.items, p.emptyText]);
    if (key !== this.shown) {
      this.shown = key;
      const rows = p.items.map((text, i) =>
        el(
          "div",
          { class: "history-row", role: "option", "data-index": String(i), id: `history-${i}` },
          el("span", { class: "history-text" }, text),
          button(`「${text}」を履歴から消す`, { class: "icon-button remove", tabindex: "-1" }, icon("close")),
        ),
      );
      this.el.replaceChildren(...(rows.length ? rows : [el("p", { class: "empty" }, p.emptyText)]));
    }
    for (const [i, row] of [...this.el.querySelectorAll(".history-row")].entries()) {
      const on = i === p.selected;
      if (row.getAttribute("aria-selected") !== String(on)) row.setAttribute("aria-selected", String(on));
      if (on) row.scrollIntoView({ block: "nearest" });
    }
  }
}
