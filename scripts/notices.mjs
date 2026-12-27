// 配布物に入る、第三者のソフトウェアとデータのライセンスの一覧（THIRD-PARTY-NOTICES.txt）を作る。依存を変えたら作り直す。
//   npm run notices
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";

const OUT = "THIRD-PARTY-NOTICES.txt";

const run = (command) => {
  const r = spawnSync(command, { shell: true, stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) throw new Error(`失敗しました: ${command}`);
};
const read = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n").trim();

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

// 一覧は通信せずに作るので、まだ取得していない crate（ほかの OS 向けのものも含む）があると止まる
run("cargo fetch --quiet --locked --manifest-path src-tauri/Cargo.toml");
// cargo-about は、PowerShell から動かすと標準出力に書くのを断るので、ファイルで受け取る
const dir = mkdtempSync(join(tmpdir(), "kotoemo-about-"));
let crates;
try {
  const file = join(dir, "crates.txt");
  run(
    `cargo about generate --offline --locked --config src-tauri/about.toml --manifest-path src-tauri/Cargo.toml -o "${file}" src-tauri/about.hbs`,
  );
  crates = read(file);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// モデルのライセンスは Apache-2.0 で、著作権表示や NOTICE は配られていない。変えた点（8 ビットへの変換）を書く
const line = "=".repeat(64);
const extra = [
  ["WebView2Loader（Microsoft）", WEBVIEW2_LICENSE],
  [
    "Velopack（インストーラーと、自動更新に使う Update.exe）\nMIT License。全文は、上の一覧の velopack と同じ\nhttps://github.com/velopack/velopack",
    "",
  ],
  [
    "絵文字の名前とキーワード（Unicode CLDR）、絵文字の一覧（Unicode emoji-test.txt）\nUnicode License v3。全文は上の「Unicode License v3」と同じ",
    "",
  ],
  [
    "Twemoji Country Flags（国旗のフォント。country-flag-emoji-polyfill に含まれる）\n国旗の絵は Twemoji（Copyright Twitter, Inc and other contributors）、CC BY 4.0",
    read("node_modules/country-flag-emoji-polyfill/LICENSE.md"),
  ],
  [
    "ruri-v3-30m（名古屋大学。PC 内の意味検索に使うモデル）\nApache License 2.0。全文は上の「Apache License 2.0」と同じ\nhttps://huggingface.co/cl-nagoya/ruri-v3-30m\nONNX 形式の 8 ビットに変換されたもの（https://huggingface.co/onnx-community/ruri-v3-30m-ONNX）を使っている。\n語の一覧と点数は、並べ替えて data/ruri-vocab.bin に入れてある",
    "",
  ],
  ["@tauri-apps/api", read("node_modules/@tauri-apps/api/LICENSE-MIT")],
];
const head = "ことえもに含まれる、第三者のソフトウェアとデータのライセンス";
const text = [head, crates, ...extra.map(([name, body]) => `${line}\n${name}\n\n${body}`)].join("\n\n");

// ほかの節から「上と同じ」と指しているものが、本当にあるか
for (const need of ["- velopack ", "Unicode License v3", "Apache License 2.0"])
  if (!crates.includes(need)) throw new Error(`ライセンスの一覧に ${need} がありません`);
if (new RegExp(`Users[\\\\/]${basename(homedir())}`, "i").test(text)) throw new Error("一覧にホームのパスが入っています");
writeFileSync(OUT, `${text}\n`);
console.log(`${OUT} を作りました`);
