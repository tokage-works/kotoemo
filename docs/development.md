# 開発のしかた

## 必要なもの

- Windows 11（x64）、Node.js 22 以降、Microsoft C++ Build Tools
- Rust。版は [rust-toolchain.toml](../rust-toolchain.toml) に従う
- 配布物を作るなら .NET SDK。Velopack の CLI（vpk）は `npm run release` が入れる
- 第三者ライセンスの一覧を作り直すなら [cargo-about](https://github.com/EmbarkStudios/cargo-about)

最初に `npm ci` を実行する。開発中に意味検索を使うなら、[.env.example](../.env.example) を `.env` に写して API キーを書く。

## コマンド

| コマンド            | 内容                                                      |
| ------------------- | --------------------------------------------------------- |
| `npm run dev`       | 開発用に起動する                                          |
| `npm run check`     | 型、lint、テスト、整形、clippy をまとめて確かめる         |
| `npm run check:ui`  | 画面だけを、窓の無いブラウザで確かめる                    |
| `npm run check:app` | 本物のアプリを、見えないデスクトップで確かめる            |
| `npm run data:eval` | 検索の質を測る                                            |
| `npm run notices`   | `THIRD-PARTY-NOTICES.txt` を作り直す。依存を変えたら動かす |
| `npm run release`   | 配布物を `dist/release/` に作る。アップロードはしない     |

ビルド先は `%LOCALAPPDATA%\kotoemo\target`。環境変数 `CARGO_TARGET_DIR` で変えられる。

## 検索用のデータ

[data/](../data/) にある。説明文（`descriptions.json`）と、題材に似合う色（`colors.json`）は手で直せる。直した後は `npm run data:embed` でベクトルを作り直す。

## リリース

1. 版を `package.json`、`package-lock.json`、`src-tauri/Cargo.toml` の `[workspace.package]` の 3 つで上げる。`Cargo.lock` は `npm run check` で変わる
2. [CHANGELOG.md](../CHANGELOG.md) に `## <版>` の節を書く。Releases の説明にもなる
3. 依存を変えていたら `npm run notices` を動かす
4. main に push し、CI が通るのを待つ
5. `v<版>` のタグを push する。[release.yml](../.github/workflows/release.yml) が配布物を作り、GitHub の Releases に公開する

タグと版、`Cargo.toml` の `repository` とリポジトリ、`velopack` と `vpk` の版のどれかが食い違うと、リリースは止まる。
