# 開発のしかた

## 必要なもの

- Windows 11（x64）、Node.js 22 以降、Microsoft C++ Build Tools
- Rust。版は [rust-toolchain.toml](../rust-toolchain.toml) に従う
- 配布物を作るなら .NET SDK。Velopack の CLI（vpk）は `npm run release` が入れる
- 第三者ライセンスの一覧を作り直すなら [cargo-about](https://github.com/EmbarkStudios/cargo-about)

最初に `npm ci` を実行する。開発中に Gemini での検索を使うなら、[.env.example](../.env.example) を `.env` に写して API キーを書く。

## コマンド

| コマンド            | 内容                                                      |
| ------------------- | --------------------------------------------------------- |
| `npm run dev`       | 開発用に起動する                                          |
| `npm run check`     | 型、lint、テスト、整形、clippy をまとめて確かめる         |
| `npm run check:ui`  | 画面だけを、窓の無いブラウザで確かめる                    |
| `npm run check:app` | 本物のアプリを、見えないデスクトップで確かめる            |
| `npm run data:eval` | 検索の質を Gemini で測る。`-- --local` を付けると PC 内のモデルで測る |
| `npm run model`     | PC 内の検索に使うモデルを取ってくる。要るコマンドは自動で呼ぶ |
| `npm run notices`   | `THIRD-PARTY-NOTICES.txt` を作り直す。依存を変えたら動かす |
| `npm run release`   | 配布物を `dist/release/` に作る。アップロードはしない     |

ビルド先は `%LOCALAPPDATA%\kotoemo\target`。環境変数 `CARGO_TARGET_DIR` で変えられる。モデルは `%LOCALAPPDATA%\kotoemo\model` に置き、`KOTOEMO_MODEL_DIR` で変えられる。

`npm test` が「Cannot read properties of undefined」で全部失敗するときは、作業フォルダーのドライブ名を大文字にして（`D:\...`）移動し直す。小文字のままだと、Vitest が動かない。

## 検索用のデータ

[data/](../data/) にある。説明文（`descriptions.json`）と、題材に似合う色（`colors.json`）、言葉の辞書（`phrases.json`）は手で直せる。直した後は、次の 2 つでベクトルを作り直す。

- `npm run data:embed`：Gemini 用。API キーが要る
- `npm run data:embed:local`：PC 内のモデル用。通信しない

言葉の辞書で、今ある言葉の絵文字（`chars`）や書き方の違い（`alias`）だけを直したときは、ベクトルを作り直さなくてよい。意味（`mean`）を直して絵文字を選び直すときは、その言葉の `chars` を消して `npm run data:phrases` を動かす。

辞書に言葉を足すには、次のどちらかを行い、上の 2 つを動かす。どちらでも、すでに絵文字のある言葉は変わらない。

- 足したい言葉を `"言葉": {}` の形で書き、`npm run data:phrases` を動かす。絵文字を Gemini が選ぶ
- `npm run data:phrases -- --add slang` を動かす。Gemini が新しい俗語を集めて足す。`scene` なら言い回し、`word` なら普通の言葉と固有名詞を足す

絵文字を選べなかった言葉が残ると、最後にその言葉を並べて失敗で終わる。残ったままでは本体がデータを読めないので、無くなるまで `npm run data:phrases` を動かす。

モデルを替えるときは、[scripts/model.mjs](../scripts/model.mjs) と [scripts/data/vocab.mjs](../scripts/data/vocab.mjs) の取得元とハッシュを直し、`npm run data:vocab` と `npm run data:embed:local` を動かす。

## リリース

1. 版を `package.json`、`package-lock.json`、`src-tauri/Cargo.toml` の `[workspace.package]` の 3 つで上げる。`Cargo.lock` は `npm run check` で変わる
2. [CHANGELOG.md](../CHANGELOG.md) に `## <版>` の節を書く。Releases の説明にもなる
3. 依存を変えていたら `npm run notices` を動かす
4. main に push し、CI が通るのを待つ。[ci.yml](../.github/workflows/ci.yml) は、検査と並べて配布用の exe も作る
5. `v<版>` のタグを push する。[release.yml](../.github/workflows/release.yml) が、CI で作った exe から配布物を作り、GitHub の Releases に公開する

タグと版、`Cargo.toml` の `repository` とリポジトリ、`velopack` と `vpk` の版のどれかが食い違うと、リリースは止まる。
