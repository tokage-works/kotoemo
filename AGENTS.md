絵文字一覧・検索ツールを作りたい

- ショートカットで即起動
- クリックしたらコピー
- 最近使ったやつもパッと出る
- 特に、意味検索をしたいです。
  - キラキラ、でキラキラしてるものが色々出る
  - クリスマスでクリスマス関連とかそれっぽいとか色が近いとかが色々関連度順に出るとか
- ある程度拡大縮小も出来ると楽でいいな
- フレームワークはTauri検討

確かGeminiに意味検索用のモデルがあったと思うのでそれを使う方向も全然ありです

---

上は最初の構想メモ。決まった仕様は [docs/spec.md](docs/spec.md) にあり、食い違うときは仕様書を優先する。

## 進め方

- 実装の前に docs/spec.md を読む。仕様と食い違う変更をするときは、仕様書も同じ変更で直す
- 未決事項を決めたら仕様書に書き足し、「未決事項」から消す
- 検索の並び・説明文・データを変えたら `npm run data:eval` と `npm run data:eval -- --local` で前後を比べる。説明文を直すか、言葉の辞書（`data/phrases.json`）に言葉を足したら `npm run data:embed` と `npm run data:embed:local` の両方を動かす。個々の検索語に合わせた作り込みはしない。「（確認用）」の検索語は調整に使わない（docs/spec.md 6.5）
- 見た目は DESIGN.md の値だけを使う

## 作り

- 画面の状態はすべて `src/app/machine.ts` の `step` が決める。`presenter.ts` が唯一のまとめ役で、`src/ui/` の部品は受け取った値の表示と操作の受け渡しだけをする
- `src-tauri/core` は Tauri に依存しない検索・保存・PC 内のモデル・Gemini の処理。`src-tauri/src` は窓・常駐・コマンド
- 意味検索の基本は PC 内のモデル（`core/src/local.rs`、`local_index.rs`）。API キーを入れた人は Gemini も使える（キーを入れたときの初期値は Gemini）。モデルは Git に入れず、`npm run model` で取る
- 自動更新は `src-tauri/src/update.rs`。取得元は `src-tauri/Cargo.toml` の `repository`
- 絵文字の番号は `data/emoji.json` の並び。画面と本体で共通なので、途中で抜かない

## 確かめ方

- `npm run check` の後、画面を変えたら `npm run check:ui`、本体を変えたら `npm run check:app`
- 実物の確認は、見えないデスクトップと環境変数 `KOTOEMO_PROFILE`・`KOTOEMO_NO_SHORTCUT`・`KOTOEMO_NO_CLIPBOARD`（デバッグ版だけで効く。最後のものは、ほかのアプリへの Ctrl+V も止める）で行い、人の設定・ショートカット・クリップボードに触らない
- cargo は `node scripts/with-target.mjs` を通す（npm の各コマンドは通している）。Dropbox の中に target を作らないため
- 依存を変えたら `npm run notices` で `THIRD-PARTY-NOTICES.txt` を作り直す。`velopack`（Cargo.toml）と `vpk`（.config/dotnet-tools.json）は同じ版にそろえる
- リリースの手順は [docs/development.md](docs/development.md) にある。CI が通る前にタグを push しない
- 新しい PC では、`node_modules`・`dist-ui`・`out` を Dropbox の同期から外す

## 使うスキル

- Rust と Tauri の設定は `tauri-app`、WebView の中は `webview2-app` スキルに従う。作業を始める前に両方を読み込む
