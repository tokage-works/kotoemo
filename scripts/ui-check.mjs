// 画面だけを、仮の本体と窓なしのブラウザで確かめる。画像は out/ui/ に残す。
//   npm run check:ui
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveFolder, startHeadless } from "./cdp.mjs";
import { actions } from "./page-actions.mjs";

const OUT = "out/ui";
mkdirSync(OUT, { recursive: true });
const built = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--mode", "mock", "--logLevel", "error"], {
  stdio: "inherit",
});
if (built.status !== 0) process.exit(1);

const server = await serveFolder(join(tmpdir(), "kotoemo-ui-mock"));
const ready = "document.querySelector('.app')";
const page = await startHeadless({ width: 560, height: 620, ready });
const a = actions(page);
const { check, until, key, click, type } = a;
const run = page.run;

const GRID = ".grid-scroll:not([hidden])";
const RESULTS = ".grid-scroll[aria-label=検索結果]:not([hidden])";
const status = () => run("document.querySelector('.status-bar').textContent");
const chars = (n = 5) => run(`[...document.querySelectorAll('${GRID} .cell')].slice(0, ${n}).map((e) => e.textContent)`);
const value = () => run("document.querySelector('.search-input').value");
const selectedCell = () => run(`document.querySelector('${GRID} .cell[aria-selected=true]')?.dataset.index ?? null`);
const calls = () => run("window.mock.calls");
const open = async (query = "") => {
  await page.open(`${server.url}${query}`, ready);
  await until(`document.querySelector('${GRID} .cell') && !document.fonts.loading`);
};
/** 隠してから開き直す */
const reopen = async () => {
  await run("window.mock.emit({ type: 'closeRequested' })");
  await run("window.mock.emit({ type: 'summoned', visible: false, focused: false })");
};
/** 横にはみ出した部品と、文字が切れたボタンを探す */
const overflow = () =>
  run(`[...document.querySelectorAll('.app *')].filter((e) => {
    if (!e.checkVisibility() || e.closest('.cell, svg, .history-text, .status-bar')) return false;
    const r = e.getBoundingClientRect();
    return r.left < -1 || r.right > innerWidth + 1 || (e.matches('button, .panel-body, .grid-scroll') && e.scrollWidth > e.clientWidth + 1);
  }).map((e) => e.tagName + '.' + e.className)`);

try {
  // ---- 一覧 ----
  await open();
  check("一覧：検索欄にカーソルがある", await run("document.activeElement.matches('.search-input')"));
  check("一覧：最近使った絵文字が先頭にある", (await chars(1))[0] === "✨", await chars());
  const sections = await run(`[...document.querySelectorAll('${GRID} h2')].map((e) => e.textContent)`);
  check("一覧：カテゴリーの見出しが 10 個ある", sections.length === 10, sections);
  const cells = await run(`document.querySelectorAll('${GRID} .cell').length`);
  check("一覧：1,500 個より多く並ぶ", cells > 1500, cells);
  console.log(`    並んだ数 ${cells}`);
  check("一覧：はみ出しが無い", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/list.png`);
  await a.hover(`${GRID} .cell[data-index="1"]`);
  check(
    "一覧：重ねた絵文字の名前が下に出る",
    await until("document.querySelector('.status-bar').textContent.includes('祈り')"),
    await status(),
  );
  await click(`${GRID} .cell[data-index="1"]`);
  check(
    "一覧：押すとコピーし、開いたまま",
    (await until("window.mock.calls.includes('copy 🙏')")) && !(await calls()).includes("hide"),
    await calls(),
  );
  check("一覧：コピーしたことを知らせる", (await status()).includes("🙏 をコピーしました"), await status());
  check("一覧：押しても検索欄からカーソルが外れない", await run("document.activeElement.matches('.search-input')"));
  check("一覧：使った直後は並びを動かさない", (await chars(1))[0] === "✨", await chars());
  await click(".section-bar button:last-child");
  check("一覧：カテゴリーのボタンで移る", await until(`document.querySelector('${GRID}').scrollTop > 1000`));
  await page.shot(`${OUT}/list-flags.png`);
  const flags = await run(`document.fonts.check('32px "Twemoji Country Flags"', '🇯🇵')`);
  check("一覧：国旗のフォントを読めている", flags);
  const hidden =
    await run(`(async () => { const all = new Set([...document.querySelectorAll('${GRID} .section:not([data-id=recent]) .cell')].map((e) => e.textContent));
    return ["🇨🇶", "🇯🇵", "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"].map((c) => all.has(c)); })()`);
  check("一覧：フォントに無い旗だけを外す", JSON.stringify(hidden) === "[false,true,true]", hidden);

  // ---- キーと検索（キー無し。PC 内の検索） ----
  await open();
  await key("ArrowDown");
  check("キー：↓ で最初の絵文字を選ぶ", (await selectedCell()) === "0", await selectedCell());
  await key("ArrowRight");
  await key("Enter");
  check("キー：Enter で選んだものをコピー", await until("window.mock.calls.includes('copy 🙏')"), await calls());
  await type("キラキラ");
  check(
    "検索：言葉の一致がすぐ出る",
    await until(`document.querySelector('${RESULTS} .cell')?.textContent === '💖'`, 250),
    await chars(),
  );
  check("検索：意味の近いものが続く", await until(`document.querySelectorAll('${RESULTS} .cell').length > 40`, 250));
  // 入力が止まってから送るまでの 0.3 秒より長く待つ
  await new Promise((r) => setTimeout(r, 500));
  check("キー無し：searchMeaning を呼ばずに結果が出る", !(await calls()).some((c) => c.startsWith("meaning ")), await calls());
  check("検索：最初の結果を選んでいる", (await selectedCell()) === "0", await selectedCell());
  check("検索：カテゴリーのボタンは隠れる", await run("document.querySelector('.section-bar').hidden"));
  await page.shot(`${OUT}/search.png`);
  await key("Enter", { ctrl: true });
  check("検索：Ctrl+Enter でコピーして隠す", await until("window.mock.calls.includes('hide')"), await calls());
  await run("window.mock.emit({ type: 'summoned', visible: false, focused: false })");
  check(
    "開き直すと、検索語が空で一覧に戻る",
    (await until(`document.querySelector('${GRID} h2')`)) && (await value()) === "",
    await value(),
  );
  check("開き直すと、使ったものが先頭に来る", (await chars(1))[0] === "💖", await chars());

  // ---- 履歴 ----
  await key("ArrowDown", { alt: true });
  check(
    "履歴：Alt+↓ で開き、直前の検索が先頭",
    await until("document.querySelector('.history-text')?.textContent === 'キラキラ'"),
  );
  await page.shot(`${OUT}/history.png`);
  const before = await run("document.querySelectorAll('.history-row').length");
  await key("Delete");
  check("履歴：Delete で 1 件消える", await until(`document.querySelectorAll('.history-row').length === ${before - 1}`));
  check(
    "履歴：マウスを乗せずに × が見える",
    await run("getComputedStyle(document.querySelector('.history-row .remove')).visibility === 'visible'"),
  );
  await key("Enter");
  check(
    "履歴：Enter で同じ検索をやり直す",
    (await until(`document.querySelectorAll('${RESULTS} .cell').length > 10`)) && (await value()) === "クリスマス",
    await value(),
  );
  await run("document.querySelector('.search-field button').click()");
  check(
    "履歴：検索欄に文字があっても、ボタンで全部出る",
    await until(`document.querySelectorAll('.history-row').length === ${before - 1}`),
  );
  await key("Escape");
  check("履歴：Esc で閉じ、検索は残る", (await value()) === "クリスマス" && !(await calls()).slice(-1).includes("hide"));
  await key("Escape");
  check("検索中：Esc 1 回で隠す", await until("window.mock.calls.includes('hide')"), await calls());

  // ---- Gemini の返事を待つ ----
  await open("?demo=gemini");
  await type("クリスマス");
  check(
    "Gemini：返事を待って意味の近いものが続く",
    (await until(`document.querySelectorAll('${RESULTS} .cell').length > 40`)) && (await calls()).includes("meaning クリスマス"),
    await calls(),
  );
  await reopen();

  // ---- 打っている間のちらつき ----
  // 描くたびに、見えている絵文字の数と、作り直した要素の数を記録する
  await run(`(() => {
    const w = (window.__frames = { counts: [], swaps: 0, on: true });
    let last = "";
    const tick = () => {
      const grid = document.querySelector('.grid-scroll:not([hidden])');
      const cells = grid ? [...grid.querySelectorAll('.cell')] : [];
      w.counts.push(cells.length);
      const now = (grid?.ariaLabel ?? '') + cells.slice(0, 60).map((e) => e.textContent).join('');
      if (now !== last) w.swaps++;
      last = now;
      if (w.on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
  for (const c of ["キ", "ラ", "キ", "ラ"]) {
    await type(c);
    await new Promise((r) => setTimeout(r, 90));
  }
  await until(`document.querySelectorAll('${RESULTS} .cell').length > 40`);
  const first = await run(`(window.__cell = document.querySelector('${RESULTS} .cell:nth-child(5)')).textContent`);
  for (const c of ["光", "る"]) {
    await type(c);
    await new Promise((r) => setTimeout(r, 90));
  }
  await until(`document.querySelector('${RESULTS} .cell:nth-child(5)').textContent !== '${first}'`);
  const frames = await run("(window.__frames.on = false, window.__frames)");
  check("打っている間：絵文字が消える瞬間が無い", Math.min(...frames.counts.slice(1)) > 0, frames);
  // 最初の表示、言葉の一致、意味の近いもの、次の言葉の意味の近いもの
  check("打っている間：並びが変わるのは、新しい結果が出たときだけ", frames.swaps <= 4, frames.swaps);
  check("打っている間：絵文字の要素を作り直さない", await run("window.__cell.isConnected"));
  await key("Escape");

  // ---- 違い ----
  await open();
  await click(".section-bar button:nth-child(3)");
  const person = await run(`document.querySelector('${GRID} .section[data-id="People & Body"] .cell[data-more]').dataset.index`);
  await click(`${GRID} .cell[data-index="${person}"]`, { button: "right" });
  check("違い：右クリックで開く", await until("!document.querySelector('.variants').hidden"));
  check("違い：窓の中に収まる", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/variants.png`);
  await key("ArrowRight");
  await key("Enter");
  check(
    "違い：肌の色つきをコピーして閉じる",
    (await until("/copy .*[\\u{1F3FB}-\\u{1F3FF}]/u.test(window.mock.calls.at(-1))")) &&
      (await run("document.querySelector('.variants').hidden")),
    await calls(),
  );

  await click(`${GRID} .cell[data-index="${person}"]`, { button: "right" });
  await until("!document.querySelector('.variants').hidden");
  const copies = async () => (await calls()).filter((c) => c.startsWith("copy")).length;
  const copied = await copies();
  await click(`${GRID} .cell[data-index="${Number(person) + 23}"]`);
  check(
    "違い：外を押すと閉じるだけで、下の絵文字はコピーしない",
    (await until("document.querySelector('.variants').hidden")) && (await copies()) === copied,
    await calls(),
  );
  await a.hover(`${GRID} .cell[data-index="${person}"]`);
  await key("F10", { shift: true });
  check("違い：Shift+F10 で開き、選んでいる違いの名前を出す", await until("!document.querySelector('.variants').hidden"));
  await key("ArrowRight");
  check(
    "違い：動かすと名前と読み上げの対象が変わる",
    (await until("document.querySelector('.status-bar').textContent.includes('肌色')")) &&
      (await run("document.querySelector('.search-input').getAttribute('aria-activedescendant')")) === "variant-1",
    await status(),
  );
  await type("ハート");
  check(
    "違い：打ち始めると閉じて検索する",
    (await until("document.querySelector('.variants').hidden")) && (await value()) === "ハート",
    await value(),
  );
  await reopen();

  // ---- Tab で移ったボタン ----
  await key("Tab");
  await key("Tab");
  await key("Enter");
  check(
    "キー：Tab で移った設定ボタンを Enter で押せる",
    await until("!document.querySelector('.panel[aria-label=設定]').hidden"),
  );
  await key("Escape");

  // ---- 絵文字の画像 ----
  /** 見えているマスのうち、画像で出している数と、文字で出している数 */
  const glyphs = () =>
    run(`(() => {
      const g = document.querySelector('${GRID}').getBoundingClientRect();
      const seen = [...document.querySelectorAll('${GRID} .section:not([data-id=recent]) .cell')].filter((c) => {
        const r = c.getBoundingClientRect();
        return r.top >= g.top && r.bottom <= g.bottom;
      });
      const drawn = seen.filter((c) => c.querySelector('i').checkVisibility() && !c.querySelector('span').checkVisibility());
      const text = seen.filter((c) => !c.querySelector('i').checkVisibility() && c.querySelector('span').checkVisibility());
      return { seen: seen.length, drawn: drawn.length, text: text.length };
    })()`);
  const allDrawn = async (limit = 15_000) => {
    const end = Date.now() + limit;
    for (;;) {
      const g = await glyphs();
      if ((g.seen > 0 && g.drawn === g.seen) || Date.now() > end) return g;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  /** 画像と文字の見た目を比べる。色の差の平均（0〜255）。1 画素に満たない位置の違いで、1 くらいになる */
  const difference = async () => {
    const shot = async () => (await page.send("Page.captureScreenshot", { format: "png" })).data;
    const image = await shot();
    await run("document.adoptedStyleSheets[0].disabled = true");
    const text = await shot();
    await run("document.adoptedStyleSheets[0].disabled = false");
    return run(`(async () => {
      const pixels = async (b) => {
        const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]));
        const g = new OffscreenCanvas(i.width, i.height).getContext('2d');
        g.drawImage(i, 0, 0);
        return g.getImageData(0, 0, i.width, i.height).data;
      };
      const [a, b] = [await pixels('${image}'), await pixels('${text}')];
      return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
    })()`);
  };
  await run(`document.querySelector('${GRID}').scrollTop = 0`);
  const drawn = await allDrawn();
  check("画像：見えている絵文字が画像に替わる", drawn.seen > 0 && drawn.drawn === drawn.seen, drawn);
  const changed = await difference();
  check("画像：文字のときと見た目が変わらない", changed < 2, changed);
  check(
    "画像：文字も残っている",
    (await chars(3)).every((c) => c.length > 0),
    await chars(3),
  );

  // ---- 大きさ ----
  const size = () => run(`document.querySelector('${GRID}').style.getPropertyValue('--emoji')`);
  await key("=", { ctrl: true });
  check(
    "大きさ：Ctrl+= で大きくなる",
    await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '32px'`),
    await size(),
  );
  await a.wheel(GRID, 120, { ctrl: true });
  await a.wheel(GRID, 120, { ctrl: true });
  check(
    "大きさ：Ctrl+ホイールで小さくなる",
    await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '16px'`),
    await size(),
  );
  for (let i = 0; i < 12; i++) await key("=", { ctrl: true });
  check(
    "大きさ：96px で止まる",
    await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '96px'`),
    await size(),
  );
  check("大きさ：最大でもはみ出さない", (await overflow()).length === 0, await overflow());
  await run(`document.querySelector('${GRID} .section[data-id=Flags]').scrollIntoView()`);
  const large = await glyphs();
  check("画像：大きい絵文字は文字のまま出す", large.seen > 0 && large.text === large.seen, large);
  await page.shot(`${OUT}/zoom-max.png`);
  await key("0", { ctrl: true });
  check(
    "大きさ：Ctrl+0 で戻る",
    await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '24px'`),
    await size(),
  );

  const redrawn = await allDrawn();
  check("画像：大きさを戻すと、画像に戻る", redrawn.seen > 0 && redrawn.drawn === redrawn.seen, redrawn);

  const zoomButton = (n) => `.status-bar button:nth-of-type(${n})`;
  await click(zoomButton(2));
  check(
    "大きさ：＋を押すと大きくなり、検索欄からカーソルが外れない",
    (await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '32px'`)) &&
      (await run("document.activeElement.matches('.search-input')")),
    await size(),
  );
  await click(zoomButton(1));
  await click(zoomButton(1));
  check(
    "大きさ：−で小さくなり、いちばん小さいと押せない",
    (await until(`document.querySelector('${GRID}').style.getPropertyValue('--emoji') === '16px'`)) &&
      (await run(`document.querySelector('${zoomButton(1)}').disabled`)),
    await size(),
  );
  await key("0", { ctrl: true });

  // ---- 設定 ----
  let hides = (await calls()).filter((c) => c === "hide").length;
  await click(".search-bar > .icon-button");
  check("設定：開く", await until("!document.querySelector('.panel[aria-label=設定]').hidden"));
  check("設定：下の画面は触れない", await run("document.querySelector('.main').inert"));
  check("設定：版とビルドを出す", await run("document.querySelector('.version').textContent.includes('0.1.0')"));
  check("設定：はみ出しが無い", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/settings.png`);
  await click(".panel label:has(+ .note) input");
  await key("Escape");
  // ここまでの確認で下に動いているので、先頭に戻す
  await click(".section-bar button:first-child");
  await until(`document.querySelector('${GRID}').scrollTop === 0`);
  await click(`${GRID} .cell[data-index="1"]`);
  check(
    "カーソルのある所に入れる：押すと入れて、開いたまま知らせる",
    (await until("window.mock.calls.some((c) => c.startsWith('insert '))")) &&
      (await until("document.querySelector('.status-bar').textContent.includes('入れました')")) &&
      (await calls()).filter((c) => c === "hide").length === hides,
    [await calls(), await status()],
  );
  await run("window.mock.emit({ type: 'deactivated' })");
  // 前に押した絵文字の知らせを消し、何も選んでいない状態で操作の案内を見る
  await run("window.mock.emit({ type: 'closeRequested' })");
  await run("window.mock.emit({ type: 'summoned', visible: false, focused: false })");
  check(
    "カーソルのある所に入れる：ショートカットで開くと、すぐ検索欄に打てる",
    (await until("document.activeElement.matches('.search-input')")) && (await calls()).at(-1) === "show",
    await calls(),
  );
  await run("window.mock.emit({ type: 'deactivated' })");
  check(
    "フォーカスを返したとき：カーソルを出さず、検索のしかたを知らせる",
    (await until("document.querySelector('.status-bar').textContent.includes('Ctrl+Alt+E で検索')")) &&
      !(await run("document.activeElement.matches('.search-input')")) &&
      (await calls()).at(-1) === "rest",
    [await status(), await calls()],
  );
  await page.shot(`${OUT}/resting.png`);
  await run("window.mock.emit({ type: 'escape' })");
  check("フォーカスを返したとき：Esc で隠す", (await calls()).at(-1) === "hide", await calls());
  await run("window.mock.emit({ type: 'summoned', visible: false, focused: false })");
  await run("window.mock.emit({ type: 'deactivated' })");
  hides += 2;
  await click(".search-input");
  check(
    "フォーカスを返したとき：検索欄を押すと打てる",
    (await until("document.activeElement.matches('.search-input')")) && (await calls()).at(-1) === "show",
    await calls(),
  );
  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel[aria-label=設定]').hidden");
  await click(".panel label:has(+ .note) input");
  // 前の保存の返事を待つ
  await new Promise((r) => setTimeout(r, 100));
  await click(".shortcut");
  await until("document.querySelector('.shortcut').dataset.capturing === 'true'");
  await key("j", { ctrl: true, shift: true });
  check(
    "設定：押したキーがショートカットになる",
    await until("document.querySelector('.shortcut').textContent === 'Ctrl+Shift+J'"),
    await run("document.querySelector('.shortcut').textContent"),
  );
  // 前の保存の返事を待つ
  await new Promise((r) => setTimeout(r, 100));
  await click(".shortcut");
  await until("document.querySelector('.shortcut').dataset.capturing === 'true'");
  await key("BracketLeft", { ctrl: true });
  check(
    "設定：記号のキーは使えないことを知らせる",
    await until("document.querySelector('.panel .message[data-kind=error]')?.textContent.includes('使えません')"),
  );
  await key("Escape");
  const keyState = () => run("document.querySelector('.panel[aria-label=設定]').textContent");
  check("設定：キーが無ければ、PC の中で検索していると書く", (await keyState()).includes("PC の中で検索しています"));
  check("設定：キーが無ければ、検索の相手は選べない", !(await run("document.querySelector('.choices').checkVisibility()")));
  // キーの欄は、開いた直後は窓の下に隠れている
  await run("document.querySelector('.panel form').scrollIntoView({ block: 'center' })");
  await click(".panel input[type=password]");
  await type("test-key");
  await click(".panel form button");
  check(
    "設定：保存ボタンで API キーを保存する",
    await until(
      "window.mock.calls.includes('key 8') && document.querySelector('.panel').textContent.includes('キーを保存しました')",
    ),
    await calls(),
  );
  check(
    "設定：キーを保存すると、Gemini で検索していると書く",
    await until("document.querySelector('.panel[aria-label=設定]').textContent.includes('Gemini で検索しています')"),
    await keyState(),
  );
  await run("document.querySelector('.choices').scrollIntoView({ block: 'center' })");
  await page.shot(`${OUT}/settings-engine.png`);
  await click(".choices label:nth-child(2) input");
  check(
    "検索の相手：PC の中だけを選ぶと、外に送らないと書く",
    (await until("document.querySelector('.panel[aria-label=設定]').textContent.includes('PC の中で検索しています')")) &&
      (await run("document.querySelector('.choices label:nth-child(2) input').checked")),
    await keyState(),
  );
  check("検索の相手：選ぶ所を出しても、はみ出さない", (await overflow()).length === 0, await overflow());
  await key("Escape");
  const asked = async () => (await calls()).filter((c) => c.startsWith("meaning ")).length;
  // 設定の保存を待つ。本体は、送る直前にも設定を見直す
  await new Promise((r) => setTimeout(r, 100));
  const askedBefore = await asked();
  await type("うれしい");
  await new Promise((r) => setTimeout(r, 600));
  check(
    "検索の相手：PC の中だけなら、キーがあっても Gemini に聞かずに結果が出る",
    (await run(`document.querySelectorAll('${GRID} .cell').length`)) > 0 && (await asked()) === askedBefore,
    await calls(),
  );
  await click(".search-bar > .icon-button");
  await run("document.querySelector('.choices').scrollIntoView({ block: 'center' })");
  await click(".choices label:nth-child(1) input");
  check(
    "検索の相手：Gemini に戻せる",
    await until("document.querySelector('.panel[aria-label=設定]').textContent.includes('Gemini で検索しています')"),
    await keyState(),
  );
  await run("document.querySelector('.version').scrollIntoView()");
  await run(
    "[...document.querySelectorAll('.panel button')].find((b) => b.textContent === '検索履歴を消す').scrollIntoView({ block: 'center' })",
  );
  await run("[...document.querySelectorAll('.panel button')].find((b) => b.textContent === '検索履歴を消す').click()");
  check(
    "設定：消した知らせが、押したボタンの近くに見える",
    await until(
      "(() => { const m = [...document.querySelectorAll('.message')].find((e) => e.textContent === '検索履歴を消しました'); const r = m?.getBoundingClientRect(); return r && r.height > 0 && r.top > 0 && r.bottom < innerHeight; })()",
    ),
  );
  await page.shot(`${OUT}/settings-bottom.png`);
  await run("document.querySelector('.tones').scrollIntoView({ block: 'center' })");
  await click(".tones label:nth-child(3) input");
  await key("Escape");
  check(
    "設定：Esc で一覧に戻る",
    (await until("document.querySelector('.panel').hidden")) && (await calls()).filter((c) => c === "hide").length === hides,
  );
  check(
    "設定：いつもの肌の色が一覧に当たる",
    await run(
      `[...document.querySelectorAll('${GRID} .cell')].slice(10).some((e) => /[\\u{1F3FB}-\\u{1F3FF}]/u.test(e.textContent))`,
    ),
  );
  const reloaded = await run("(window.__kept = 1)");
  await key("F5");
  check("F5 で読み直さない", (await run("window.__kept")) === reloaded);
  await key("Escape");
  check("Esc で隠す", await until("window.mock.calls.at(-1) === 'hide'"), await calls());

  // ---- 失敗と初回 ----
  await open("?demo=switched");
  await type("クリスマス");
  check(
    "切り替えたとき：意味の近いものも出したまま、理由を知らせる",
    (await until("document.querySelector('.status-bar').textContent.includes('PC 内の検索に切り替えました')")) &&
      (await run("document.querySelector('.status-bar').dataset.kind")) === "info" &&
      (await run(`document.querySelectorAll('${RESULTS} .cell').length`)) > 40,
    await status(),
  );
  await page.shot(`${OUT}/switched.png`);
  await key("ArrowRight");
  check(
    "切り替えたとき：指すと名前に変わる",
    await until(
      `document.querySelector('.status-bar').textContent !== '' && !document.querySelector('.status-bar').textContent.includes('切り替え')`,
    ),
    await status(),
  );
  await open("?demo=nomodel");
  await type("クリスマス");
  check(
    "モデルが無いとき：言葉の一致は出たまま、理由を知らせる",
    (await until("document.querySelector('.status-bar').dataset.kind === 'error'")) &&
      (await status()).includes("PC 内の検索が使えない") &&
      (await chars(1)).length === 1,
    await status(),
  );
  await page.shot(`${OUT}/nomodel.png`);
  await key("ArrowRight");
  check(
    "モデルが無いとき：指した絵文字の名前は出る",
    await until(
      "document.querySelector('.status-bar').dataset.kind === 'info' && document.querySelector('.status-bar').textContent !== ''",
    ),
    await status(),
  );
  await reopen();
  await type("ぬぬぬぬ");
  check(
    "見つからないとき：そのことを書く",
    await until("document.querySelector('.empty').textContent.includes('見つかりません')"),
  );
  await page.shot(`${OUT}/empty.png`);
  await open("?demo=nowhere");
  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel[aria-label=設定]').hidden");
  await click(".panel label:has(+ .note) input");
  await key("Escape");
  await click(`${GRID} .cell[data-index="1"]`, { ctrl: true });
  check(
    "入れる先が無いとき：Ctrl を押していても隠さず、コピーは済んだことを知らせる",
    (await until("document.querySelector('.status-bar').dataset.kind === 'error'")) &&
      (await status()).includes("Ctrl+V で貼れます") &&
      !(await calls()).includes("hide"),
    [await status(), await calls()],
  );
  await page.shot(`${OUT}/nowhere.png`);
  await open("?demo=update");
  check("更新：新しい版があることを知らせる", (await status()).includes("新しい版 9.9.9"), await status());
  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel[aria-label=設定]').hidden");
  await run("document.querySelector('.version').scrollIntoView()");
  await run("[...document.querySelectorAll('.panel button')].find((b) => b.textContent === '再起動して更新する').click()");
  check(
    "更新：始められないときは、そのことを知らせる",
    (await until("[...document.querySelectorAll('.message')].some((e) => e.textContent.includes('更新を始められません'))")) &&
      (await calls()).includes("update"),
    await calls(),
  );
  check(
    "設定：制作者のリンクが並ぶ",
    await run(
      "['tokage works', 'GitHub', 'X', 'BOOTH'].every((t) => [...document.querySelectorAll('.panel .link')].some((b) => b.textContent === t))",
    ),
  );
  await run("document.querySelector('.panel-body').scrollTo(0, 1e6)");
  await page.shot(`${OUT}/about.png`);
  await open("?demo=taken");
  check(
    "ショートカットが取られているとき：設定を開いて知らせる",
    await run("document.querySelector('.panel:not([hidden]) .message[data-kind=error]')?.checkVisibility() ?? false"),
  );
  await page.shot(`${OUT}/taken.png`);
  await open("?demo=welcome");
  check("初回：案内が出る", await run("!document.querySelector('.panel[aria-label=初めての設定]').hidden"));
  await page.shot(`${OUT}/welcome.png`);
  check(
    "初回：案内に API キーの欄が無い",
    await run("!document.querySelector('.panel[aria-label=初めての設定] input[type=password]')"),
  );
  await key("Escape");
  check("初回：Esc では閉じない", await run("!document.querySelector('.panel[aria-label=初めての設定]').hidden"));
  await click(".primary");
  check(
    "初回：始めると一覧になる",
    (await until("document.querySelector('.panel[aria-label=初めての設定]').hidden")) &&
      (await run("document.activeElement.matches('.search-input')")),
  );

  // ---- 初めて開くときの大きさ ----
  await page.size(360, 413);
  await page.shot(`${OUT}/first-welcome.png`);
  await open("?demo=switched");
  await page.shot(`${OUT}/first-list.png`);
  check(
    "初めの大きさ：操作の案内が 1 行に収まる",
    (await run("document.querySelector('.status-text').getBoundingClientRect().height")) < 24,
    await status(),
  );
  await type("クリスマス");
  await until("document.querySelector('.status-text').textContent.includes('切り替えました')");
  const cut = () =>
    run("(() => { const e = document.querySelector('.status-text'); return e.scrollHeight > e.clientHeight; })()");
  check("初めの大きさ：長い知らせも切れない", !(await cut()), await status());
  await page.shot(`${OUT}/first-switched.png`);
  await open("?demo=update");
  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel[aria-label=設定]').hidden");
  check("初めの大きさ：設定がはみ出さない", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/first-settings.png`);
  await run("document.querySelector('.panel-body').scrollTo(0, 1e6)");
  await page.shot(`${OUT}/first-about.png`);

  // ---- 暗い配色と、いちばん小さい窓 ----
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await page.size(360, 320);
  await open();
  check("最小の窓：一覧がはみ出さない", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/dark-small.png`);
  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel').hidden");
  check("最小の窓：設定がはみ出さない", (await overflow()).length === 0, await overflow());
  await page.shot(`${OUT}/dark-small-settings.png`);
  await page.size(560, 900);
  await page.shot(`${OUT}/dark-settings.png`);
  await key("Escape");
  await page.shot(`${OUT}/dark-list.png`);

  check("画面でエラーが起きていない", page.errors.length === 0, page.errors);
} finally {
  await page.stop();
  await server.close();
}
console.log(`\n${a.passed} 件 OK、${a.failures.length} 件 NG`);
process.exit(a.failures.length ? 1 : 0);
