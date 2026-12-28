// 配布物を dist/release/ に作る（Velopack の Setup、展開して使う zip、自動更新用のパッケージ）。アップロードはしない。
//   npm run release
//   npm run release -- --exe-only   exe だけを作る（ci.yml）
//   npm run release -- --no-build   作ってある exe を使い、残りだけを行う（release.yml）
// GitHub の Releases に出すのは .github/workflows/release.yml。
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { ensureModel } from "./model.mjs";
import { packageInfo, writeNotes } from "./release-info.mjs";

const OUT = join("dist", "release");
const target = process.env.CARGO_TARGET_DIR ?? join(process.env.LOCALAPPDATA, "kotoemo", "target");

// インストール先は %LOCALAPPDATA%\<この名前>。アンインストールでフォルダごと消えるので、
// ビルド先の kotoemo や、データを置く io.github.tokage-works.kotoemo と同じにしない（大文字と小文字は区別されない）
const PACK_ID = "KotoemoApp";
const { values: only } = parseArgs({ options: { "exe-only": { type: "boolean" }, "no-build": { type: "boolean" } } });
const { version } = packageInfo();

const run = (command, args, env = {}) =>
  execFileSync(command, args, { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } });

// 時間のかかるビルドの前に、足りないものを確かめる。PC 内の意味検索に使うモデルは、exe の隣の model/ に入れる。
const model = only["exe-only"] ? null : await ensureModel();
// vpk の版は .config/dotnet-tools.json（Cargo.toml の velopack と同じ）
if (model) run("dotnet", ["tool", "restore"]);

// 自動更新の通信に使う aws-lc-sys は C のコードで、ソースの場所（ユーザー名を含む）を exe に残す。
// Rust 用の --remap-path-prefix は効かないので、MSVC の /d1trimfile で削る。短い名前（8.3 形式）で渡るファイルもある
const registry = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "registry", "src");
const short = spawnSync("cmd", ["/d", "/s", "/c", `"for %I in ("${registry}") do @echo %~sI"`], {
  encoding: "utf8",
  windowsVerbatimArguments: true,
}).stdout.trim();
const trims = [...new Set([registry, short])].filter((p) => p && !/\s/.test(p));

if (!only["no-build"])
  execFileSync("npm run -s tauri -- build --no-bundle", {
    shell: true,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, CFLAGS_x86_64_pc_windows_msvc: trims.map((p) => `/d1trimfile:${p}\\`).join(" ") },
  });

// 実行ファイルに、この PC のユーザー名を入れない
const exe = join(target, "release", "kotoemo.exe");
const user = basename(homedir());
const bytes = readFileSync(exe);
for (const encoding of ["utf8", "utf16le"])
  for (const separator of ["\\", "/"])
    if (bytes.includes(Buffer.from(`Users${separator}${user}`, encoding))) throw new Error("exe にホームのパスが入っています");
if (!model) process.exit(0);

// 同じ版があると vpk が止まるので、作り直す。前の版だけがあるときは、差分の更新を作るのに使うので残す
if (existsSync(join(OUT, `${PACK_ID}-${version}-full.nupkg`))) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "kotoemo-pack-"));
try {
  const files = join(work, "files");
  const notes = join(work, "notes.md");
  mkdirSync(join(files, "model"), { recursive: true });
  copyFileSync(model, join(files, "model", basename(model)));
  copyFileSync(exe, join(files, "kotoemo.exe"));
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.txt"]) copyFileSync(name, join(files, name));
  writeNotes(version, notes);
  run("dotnet", [
    ...["vpk", "pack", "--packId", PACK_ID, "--packVersion", version, "--packDir", files, "--mainExe", "kotoemo.exe"],
    ...["--packTitle", "ことえも", "--packAuthors", "tokage works", "--runtime", "win-x64"],
    ...["--framework", "webview2", "--icon", "src-tauri/icons/icon.ico", "--releaseNotes", notes, "--outputDir", OUT],
  ]);
} finally {
  rmSync(work, { recursive: true, force: true });
}
for (const name of readdirSync(OUT)) console.log(`${join(OUT, name)}  ${(statSync(join(OUT, name)).size / 1e6).toFixed(1)} MB`);
