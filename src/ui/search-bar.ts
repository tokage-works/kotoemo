import { button, el, icon } from "./dom";

export interface SearchBarProps {
  query: string;
  /** キー入力が届かない間は、カーソルや枠を出さない */
  resting: boolean;
  historyOpen: boolean;
  settingsOpen: boolean;
  /** 選んでいるものの id */
  active: string | null;
}

export interface SearchBarEvents {
  onInput(text: string): void;
  onSearchPress(): void;
  onHistory(): void;
  onSettings(): void;
}

export class SearchBar {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly history: HTMLButtonElement;
  private readonly settings: HTMLButtonElement;

  constructor(on: SearchBarEvents) {
    this.input = el("input", {
      type: "text",
      class: "search-input",
      placeholder: "言葉やイメージで探す",
      "aria-label": "絵文字を探す",
      role: "combobox",
      "aria-expanded": "true",
      "aria-autocomplete": "list",
      spellcheck: "false",
      autocomplete: "off",
      maxlength: "200",
    });
    this.history = button("検索履歴（Alt+↓）", { class: "icon-button", "aria-haspopup": "listbox" }, icon("history"));
    this.settings = button("設定", { class: "icon-button" }, icon("settings"));
    this.el = el(
      "div",
      { class: "search-bar" },
      el("div", { class: "search-field" }, icon("search"), this.input, this.history),
      this.settings,
    );
    this.input.addEventListener("input", () => on.onInput(this.input.value));
    this.input.addEventListener("pointerdown", () => on.onSearchPress());
    this.history.addEventListener("click", () => on.onHistory());
    this.settings.addEventListener("click", () => on.onSettings());
  }

  render(p: SearchBarProps) {
    // 同じ値を書き直すと、変換中の文字が確定してしまう
    if (this.input.value !== p.query) this.input.value = p.query;
    if (p.resting) this.input.blur();
    if (p.active) this.input.setAttribute("aria-activedescendant", p.active);
    else this.input.removeAttribute("aria-activedescendant");
    this.history.setAttribute("aria-expanded", String(p.historyOpen));
    this.settings.setAttribute("aria-expanded", String(p.settingsOpen));
  }

  focus(select: boolean) {
    this.input.focus();
    if (select) this.input.select();
  }
}
