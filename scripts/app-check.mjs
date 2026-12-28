// 本物のアプリを、見えないデスクトップで動かして確かめる。人のフォーカス・ショートカット・クリップボードには触らない。
//   npm run check:app            ビルドしてから確かめる（Gemini のキーがあれば、Gemini での検索も実際に送る）
//   npm run check:app -- --keep  前のビルドをそのまま使う
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectPage } from "./cdp.mjs";
import {
  closeWindow,
  isNoActivate,
  moveWindow,
  SW_SHOWNOACTIVATE,
  startHidden,
  windowRect,
  windowTitle,
} from "./hidden-desktop.mjs";
import { actions } from "./page-actions.mjs";

const OUT = "out/app";
const target = process.env.CARGO_TARGET_DIR ?? join(process.env.LOCALAPPDATA, "kotoemo", "target");
const exe = join(target, "debug", "kotoemo.exe");
mkdirSync(OUT, { recursive: true });
if (!process.argv.includes("--keep")) {
  const r = spawnSync("npm run -s tauri -- build --debug --no-bundle", {
    stdio: ["ignore", "ignore", "inherit"],
    shell: true,
  });
  if (r.status !== 0) process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
const alive = (pid) => execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/NH"], { encoding: "utf8" }).includes(String(pid));
const profile = mkdtempSync(join(tmpdir(), "kotoemo-check-"));
const stored = (name) => {
  const file = join(profile, "data", name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
/** 保存は返事の後になることがあるので、少し待つ */
const saved = async (name, ok) => {
  for (let i = 0; i < 20; i++, await sleep(100)) if (ok(stored(name) ?? {})) return true;
  return false;
};
const started = [];
/** 環境変数のキーは開発版だけが読む。何も渡さなければ、キーの無い人と同じ動きになる */
async function launch({ geminiKey = "", modelDir } = {}) {
  const port = await freePort();
  const at = performance.now();
  const pid = startHidden(exe, {
    show: SW_SHOWNOACTIVATE,
    env: {
      KOTOEMO_PROFILE: profile,
      KOTOEMO_NO_SHORTCUT: "1",
      KOTOEMO_NO_CLIPBOARD: "1",
      GEMINI_API_KEY: geminiKey,
      ...(modelDir ? { KOTOEMO_MODEL_DIR: modelDir } : {}),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
  });
  started.push(pid);
  const page = await connectPage(port, { ready: "document.querySelector('.cell')", seconds: 30 });
  console.log(`    起動から一覧が出るまで ${Math.round(performance.now() - at)} ms（確認用の準備を含む）`);
  return { pid, page };
}
const stop = async (pid) => {
  if (alive(pid)) process.kill(pid);
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
};

const GRID = ".grid-scroll:not([hidden])";
const RESULTS = ".grid-scroll[aria-label=検索結果]:not([hidden])";
const realKey = process.env.GEMINI_API_KEY;
let failed = 0;
try {
  let { pid, page } = await launch();
  let a = actions(page);
  let { check, until, key, click, type } = a;
  const run = (e) => page.run(e);
  // 見えている窓の題名が返る。隠れているときは、単一起動のための補助の窓の題名になる
  const shown = async (want) => {
    for (let i = 0; i < 8; i++, await sleep(100)) if ((windowTitle(pid) === "ことえも") === want) return true;
    return false;
  };
  const emit = (event, payload) =>
    run(
      `window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: ${JSON.stringify(event)}, payload: ${JSON.stringify(payload ?? null)} })`,
    );
  const status = () => run("document.querySelector('.status-bar').textContent");
  const cells = () => run(`[...document.querySelectorAll('${GRID} .cell')].map((e) => e.textContent)`);

  check("初回：案内が出る", await until("!document.querySelector('.panel[aria-label=初めての設定]').hidden"));
  await page.shot(`${OUT}/welcome.png`);
  await click(".primary");
  check(
    "初回：始めると、済んだことを保存する",
    (await until("document.querySelector('.panel[aria-label=初めての設定]').hidden")) &&
      (await saved("settings.json", (s) => s.welcomed === true)),
    stored("settings.json"),
  );
  console.log(`    一覧の数 ${await run(`document.querySelectorAll('${GRID} .cell').length`)}`);
  check(
    "一覧：絵文字が画像に替わる",
    await until(`[...document.querySelectorAll('${GRID} .cell i')].slice(0, 20).every((e) => e.checkVisibility())`, 20_000),
  );
  await page.shot(`${OUT}/list.png`);

  await type("クリスマス");
  check("検索：言葉の一致がすぐ出る", await until(`document.querySelector('${RESULTS} .cell')`, 280));
  check(
    "検索：キーが無くても、PC 内の意味検索がすぐ出る",
    await until(`document.querySelectorAll('${RESULTS} .cell').length >= 40`, 500),
    await status(),
  );
  const local = (await cells()).slice(0, 40);
  console.log(`    クリスマス: ${local.join("")}`);
  check(
    "検索：色や雰囲気の近いものも入る",
    ["🎄", "🎅", "🎁", "🔴"].every((c) => local.includes(c)),
    local,
  );
  await page.shot(`${OUT}/search.png`);
  await key("Enter");
  check(
    "コピー：知らせが出る",
    await until("document.querySelector('.status-bar').textContent.includes('コピーしました')"),
    await status(),
  );
  await sleep(300);
  check(
    "コピー：最近使ったものと検索履歴に残る",
    stored("recent.json") !== null && JSON.stringify(stored("history.json") ?? "").includes("クリスマス"),
    readdirSync(join(profile, "data")),
  );
  const before = windowRect(pid);
  const place = [before[0] - 90, before[1] - 70];
  moveWindow(pid, ...place);
  await emit("summoned", { visible: true, focused: true });
  check("ショートカット：操作中なら隠す", await shown(false));
  check("窓の場所：隠すと覚える", await saved("settings.json", (s) => String(s.position) === String(place)), [
    place,
    stored("settings.json"),
  ]);
  const opened = await run(`(async () => {
    const { invoke } = window.__TAURI_INTERNALS__;
    const at = performance.now();
    await invoke('plugin:event|emit', { event: 'summoned', payload: { visible: false, focused: false } });
    // 窓を出す処理は順番に動くので、これが返れば、先に頼んだ分も終わっている
    await invoke('show_window', { focus: true });
    await new Promise((r) => requestAnimationFrame(r));
    return Math.round(performance.now() - at);
  })()`);
  console.log(`    隠れた窓が開くまで ${opened} ms`);
  check("ショートカット：0.2 秒以内に開く", opened <= 200, opened);
  check(
    "ショートカット：隠れていれば出し、一覧に戻る",
    (await shown(true)) && (await until(`document.querySelector('${GRID} h2')`)),
  );
  check("窓の場所：同じ場所と大きさで開く", String(windowRect(pid)) === String([...place, ...before.slice(2)]), [
    before,
    place,
    windowRect(pid),
  ]);
  check(
    "開き直すと、使ったものが先頭にある",
    (await run(`document.querySelector('${GRID} h2').textContent`)) === "最近使った絵文字",
  );
  check("開くと検索欄にカーソルがある", await run("document.activeElement.matches('.search-input')"));

  await click(".search-bar > .icon-button");
  await until("!document.querySelector('.panel').hidden");
  check("設定：版を出し、開発版だと分かる", (await run("document.querySelector('.version').textContent")).includes("開発中"));
  await click(".tones label:nth-child(2) input");
  await sleep(300);
  check("設定：肌の色を保存する", stored("settings.json")?.tone === "light", stored("settings.json"));
  await page.shot(`${OUT}/settings.png`);
  await click(".panel label:has(+ .note) input");
  check("設定：カーソルのある所に入れる設定を保存する", await saved("settings.json", (s) => s.insert === true));
  await key("Escape");

  // この確認では、人の使っているアプリにキーが届かないよう、Ctrl+V を送る手前まで動かす。
  // 見えないデスクトップではほかの窓に操作を移せないことがあるので、どちらの結果でも、知らせが結果と合うことを見る
  const other = startHidden(join(process.env.SystemRoot, "System32", "charmap.exe"), { show: SW_SHOWNOACTIVATE });
  started.push(other);
  for (let i = 0; i < 30 && !windowTitle(other); i++) await sleep(100);
  await click(`${GRID} .cell`);
  check(
    "カーソルのある所に入れる：結果を知らせる",
    await until("/入れました|入れられません/.test(document.querySelector('.status-bar').textContent)"),
    await status(),
  );
  console.log(`    ${await status()}`);
  await stop(other);

  // 実際に押してもフォーカスが移らないかは、入力の届かない見えないデスクトップでは分からない。窓の性質だけを見る
  const resting = async (want) => {
    for (let i = 0; i < 8; i++, await sleep(100)) if (isNoActivate(pid) === want) return true;
    return false;
  };
  await emit("summoned", { visible: true, focused: true });
  await shown(false);
  await emit("summoned", { visible: false, focused: false });
  check(
    "フォーカス：ショートカットで開くと、すぐ打てる",
    (await shown(true)) && (await resting(false)) && (await run("document.activeElement.matches('.search-input')")),
  );
  await emit("deactivated");
  check(
    "フォーカス：ほかのアプリが前に出たら、取らない形になる",
    (await resting(true)) && !(await run("document.activeElement.matches('.search-input')")),
  );
  await emit("summoned", { visible: true, focused: false });
  check(
    "フォーカス：その後のショートカットで、また打てる",
    (await resting(false)) && (await run("document.activeElement.matches('.search-input')")),
  );
  await emit("deactivated");
  await resting(true);
  // Esc の登録は人のキーに触るので行わず、押されたという知らせだけを送る
  await emit("escape");
  check("フォーカス：取らないまま Esc で隠れる", await shown(false));
  await emit("summoned", { visible: false, focused: false });
  await shown(true);
  await emit("deactivated");
  await resting(true);
  await click(".search-input");
  check("フォーカス：検索欄を押すと、打てるようになる", await resting(false));
  await emit("deactivated");
  await resting(true);
  await click(".search-bar > .icon-button");
  check("フォーカス：設定を開くと、打てるようになる", await resting(false));
  const onTop = ".panel[aria-label=設定] label.check:nth-of-type(2) input";
  await click(onTop);
  await saved("settings.json", (s) => s.alwaysOnTop === false);
  check("設定：常に手前を切っても、窓は出たまま", (await shown(true)) && stored("settings.json").alwaysOnTop === false);
  await click(onTop);
  await saved("settings.json", (s) => s.alwaysOnTop === true);
  await key("Escape");

  check("閉じるボタン：終わらずに隠れる", closeWindow(pid) && (await shown(false)) && alive(pid));
  const second = startHidden(exe, {
    show: SW_SHOWNOACTIVATE,
    env: { KOTOEMO_PROFILE: profile, KOTOEMO_NO_SHORTCUT: "1", GEMINI_API_KEY: "" },
  });
  started.push(second);
  check(
    "2 つ目の起動：動いている窓を出し、自分は終わる",
    (await shown(true)) &&
      (await (async () => {
        for (let i = 0; i < 30 && alive(second); i++) await sleep(100);
        return !alive(second);
      })()),
  );
  check(
    "画面から許していない操作はできない",
    await run("window.__TAURI_INTERNALS__.invoke('plugin:autostart|enable').then(() => false, () => true)"),
  );
  check("画面でエラーが起きていない", page.errors.length === 0, page.errors);
  failed += a.failures.length;
  page.close();
  await stop(pid);

  ({ pid, page } = await launch());
  a = actions(page);
  ({ check, until, key, click, type } = a);
  check(
    "起動し直しても、設定と最近使ったものが残る",
    (await run(`document.querySelector('${GRID} h2').textContent`)) === "最近使った絵文字" &&
      (await run("document.querySelector('.panel[aria-label=初めての設定]').hidden")),
  );
  check(
    "窓の場所：起動し直しても同じ場所に開く",
    (await shown(true)) && String(windowRect(pid)) === String([...place, ...before.slice(2)]),
    [place, windowRect(pid)],
  );
  failed += a.failures.length;
  page.close();
  await stop(pid);

  // モニターを外した後のように、どの画面にも無い場所を覚えていたとき
  writeFileSync(
    join(profile, "data", "settings.json"),
    JSON.stringify({ ...stored("settings.json"), position: [-30000, -30000] }),
  );
  ({ pid, page } = await launch());
  a = actions(page);
  ({ check } = a);
  check("窓の場所：見えない場所なら、見える所に開く", (await shown(true)) && windowRect(pid)[0] > -20000, windowRect(pid));
  failed += a.failures.length;
  page.close();
  await stop(pid);

  // 意味検索の相手を変えて確かめる
  const searched = async (options, name, body) => {
    ({ pid, page } = await launch(options));
    a = actions(page);
    // 一覧が描かれてから窓が開くまでに打つと、捨てられる
    await a.until("document.activeElement.matches('.search-input')");
    await a.type("クリスマス");
    await body(a, () => page.run("document.querySelector('.status-bar').textContent"));
    await page.shot(`${OUT}/${name}.png`);
    failed += a.failures.length;
    page.close();
    await stop(pid);
  };
  const many = `document.querySelectorAll('${RESULTS} .cell').length >= 40`;
  // 空白の入ったキーは、送る前に使えないと分かる
  await searched({ geminiKey: "bad key" }, "switched", async (x, text) => {
    x.check(
      "切り替え：Gemini が使えなければ、PC 内の検索で続け、理由を出す",
      (await x.until(many, 3000)) && (await text()).includes("切り替えました"),
      await text(),
    );
  });
  await searched({ modelDir: join(profile, "nothing") }, "nomodel", async (x, text) => {
    x.check(
      "モデル無し：言葉の一致だけを出し、理由を出す",
      (await x.until("document.querySelector('.status-bar').dataset.kind === 'error'", 3000)) &&
        (await text()).includes("PC 内の検索が使えない") &&
        (await x.until(`document.querySelector('${RESULTS} .cell')`)),
      await text(),
    );
  });
  // 「PC の中だけ」では、キーがあっても Gemini に頼まない。このキーを使おうとすれば、理由の表示かログに残る
  const choose = (useGemini) =>
    writeFileSync(join(profile, "data", "settings.json"), JSON.stringify({ ...stored("settings.json"), useGemini }));
  const refused = () =>
    readdirSync(join(profile, "logs"))
      .map((f) => readFileSync(join(profile, "logs", f), "utf8"))
      .join("")
      .split("search_meaning failed").length;
  const refusedBefore = refused();
  choose(false);
  await searched({ geminiKey: "bad key" }, "local-only", async (x, text) => {
    x.check(
      "PC の中だけ：キーがあっても、PC 内の検索がすぐ出る",
      (await x.until(many, 500)) && !(await text()).includes("切り替え"),
      await text(),
    );
  });
  await searched({ geminiKey: "bad key", modelDir: join(profile, "nothing") }, "local-only-nomodel", async (x, text) => {
    x.check(
      "PC の中だけ：モデルが無くても、Gemini には頼まない",
      (await x.until("document.querySelector('.status-bar').dataset.kind === 'error'", 3000)) &&
        (await text()).includes("PC 内の検索が使えない") &&
        refused() === refusedBefore,
      await text(),
    );
  });
  choose(true);
  if (realKey)
    await searched({ geminiKey: realKey }, "gemini", async (x, text) => {
      const at = performance.now();
      x.check(
        "Gemini：キーがあれば Gemini で探す",
        (await x.until(many, 9000)) && !(await text()).includes("切り替え"),
        await text(),
      );
      console.log(`    Gemini の結果が出るまで ${Math.round(performance.now() - at)} ms（入力が止まるのを待つ 300 ms を含む）`);
      await x.key("Escape");
      await page.run("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'opened', payload: null })");
      await x.until(`document.querySelector('${GRID} h2')`);
      await x.type("クリスマス");
      x.check("Gemini：2 回目は送らず、すぐ出る", await x.until(many, 280));
      await x.click(".search-bar > .icon-button");
      await page.run(
        "document.querySelectorAll('.panel[aria-label=設定] button').forEach((b) => { if (b.textContent === '接続を確かめる') b.click(); })",
      );
      x.check(
        "設定：接続を確かめられる",
        await x.until("[...document.querySelectorAll('.message')].some((e) => e.textContent.includes('接続できました'))", 9000),
      );
    });
  else console.log("    Gemini のキーが無いので、Gemini での検索は確かめていない");

  const logs = readdirSync(join(profile, "logs"))
    .map((f) => readFileSync(join(profile, "logs", f), "utf8"))
    .join("");
  check("ログに検索した言葉が残っていない", !logs.includes("クリスマス"));
  console.log(
    logs
      .trim()
      .split("\n")
      .map((l) => `    log ${l}`)
      .join("\n"),
  );
} finally {
  for (const pid of started) await stop(pid).catch(() => {});
  for (let i = 0; i < 20; i++) {
    try {
      rmSync(profile, { recursive: true, force: true });
      break;
    } catch {
      await sleep(300);
    }
  }
}
console.log(failed ? `\n${failed} 件 NG` : "\nすべて OK");
process.exit(failed ? 1 : 0);
