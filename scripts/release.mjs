// 配布用の exe とインストーラーを作り、第三者のライセンスと一緒に dist/ に置く。
//   npm run release
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";

const OUT = "dist";
const target = process.env.CARGO_TARGET_DIR ?? join(process.env.LOCALAPPDATA, "kotoemo", "target");

// インストール先は %LOCALAPPDATA%\<この名前>。アンインストールでフォルダごと消えるので、
// ビルド先の kotoemo や、データを置く io.github.tokage-works.kotoemo と同じにしない（大文字と小文字は区別されない）
const PACK_ID = "KotoemoApp";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

// 時間のかかるビルドの前に確かめる
try {
  execFileSync("vpk", ["--help"], { stdio: "ignore" });
} catch {
  throw new Error("vpk が要ります。dotnet tool install -g vpk で入れてください");
}

const run = (command) =>
  new Promise((done, fail) => {
    const child = spawn(command, { shell: true, stdio: ["ignore", "inherit", "inherit"] });
    child.on("close", (code) => (code === 0 ? done() : fail(new Error(`失敗しました: ${command}`))));
  });

// WebView2LoaderStatic.lib のライセンス。webview2-com-sys の crate にはライセンスの文が入っていないので、
// Microsoft.Web.WebView2（WebView2 SDK）の NuGet パッケージの LICENSE.txt の文を写した
// （1.0.3719.77 と 1.0.4314.35 で同じ文）。
const WEBVIEW2_LICENSE = `Copyright (C) Microsoft Corporation. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * The name of Microsoft Corporation, or the names of its contributors
may not be used to endorse or promote products derived from this
software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

const read = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n").trim();

async function notices() {
  // 一覧は通信せずに作るので、まだ取得していない crate（ほかの OS 向けのものも含む）があると止まる
  await run("cargo fetch --quiet --locked --manifest-path src-tauri/Cargo.toml");
  // cargo-about は、PowerShell から動かすと標準出力に書くのを断るので、ファイルで受け取る
  const dir = mkdtempSync(join(tmpdir(), "kotoemo-about-"));
  let crates;
  try {
    const file = join(dir, "crates.txt");
    await run(
      `cargo about generate --offline --locked --config src-tauri/about.toml --manifest-path src-tauri/Cargo.toml -o "${file}" src-tauri/about.hbs`,
    );
    crates = read(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const line = "=".repeat(64);
  const extra = [
    ["WebView2Loader（Microsoft）", WEBVIEW2_LICENSE],
    [
      "絵文字の名前とキーワード（Unicode CLDR）、絵文字の一覧（Unicode emoji-test.txt）\nUnicode License v3。全文は上の「Unicode License v3」と同じ",
      "",
    ],
    [
      "Twemoji Country Flags（国旗のフォント。country-flag-emoji-polyfill に含まれる）\n国旗の絵は Twemoji（Copyright Twitter, Inc and other contributors）、CC BY 4.0",
      read("node_modules/country-flag-emoji-polyfill/LICENSE.md"),
    ],
    ["@tauri-apps/api", read("node_modules/@tauri-apps/api/LICENSE-MIT")],
  ];
  const head = "ことえもに含まれる、第三者のソフトウェアとデータのライセンス";
  return [head, crates, ...extra.map(([name, text]) => `${line}\n${name}\n\n${text}`)].join("\n\n");
}

const [text] = await Promise.all([notices(), run("npm run -s tauri -- build --no-bundle")]);

// 実行ファイルとライセンスの一覧に、この PC のユーザー名を入れない
const exe = join(target, "release", "kotoemo.exe");
const user = basename(homedir());
const bytes = readFileSync(exe);
for (const [name, data] of [
  ["exe", bytes],
  ["ライセンスの一覧", Buffer.from(text)],
])
  for (const encoding of ["utf8", "utf16le"])
    for (const separator of ["\\", "/"])
      if (data.includes(Buffer.from(`Users${separator}${user}`, encoding)))
        throw new Error(`${name}にホームのパスが入っています`);

mkdirSync(OUT, { recursive: true });
try {
  copyFileSync(exe, join(OUT, "kotoemo.exe"));
} catch (e) {
  if (e.code !== "EBUSY" && e.code !== "EPERM") throw e;
  throw new Error("dist/kotoemo.exe を置き換えられません。通知領域のアイコンから終了して、もう一度動かしてください");
}
writeFileSync(join(OUT, "THIRD-PARTY-NOTICES.txt"), `${text}\n`);

// インストーラー。exe とライセンスの一覧だけを詰める。自動更新はまだ無いので、更新用のファイルは残さない
const work = mkdtempSync(join(tmpdir(), "kotoemo-pack-"));
try {
  const files = join(work, "files");
  const packed = join(work, "packed");
  mkdirSync(files);
  for (const name of ["kotoemo.exe", "THIRD-PARTY-NOTICES.txt"]) copyFileSync(join(OUT, name), join(files, name));
  execFileSync(
    "vpk",
    [
      ...["pack", "--packId", PACK_ID, "--packVersion", version, "--packDir", files, "--mainExe", "kotoemo.exe"],
      ...["--packTitle", "ことえも", "--packAuthors", "tokage works", "--runtime", "win-x64"],
      ...["--framework", "webview2", "--icon", "src-tauri/icons/icon.ico", "--outputDir", packed],
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  copyFileSync(join(packed, `${PACK_ID}-win-Setup.exe`), join(OUT, "kotoemo-Setup.exe"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`dist/kotoemo-Setup.exe  ${(statSync(join(OUT, "kotoemo-Setup.exe")).size / 1e6).toFixed(1)} MB`);
console.log(`dist/kotoemo.exe  ${(statSync(exe).size / 1e6).toFixed(1)} MB`);
