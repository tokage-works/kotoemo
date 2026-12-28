// 絵文字を一度だけ画像に描いて、使い回す。
// Windows 11 の絵文字はグラデーション付きの図形で、文字のままだと、スクロールのたびに描き直されてカクつく。
// 画像ができるまでと、大きい絵文字は、文字のまま表示する。

/** 1 枚の画像に、縦横この数ずつ並べる。1 枚が大きいと、ブラウザが後から読み込んで、一瞬何も出ないことがある */
const COLUMNS = 4;
const PER_SHEET = COLUMNS * COLUMNS;
/** これより大きいと、一度に見える数が少なくて文字でも間に合い、画像はメモリーを多く使う（画面の画素の数） */
const MAX_PIXELS = 64;
/** 大きさを続けて変えている間は、描き直さない */
const WAIT_MS = 300;
/** style.css の @font-face と同じ */
const FLAG_RANGE = "U+1F1E6-1F1FF, U+1F3F4, U+E0062-E0063, U+E0065, U+E0067, U+E006C, U+E006E, U+E0073-E0074, U+E0077, U+E007F";

export interface DrawJob {
  font: number;
  box: number;
  columns: number;
  flagRange: string;
  sheets: { index: number; chars: string[] }[];
}

export interface Drawn {
  index: number;
  blob: Blob;
}

interface Sheet {
  chars: string[];
  /** 画像を出す要素と、その隣の文字への指定。画像ができるまでは空 */
  image: CSSStyleDeclaration;
  text: CSSStyleDeclaration;
  /** 描いたときの大きさ。まだなら空 */
  drawn: string;
  /** 参照を持っておくと、見える所に来たときに待たずに出る */
  source: HTMLImageElement | null;
}

export class EmojiImages {
  private readonly css = new CSSStyleSheet();
  private readonly sheets: Sheet[] = [];
  private readonly slots = new Map<string, number>();
  private wanted = new Set<string>();
  private size = 0;
  private cell = 0;
  private timer = 0;
  private worker: Worker | null = null;

  /** near は、先に描いてほしい絵文字（いま見えている辺り） */
  constructor(private readonly near: () => string | null) {
    document.adoptedStyleSheets.push(this.css);
    this.watchScale();
  }

  /** 画面の拡大率が変わったら、描き直す */
  private watchScale() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        this.watchScale();
        this.schedule();
      },
      { once: true },
    );
  }

  want(chars: Iterable<string>) {
    this.wanted = new Set(chars);
    const added = [...this.wanted].filter((c) => !this.slots.has(c));
    for (let i = 0; i < added.length; i += PER_SHEET) {
      const index = this.sheets.length;
      const part = added.slice(i, i + PER_SHEET);
      const [image, text] = [`.cell .image-${index}`, `.cell .image-${index} + span`].map((selector) => {
        const at = this.css.insertRule(`${selector} {}`, this.css.cssRules.length);
        return (this.css.cssRules[at] as CSSStyleRule).style;
      }) as [CSSStyleDeclaration, CSSStyleDeclaration];
      this.sheets.push({ chars: part, image, text, drawn: "", source: null });
      for (const [k, c] of part.entries()) this.slots.set(c, index * PER_SHEET + k);
    }
    this.schedule();
  }

  /** cell は、枠を除いた 1 マスの高さ */
  resize(size: number, cell: number) {
    if (size === this.size) return;
    this.size = size;
    this.cell = cell;
    this.schedule();
  }

  /** 文字の隣の要素に、どの画像のどこを使うかを付ける。画像ができたときに、文字と入れ替わる */
  place(node: HTMLElement, char: string) {
    const slot = this.slots.get(char);
    node.className = slot === undefined ? "" : `image-${Math.floor(slot / PER_SHEET)}`;
    if (slot === undefined) return;
    const at = (n: number) => `${(n / (COLUMNS - 1)) * 100}%`;
    const k = slot % PER_SHEET;
    node.style.backgroundPosition = `${at(k % COLUMNS)} ${at(Math.floor(k / COLUMNS))}`;
  }

  private target() {
    const scale = devicePixelRatio;
    const font = this.size * scale;
    const box = Math.floor(this.cell * scale);
    // ブラウザは長さを 1/64 画素に切り捨てる。割り切れないときに 1 画素縮んでぼけないよう、わずかに足す
    const width = `${(box + 0.02) / scale}px`;
    return { font, box, width, key: `${font}/${box}`, fits: font <= MAX_PIXELS };
  }

  private schedule() {
    this.stop();
    if (!this.size) return;
    const t = this.target();
    for (const s of this.sheets) {
      if (!t.fits) this.clear(s);
      // 描き直すまでは、前の画像を伸び縮みさせて出す
      else if (s.source) this.fit(s, t.width);
    }
    if (t.fits) this.timer = window.setTimeout(() => this.draw(), WAIT_MS);
  }

  private stop() {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
  }

  private draw() {
    const { font, box, width, key } = this.target();
    const near = Math.floor((this.slots.get(this.near() ?? "") ?? 0) / PER_SHEET);
    const sheets = this.sheets
      .map(({ chars, drawn }, index) => ({ index, chars, drawn }))
      .filter((s) => s.drawn !== key && s.chars.some((c) => this.wanted.has(c)))
      .sort((a, b) => Math.abs(a.index - near) - Math.abs(b.index - near))
      .map(({ index, chars }) => ({ index, chars }));
    if (!sheets.length) return;
    const worker = new Worker(new URL("./emoji-images.worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    worker.onmessage = async ({ data }: MessageEvent<Drawn | null>) => {
      if (!data) return worker === this.worker ? this.stop() : undefined;
      const sheet = this.sheets[data.index];
      if (!sheet) return;
      const source = new Image();
      source.src = URL.createObjectURL(data.blob);
      const loaded = await new Promise((done) => {
        source.onload = () => done(true);
        source.onerror = () => done(false);
      });
      // 読み込む間に、大きさが変わっていることがある
      if (!loaded || this.target().key !== key) return URL.revokeObjectURL(source.src);
      this.release(sheet);
      sheet.source = source;
      sheet.drawn = key;
      sheet.image.backgroundImage = `url("${source.src}")`;
      sheet.image.backgroundSize = `${COLUMNS * 100}%`;
      sheet.image.display = "block";
      this.fit(sheet, width);
      // content-visibility: hidden で隠すと、画面の拡大率が 125% などのときに、絵文字の一部が欠けたまま残る
      sheet.text.display = "none";
    };
    // 描けなければ、文字のまま使える
    worker.onerror = () => worker === this.worker && this.stop();
    const job: DrawJob = { font, box, columns: COLUMNS, flagRange: FLAG_RANGE, sheets };
    worker.postMessage(job);
  }

  private fit(s: Sheet, width: string) {
    s.image.width = width;
    s.image.height = width;
  }

  private clear(s: Sheet) {
    if (!s.source) return;
    s.image.cssText = "";
    s.text.cssText = "";
    this.release(s);
  }

  private release(s: Sheet) {
    if (s.source) URL.revokeObjectURL(s.source.src);
    s.source = null;
    s.drawn = "";
  }
}
