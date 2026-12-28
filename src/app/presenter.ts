// 画面全体のまとめ役。部品と本体から届く出来事を状態機械に渡し、決まった状態を部品に表示させ、「やること」を本体に頼む。
import type { Host } from "../host/host";
import { cellSize, type GridSection } from "../ui/emoji-grid";
import { RootView } from "../ui/root-view";
import { FAILURES, GROUPS, SWITCHED, shortcutFrom, shortcutLabel, TONE_NAMES } from "./labels";
import {
  DEBOUNCE_MS,
  type Effect,
  type Event,
  initialState,
  MAX_SIZE,
  MIN_SIZE,
  type Section,
  type State,
  sections,
  shownHistory,
  showsResults,
  step,
  usesGemini,
  VARIANT_COLUMNS,
} from "./machine";
import { findUnsupported, type Probes } from "./support";
import { type BuildInfo, type Init, TONES, type Tone } from "./types";

const GRID_PADDING = 24;

export class Presenter {
  private state: State;
  private readonly view: RootView;
  private readonly queue: Event[] = [];
  private running = false;
  private width = 0;
  private readonly wheel = { sum: 0, at: 0 };

  constructor(
    private readonly host: Host,
    init: Init,
    probes: Probes,
  ) {
    const { hidden, emojis } = findUnsupported(init.emojis, probes);
    this.state = { ...initialState({ ...init, emojis }), hidden };
    this.view = new RootView({
      onInput: (text) => this.send({ type: "input", text }),
      onSearchPress: () => this.send({ type: "searchPressed" }),
      onHistory: () => this.send({ type: "historyToggled" }),
      onSettings: () => this.send({ type: "settingsToggled" }),
      onHistoryPick: (index) => this.send({ type: "historyPicked", index }),
      onHistoryRemove: (index) => this.send({ type: "historyRemoved", index }),
      onPick: (index, ctrl) => this.send({ type: "pick", index, close: ctrl }),
      onHover: (index) => this.send({ type: "hover", index }),
      onMore: (index) => this.send({ type: "variants", index }),
      onVariantPick: (index, ctrl) => this.send({ type: "pickVariant", index, close: ctrl }),
      onSection: (id) => this.send({ type: "sectionPicked", id }),
      onWidth: (width) => {
        this.width = width;
        this.updateColumns();
      },
      onOutside: () => this.send({ type: "dismiss" }),
      onWheel: (deltaY) => this.zoomByWheel(deltaY),
      onZoom: (step) => this.send({ type: "zoom", step }),
      onKey: (k, onButton) => this.key(k, onButton),
      settings: {
        onClose: () => this.send({ type: "settingsToggled" }),
        onCapture: () => this.send({ type: "captureStarted" }),
        onCaptureEnd: () => this.send({ type: "captureStopped" }),
        onAutostart: (autostart) => this.send({ type: "settingChanged", patch: { autostart } }),
        onAlwaysOnTop: (alwaysOnTop) => this.send({ type: "settingChanged", patch: { alwaysOnTop } }),
        onInsert: (insert) => this.send({ type: "settingChanged", patch: { insert } }),
        onCheckUpdates: (checkUpdates) => this.send({ type: "settingChanged", patch: { checkUpdates } }),
        onUseGemini: (useGemini) => this.send({ type: "settingChanged", patch: { useGemini } }),
        onUpdate: () => this.send({ type: "updatePressed" }),
        onLink: (link) => this.send({ type: "linkPressed", link }),
        onTone: (id) => this.send({ type: "settingChanged", patch: { tone: id as Tone } }),
        onKeySubmit: (key) => this.send({ type: "keySubmitted", key }),
        onKeyRemove: () => this.send({ type: "keyRemoved" }),
        onKeyTest: () => this.send({ type: "keyTested" }),
        onKeyLink: () => this.send({ type: "linkPressed", link: "apiKey" }),
        onClearRecent: () => this.send({ type: "recentCleared" }),
        onClearHistory: () => this.send({ type: "historyCleared" }),
      },
      welcome: {
        onDone: (autostart) => this.send({ type: "welcomeDone", autostart }),
      },
    });
  }

  mount(parent: HTMLElement) {
    parent.append(this.view.el);
    this.render();
  }

  /** ショートカットを登録できていないと開きようが無いので、隠れて起動するときも設定を出して知らせる */
  start(init: Init) {
    if (init.shortcutFailed) this.send({ type: "openSettings" });
    else if (!init.startHidden) this.send({ type: "opened" });
  }

  /** 出来事は 1 つずつ処理する。処理の途中で届いたものは、終わってから続ける */
  send(e: Event) {
    this.queue.push(e);
    if (this.running) return;
    this.running = true;
    try {
      for (let next = this.queue.shift(); next; next = this.queue.shift()) {
        const before = this.state;
        const [after, effects] = step(this.state, next);
        this.state = after;
        if (before.settings.emojiSize !== after.settings.emojiSize) this.updateColumns();
        if (after !== before) this.render();
        for (const effect of effects) this.perform(effect);
      }
    } finally {
      this.running = false;
    }
  }

  private updateColumns() {
    if (!this.width) return;
    const columns = Math.max(1, Math.floor((this.width - GRID_PADDING) / cellSize(this.state.settings.emojiSize)));
    if (columns !== this.state.columns) this.send({ type: "columns", columns });
  }

  /** タッチパッドは小さな動きを何十回も送ってくるので、マウスのホイールの半目盛り分くらいたまるごとに 1 段変える */
  private zoomByWheel(deltaY: number) {
    const now = performance.now();
    const w = this.wheel;
    if (now - w.at > 400 || Math.sign(deltaY) !== Math.sign(w.sum)) w.sum = 0;
    w.at = now;
    w.sum += deltaY;
    if (Math.abs(w.sum) < 40) return;
    w.sum = 0;
    this.send({ type: "zoom", step: deltaY < 0 ? 1 : -1 });
  }

  /** 押したキーの意味を決める。true なら、入力欄やブラウザには渡さない */
  private key(k: KeyboardEvent, onButton: boolean): boolean {
    const s = this.state;
    if (s.capturing) {
      if (k.code === "Escape") this.send({ type: "escape" });
      else {
        const shortcut = shortcutFrom({
          code: k.code,
          ctrl: k.ctrlKey,
          alt: k.altKey,
          shift: k.shiftKey,
          meta: k.metaKey,
        });
        if (shortcut === "") this.send({ type: "captureRejected" });
        else if (shortcut) this.send({ type: "settingChanged", patch: { shortcut } });
      }
      return true;
    }
    const to = (e: Event) => {
      this.send(e);
      return true;
    };
    if (k.key === "Escape") return k.repeat || to({ type: "escape" });
    if (k.ctrlKey && !k.altKey) {
      if (["+", "=", ";"].includes(k.key)) return to({ type: "zoom", step: 1 });
      if (k.key === "-") return to({ type: "zoom", step: -1 });
      if (k.key === "0") return to({ type: "zoom", step: 0 });
    }
    if (s.overlay === "settings" || s.overlay === "welcome") return false;
    if (k.altKey && !k.ctrlKey && k.key === "ArrowDown") return to({ type: "historyToggled" });
    // Tab でボタンに移っているときの Enter は、ボタンを押す
    if (k.key === "Enter" && onButton && !s.overlay) return false;
    if (k.key === "Enter") return k.repeat || to({ type: "enter", close: k.ctrlKey });
    if (k.key === "ContextMenu" || (k.shiftKey && k.key === "F10")) return to({ type: "variantsOfSelected" });
    if (k.key === "Delete" && s.overlay === "history") return to({ type: "historyRemoveSelected" });
    if (k.ctrlKey || k.altKey || k.shiftKey) return false;
    const arrows = {
      ArrowLeft: "left",
      ArrowRight: "right",
      ArrowUp: "up",
      ArrowDown: "down",
    } as const;
    const direction = arrows[k.key as keyof typeof arrows];
    return direction ? to({ type: "move", direction }) : false;
  }

  private perform(e: Effect) {
    const h = this.host;
    // 本体の呼び出しが想定外に失敗しても、待ったままにしない
    const ask = <T>(p: Promise<T>, ok: (r: T) => Event | null, failed: () => Event | null) =>
      void p.then(ok, failed).then((event) => event && this.send(event));
    switch (e.type) {
      case "show":
        return ask(
          h.show(e.focus),
          () => null,
          () => null,
        );
      case "hide":
        return ask(
          h.hide(),
          () => null,
          () => null,
        );
      case "focusSearch":
        return this.view.focusSearch(e.select);
      case "reveal":
        return this.view.reveal(e.index);
      case "scrollTo":
        return this.view.scrollTo(e.id);
      case "search":
        return ask(
          h.search(e.query),
          (reply) => ({ type: "found", request: e.request, reply }),
          () => ({ type: "searchFailed", request: e.request }),
        );
      case "debounce":
        setTimeout(() => this.send({ type: "debounced", request: e.request }), DEBOUNCE_MS);
        return;
      case "searchMeaning":
        return ask(
          h.searchMeaning(e.query),
          (reply) => ({ type: "meaningFound", request: e.request, reply }),
          () => ({ type: "searchFailed", request: e.request }),
        );
      case "copy":
        return ask(
          h.copy(e.char, e.insert),
          (r) => ({ type: "copied", char: e.char, close: e.close, insert: e.insert, ...r }),
          () => ({
            type: "copied",
            char: e.char,
            close: e.close,
            insert: e.insert,
            ok: false,
            inserted: false,
            recent: this.state.recent,
          }),
        );
      case "addHistory":
        return ask(
          h.addHistory(e.query),
          (history) => ({ type: "historyChanged", history, ok: true }),
          () => null,
        );
      case "removeHistory":
        return ask(
          h.removeHistory(e.query),
          (r) => ({ type: "historyChanged", ...r }),
          () => ({ type: "historyChanged", history: this.state.history, ok: false }),
        );
      case "saveSettings":
        return ask(
          h.saveSettings(e.settings),
          (r) => ({ type: "settingsSaved", ...r }),
          () => ({
            type: "settingsSaved",
            ok: false,
            settings: e.previous,
            message: "設定を変えられませんでした",
          }),
        );
      case "pauseShortcut":
        return ask(
          h.pauseShortcut(e.paused),
          () => null,
          () => null,
        );
      case "saveKey":
        return this.askKey(h.saveKey(e.key));
      case "removeKey":
        return this.askKey(h.removeKey());
      case "testKey":
        return this.askKey(h.testKey());
      case "clear":
        return ask(
          h.clear(e.what),
          (r) => ({ type: "cleared", what: e.what, ...r }),
          () => ({ type: "cleared", what: e.what, ok: false, recent: this.state.recent, history: this.state.history }),
        );
      case "applyUpdate":
        return ask(
          h.applyUpdate(),
          (started) => (started ? null : { type: "updateFailed" }),
          () => ({ type: "updateFailed" }),
        );
      case "openLink":
        return ask(
          h.openLink(e.link),
          () => null,
          () => null,
        );
    }
  }

  private askKey(p: ReturnType<Host["saveKey"]>) {
    void p.then(
      (r) => this.send({ type: "keyResult", ...r }),
      () =>
        this.send({
          type: "keyResult",
          ok: false,
          keySource: this.state.keySource,
          message: "キーの操作に失敗しました",
        }),
    );
  }

  // ---- 状態から、部品に渡す値を作る ----

  private render() {
    const s = this.state;
    const list = sections(s);
    const searching = showsResults(s);
    const waiting = s.base === "searching" && !s.words?.length;
    const count = list[0]?.items.length ?? 0;
    const variants = s.variants && s.emojis[s.variants.emoji];
    this.view.render({
      search: {
        query: s.query,
        resting: s.resting,
        historyOpen: s.overlay === "history",
        settingsOpen: s.overlay === "settings",
        active: activeId(s, searching),
      },
      blocked: s.overlay === "settings" || s.overlay === "welcome",
      sectionBar: {
        visible: !searching,
        sections: searching
          ? []
          : list.map((x) => ({
              id: x.id,
              name: GROUPS[x.id]?.name ?? x.id,
              icon: GROUPS[x.id]?.icon ?? "",
            })),
      },
      columns: s.columns,
      searching,
      grid: {
        visible: true,
        sections: list.map((x) => this.gridSection(x)),
        contentKey: searching
          ? (list[0]?.items.map((i) => i.char).join(" ") ?? "")
          : JSON.stringify([s.shownRecent, s.settings.tone]),
        // 前の結果を残している間は動かさず、新しい結果が出たときに先頭へ戻す
        scrollKey: !searching ? String(s.visit) : waiting ? null : String(s.request),
        selected: s.overlay === "variants" ? (s.variants?.anchor ?? -1) : s.selected,
        size: s.settings.emojiSize,
      },
      empty: searching && count === 0 ? "見つかりませんでした。別の言葉で試してください" : "",
      history: {
        open: s.overlay === "history",
        items: s.overlay === "history" ? shownHistory(s) : [],
        selected: s.historyIndex,
        emptyText: "検索履歴はまだありません",
      },
      variants: {
        open: s.overlay === "variants",
        title: variants ? `${variants.ja}の違い` : "",
        items: variants
          ? [{ char: variants.char, name: variants.ja }, ...variants.variants.map((v) => ({ char: v.char, name: v.ja }))]
          : [],
        selected: s.variants?.index ?? -1,
        columns: VARIANT_COLUMNS,
        anchorIndex: s.variants?.anchor ?? -1,
      },
      status: {
        ...this.status(list),
        canShrink: s.settings.emojiSize > MIN_SIZE,
        canGrow: s.settings.emojiSize < MAX_SIZE,
      },
      settings: {
        open: s.overlay === "settings",
        disabled: s.busy.settings,
        shortcut: shortcutLabel(s.settings.shortcut),
        capturing: s.capturing,
        autostart: s.settings.autostart,
        alwaysOnTop: s.settings.alwaysOnTop,
        insert: s.settings.insert,
        checkUpdates: s.settings.checkUpdates,
        update: s.update,
        updating: s.busy.update,
        updateMessage: s.updateMessage,
        tones: TONES.map((id) => ({
          id,
          ...TONE_NAMES[id],
          checked: s.settings.tone === id,
        })),
        keyText: !usesGemini(s)
          ? "PC の中で検索しています。検索した言葉は外に送りません"
          : s.keySource === "env"
            ? "環境変数 GEMINI_API_KEY のキーを使い、Gemini で検索しています（開発版だけ）"
            : "Gemini で検索しています。検索した言葉は Google に送られます",
        canChooseEngine: s.keySource !== "none",
        useGemini: s.settings.useGemini,
        keyBusy: s.busy.key,
        canRemoveKey: s.keySource === "saved",
        canTestKey: s.keySource !== "none",
        keyMessage: s.keyMessage,
        message: s.settingsMessage,
        recordMessage: s.recordMessage,
        version: `ことえも ${s.build.version}${s.build.dev ? "（開発中）" : ""}`,
        built: builtText(s.build),
      },
      welcome: {
        open: s.overlay === "welcome",
        shortcut: shortcutLabel(s.settings.shortcut),
        problem: s.settingsMessage?.kind === "error" ? `${s.settingsMessage.text}（始めた後に、設定で変えられます）` : "",
      },
    });
  }

  private gridSection(x: Section): GridSection {
    return {
      id: x.id,
      title: x.id === "results" ? null : (GROUPS[x.id]?.name ?? x.id),
      cells: x.items.map((i) => {
        const e = this.state.emojis[i.emoji];
        return {
          char: i.char,
          name: e?.ja ?? "",
          more: (e?.variants.length ?? 0) > 0,
        };
      }),
    };
  }

  private status(list: Section[]): { kind: "info" | "error"; text: string } {
    const s = this.state;
    if (s.status && !s.overlay) return s.status;
    const item = list.flatMap((x) => x.items)[s.selected];
    const name = item ? (s.emojis[item.emoji]?.ja ?? "") : "";
    if (s.overlay === "variants" && s.variants) {
      const e = s.emojis[s.variants.emoji];
      return { kind: "info", text: (s.variants.index === 0 ? e?.ja : e?.variants[s.variants.index - 1]?.ja) ?? "" };
    }
    if (s.overlay === "history") return { kind: "info", text: shownHistory(s)[s.historyIndex] ?? "" };
    // 先頭の結果は自動で選ばれるので、自分で指すまでは理由の方を見せる
    if (s.failure && !(s.pointed && name)) {
      if (s.base === "partial") return { kind: "error", text: FAILURES[s.failure] };
      if (s.base === "results" && s.failure !== "model") return { kind: "info", text: SWITCHED[s.failure] };
    }
    if (name) return { kind: "info", text: name };
    if (s.update && s.base === "list") return { kind: "info", text: `新しい版 ${s.update} があります。設定から更新できます` };
    return {
      kind: "info",
      text:
        s.base === "searching"
          ? "意味の近い絵文字を探しています"
          : s.resting
            ? `クリックで入力、${shortcutLabel(s.settings.shortcut)} で検索`
            : `クリックで${s.settings.insert ? "入力" : "コピー"}、右クリックで肌の色`,
    };
  }
}

/** カーソルは検索欄に置いたままなので、選んでいるものの id を渡して、読み上げソフトに伝える */
function activeId(s: State, searching: boolean): string | null {
  if (s.overlay === "history") return s.historyIndex < 0 ? null : `history-${s.historyIndex}`;
  if (s.overlay === "variants") return `variant-${s.variants?.index ?? 0}`;
  return s.selected < 0 ? null : `${searching ? "result" : "emoji"}-${s.selected}`;
}

function builtText(b: BuildInfo): string {
  if (b.dev) return "";
  const at = new Date(b.builtAt * 1000).toLocaleString("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `ビルド ${at}（${b.commit}${b.dirty ? "、未コミットの変更あり" : ""}）`;
}
