import { el } from "./dom";
import type { EmojiImages } from "./emoji-images";

export interface Cell {
  char: string;
  name: string;
  /** 右クリックで選べる違いがある */
  more: boolean;
}

export interface GridSection {
  id: string;
  title: string | null;
  cells: Cell[];
}

export interface GridProps {
  visible: boolean;
  sections: GridSection[];
  /** 中身が同じなら同じ値。変わったときだけ作り直す */
  contentKey: string;
  /** 変わったら先頭に戻す。null なら動かさない */
  scrollKey: string | null;
  selected: number;
  size: number;
}

export interface GridEvents {
  onPick(index: number, ctrl: boolean): void;
  onHover(index: number): void;
  onMore(index: number): void;
  onWidth(width: number): void;
}

const BORDER = 4;
/** 絵文字の大きさに対する、枠を除いた 1 マスの大きさ */
export const innerSize = (size: number) => Math.round(size * 1.4);
export const cellSize = (size: number) => innerSize(size) + BORDER;
const HEADING = 32;

export class EmojiGrid {
  readonly el: HTMLElement;
  private cells: HTMLElement[] = [];
  private contentKey = "";
  private scrollKey: string | null = "";
  private selected = -1;
  private mouse = "";

  constructor(
    label: string,
    private readonly prefix: string,
    private readonly images: EmojiImages,
    on: GridEvents,
  ) {
    this.el = el("div", {
      class: "grid-scroll",
      role: "listbox",
      "aria-label": label,
      tabindex: "-1",
    });
    const indexOf = (e: Event) => {
      const cell = (e.target as Element).closest<HTMLElement>(".cell");
      return cell ? Number(cell.dataset.index) : null;
    };
    this.el.addEventListener("click", (e) => {
      const i = indexOf(e);
      if (i !== null) on.onPick(i, e.ctrlKey);
    });
    this.el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const i = indexOf(e);
      if (i !== null) on.onMore(i);
    });
    this.el.addEventListener("pointermove", (e) => {
      // 矢印キーで一覧が動いたときも届く。マウスが本当に動いたときだけ伝える
      const at = `${e.screenX},${e.screenY}`;
      if (at === this.mouse) return;
      this.mouse = at;
      const i = indexOf(e);
      if (i !== null && i !== this.selected) on.onHover(i);
    });
    new ResizeObserver(() => {
      if (this.el.clientWidth > 0) on.onWidth(this.el.clientWidth);
    }).observe(this.el);
  }

  render(p: GridProps, columns: number) {
    this.el.hidden = !p.visible;
    if (!p.visible) return;
    const cell = cellSize(p.size);
    this.el.style.setProperty("--cell", `${cell}px`);
    this.el.style.setProperty("--emoji", `${p.size}px`);
    this.el.style.setProperty("--columns", String(columns));
    if (p.contentKey !== this.contentKey) {
      this.contentKey = p.contentKey;
      this.build(p.sections);
    }
    for (const s of this.el.querySelectorAll<HTMLElement>(".section")) {
      const rows = Math.ceil(Number(s.dataset.count) / columns);
      s.style.containIntrinsicHeight = `${rows * cell + (s.dataset.title ? HEADING : 0)}px`;
    }
    if (p.scrollKey !== null && p.scrollKey !== this.scrollKey) {
      this.scrollKey = p.scrollKey;
      this.el.scrollTop = 0;
    }
    if (p.selected !== this.selected) {
      this.cells[this.selected]?.setAttribute("aria-selected", "false");
      this.selected = p.selected;
    }
    this.cells[p.selected]?.setAttribute("aria-selected", "true");
  }

  /** 前の要素を使い回し、変わった文字だけを書き換える。全部を作り直すと、同じ絵文字までちらつく */
  private build(sections: GridSection[]) {
    this.cells[this.selected]?.setAttribute("aria-selected", "false");
    this.selected = -1;
    this.cells = [];
    const old = new Map([...this.el.querySelectorAll<HTMLElement>(".section")].map((e) => [e.dataset.id, e]));
    const nodes = sections.map((s) => {
      const section = old.get(s.id) ?? newSection(s);
      const body = section.lastElementChild as HTMLElement;
      section.dataset.count = String(s.cells.length);
      while (body.childElementCount > s.cells.length) body.lastElementChild?.remove();
      const before = [...body.children] as HTMLElement[];
      const added = s.cells.map((c, i) => {
        const node = before[i] ?? el("div", { class: "cell", role: "option", "aria-selected": "false" }, el("i"), el("span"));
        const index = String(this.cells.length);
        if (node.dataset.index !== index) {
          node.dataset.index = index;
          node.id = `${this.prefix}-${index}`;
        }
        if (node.textContent !== c.char) {
          const [image, text] = node.children as unknown as [HTMLElement, HTMLElement];
          text.textContent = c.char;
          this.images.place(image, c.char);
          node.setAttribute("aria-label", c.name);
        }
        node.toggleAttribute("data-more", c.more);
        this.cells.push(node);
        return node;
      });
      body.append(...added.slice(before.length));
      return section;
    });
    if (nodes.length !== this.el.childElementCount || nodes.some((n, i) => n !== this.el.children[i]))
      this.el.replaceChildren(...nodes);
  }

  reveal(index: number) {
    this.cells[index]?.scrollIntoView({ block: "nearest" });
  }

  scrollTo(id: string) {
    const section = [...this.el.querySelectorAll<HTMLElement>(".section")].find((s) => s.dataset.id === id);
    section?.scrollIntoView({ block: "start" });
  }

  /** いま見えている辺りの絵文字 */
  middle(): string | null {
    const r = this.el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return at && this.el.contains(at) ? (at.closest(".cell")?.textContent ?? null) : null;
  }

  /** 違いの一覧を出す場所を決めるための、絵文字の位置 */
  rectOf(index: number): DOMRect | null {
    return this.cells[index]?.getBoundingClientRect() ?? null;
  }
}

function newSection(s: GridSection): HTMLElement {
  const section = el("section", { class: "section", "data-id": s.id });
  if (s.title) {
    section.dataset.title = "1";
    section.append(el("h2", {}, s.title));
  }
  section.append(el("div", { class: "cells" }));
  return section;
}
