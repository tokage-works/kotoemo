// 部品を 1 つの根の下に並べる。部品から届いた操作は、そのまま上（Presenter）へ渡す。
import { el, setText } from "./dom";
import { EmojiGrid, type GridProps, innerSize } from "./emoji-grid";
import { EmojiImages } from "./emoji-images";
import { HistoryMenu, type HistoryMenuProps } from "./history-menu";
import { SearchBar, type SearchBarProps } from "./search-bar";
import { SectionBar, type SectionBarProps } from "./section-bar";
import { SettingsPanel, type SettingsPanelEvents, type SettingsPanelProps } from "./settings-panel";
import { StatusBar, type StatusBarProps } from "./status-bar";
import { VariantsPopup, type VariantsProps } from "./variants-popup";
import { Welcome, type WelcomeEvents, type WelcomeProps } from "./welcome";

export interface RootProps {
  search: SearchBarProps;
  /** 設定などを重ねている間、下の画面を操作できなくする */
  blocked: boolean;
  sectionBar: SectionBarProps;
  columns: number;
  searching: boolean;
  grid: GridProps;
  empty: string;
  history: HistoryMenuProps;
  variants: Omit<VariantsProps, "anchor"> & { anchorIndex: number };
  status: StatusBarProps;
  settings: SettingsPanelProps;
  welcome: WelcomeProps;
}

export interface RootEvents {
  onInput(text: string): void;
  onSearchPress(): void;
  onHistory(): void;
  onSettings(): void;
  onHistoryPick(index: number): void;
  onHistoryRemove(index: number): void;
  onPick(index: number, ctrl: boolean): void;
  onHover(index: number): void;
  onMore(index: number): void;
  onVariantPick(index: number, ctrl: boolean): void;
  onSection(id: string): void;
  onWidth(width: number): void;
  onOutside(): void;
  onWheel(deltaY: number): void;
  onZoom(step: 1 | -1): void;
  /** true を返したら、入力欄やブラウザには渡さない */
  onKey(e: KeyboardEvent, onButton: boolean): boolean;
  settings: SettingsPanelEvents;
  welcome: WelcomeEvents;
}

export class RootView {
  readonly el: HTMLElement;
  private readonly main: HTMLElement;
  private readonly search: SearchBar;
  private readonly sectionBar: SectionBar;
  /** 一覧と検索結果を別に持つ。検索をやめたときに、約 1,700 個を作り直さずに戻せる */
  private readonly list: EmojiGrid;
  private readonly results: EmojiGrid;
  private readonly images = new EmojiImages(() => this.list.middle());
  private imagesKey = "";
  private readonly empty = el("p", { class: "empty" });
  private readonly history: HistoryMenu;
  private readonly variants: VariantsPopup;
  private readonly status: StatusBar;
  private readonly settings: SettingsPanel;
  private readonly welcome: Welcome;
  private searching = false;

  constructor(on: RootEvents) {
    this.search = new SearchBar(on);
    this.sectionBar = new SectionBar({ onPick: on.onSection });
    this.list = new EmojiGrid("絵文字の一覧", "emoji", this.images, on);
    this.results = new EmojiGrid("検索結果", "result", this.images, on);
    this.history = new HistoryMenu({
      onPick: on.onHistoryPick,
      onRemove: on.onHistoryRemove,
    });
    this.variants = new VariantsPopup({ onPick: on.onVariantPick });
    this.status = new StatusBar(on);
    this.settings = new SettingsPanel(on.settings);
    this.welcome = new Welcome(on.welcome);
    this.main = el(
      "div",
      { class: "main" },
      this.search.el,
      this.sectionBar.el,
      this.empty,
      this.list.el,
      this.results.el,
      this.status.el,
    );
    this.el = el("div", { class: "app" }, this.main, this.history.el, this.variants.el, this.settings.el, this.welcome.el);
    this.capture(on);
  }

  private capture(on: RootEvents) {
    window.addEventListener(
      "keydown",
      (e) => {
        // 変換を確定する Enter や、取り消す Esc に反応しない。確定の押下で isComposing が先に false になる版がある
        if (e.isComposing || e.keyCode === 229) return;
        if (on.onKey(e, e.target instanceof HTMLButtonElement) || isBrowserKey(e)) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true,
    );
    window.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        if (e.deltaY !== 0) on.onWheel(e.deltaY);
      },
      { passive: false },
    );
    // 左は、押した絵文字への click が先に届いてから閉じる。先に閉じると、閉じるつもりの 1 押しで下の絵文字がコピーされる
    const outside = (e: Event) => {
      if (!(e.target as Element).closest(".menu, .search-bar button")) on.onOutside();
    };
    window.addEventListener("click", outside);
    window.addEventListener("pointerdown", (e) => {
      if (e.button === 2) outside(e);
    });
    // 一覧やボタンを押しても、検索欄からカーソルを外さない。続けて打てるようにするため
    this.main.addEventListener("mousedown", (e) => {
      if (!(e.target as Element).closest("input")) e.preventDefault();
    });
    for (const menu of [this.history.el, this.variants.el]) menu.addEventListener("mousedown", (e) => e.preventDefault());
    window.addEventListener(
      "contextmenu",
      (e) => {
        const target = e.target as Element;
        // メニューキーは違いの一覧を開くのに使うので、検索欄の貼り付けなどのメニューは右クリックのときだけ出す
        const byKey = e.button !== 2 && target.matches(".search-input");
        if (!target.closest("input") || byKey) e.preventDefault();
      },
      true,
    );
    window.addEventListener("dragstart", (e) => e.preventDefault());
    for (const type of ["mousedown", "mouseup"] as const)
      window.addEventListener(
        type,
        (e) => (e.button === 3 || e.button === 4 || (e.button === 1 && type === "mousedown")) && e.preventDefault(),
        true,
      );
  }

  render(p: RootProps) {
    this.searching = p.searching;
    this.main.inert = p.blocked;
    this.search.render(p.search);
    this.sectionBar.render(p.sectionBar);
    setText(this.empty, p.empty);
    this.empty.hidden = !p.empty;
    this.prepareImages(p);
    this.list.render({ ...p.grid, visible: !p.searching }, p.columns);
    this.results.render({ ...p.grid, visible: p.searching }, p.columns);
    this.history.render(p.history);
    this.variants.render({
      ...p.variants,
      anchor: this.grid().rectOf(p.variants.anchorIndex),
    });
    this.status.render(p.status);
    this.settings.render(p.settings);
    this.welcome.render(p.welcome);
  }

  /** 画像にするのは、一覧の絵文字。最近使った絵文字は使うたびに変わるので、一覧にあるものだけを画像で出す */
  private prepareImages(p: RootProps) {
    this.images.resize(p.grid.size, innerSize(p.grid.size));
    if (p.searching || p.grid.contentKey === this.imagesKey) return;
    this.imagesKey = p.grid.contentKey;
    this.images.want(p.grid.sections.filter((s) => s.id !== "recent").flatMap((s) => s.cells.map((c) => c.char)));
  }

  private grid() {
    return this.searching ? this.results : this.list;
  }

  focusSearch(select: boolean) {
    this.search.focus(select);
  }

  reveal(index: number) {
    this.grid().reveal(index);
  }

  scrollTo(id: string) {
    this.list.scrollTo(id);
  }
}

/** ブラウザの動作になるキー（再読み込み・印刷・ページ内の検索など）。開発中は再読み込みと開発者ツールを残す */
function isBrowserKey(e: KeyboardEvent): boolean {
  const k = e.key.toLowerCase();
  if (import.meta.env.DEV && (k === "f5" || k === "f12" || (e.ctrlKey && (k === "r" || k === "i")))) return false;
  if (["f3", "f5", "f7", "f12", "browserback", "browserforward"].includes(k)) return true;
  if (e.altKey && !e.ctrlKey) return ["arrowleft", "arrowright", "home"].includes(k);
  return e.ctrlKey && !e.altKey && ["r", "p", "f", "g", "j", "u", "s", "o", "n", "i", "h", "d"].includes(k);
}
