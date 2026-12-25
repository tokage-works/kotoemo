# ことえも

言葉やイメージから絵文字を探してコピーする、Windows 用の常駐ツール。「クリスマス」と打つと、🎅 や 🎄 に続いて、🎁 や ❄️、色の合う 🔴🟢 まで関連の強い順に並ぶ。

## 必要なもの

- Windows 11（x64）
- 意味検索を使うなら、[Gemini API のキー](https://aistudio.google.com/apikey)。無くても、名前やキーワードが一致する絵文字は探せる

ビルドには Node.js 22 以降、Rust（版は [rust-toolchain.toml](rust-toolchain.toml)）、Microsoft C++ Build Tools、[cargo-about](https://github.com/EmbarkStudios/cargo-about)、[vpk](https://docs.velopack.io/)（`dotnet tool install -g vpk`）が要る。

## 使い方

`npm ci` の後に `npm run release` を実行すると、`dist/` に次の 2 つができる。どちらも、起動すると通知領域に常駐する。

- `kotoemo-Setup.exe`：インストーラー。`%LOCALAPPDATA%\KotoemoApp` に入り、デスクトップとスタートメニューにショートカットができる。消すときは Windows の「設定」→「アプリ」から。コード署名をしていないので、Windows の警告が出ることがある
- `kotoemo.exe`：インストールせずに使う exe

自動更新は無い。

`Ctrl+Alt+E` を押すと、前回と同じ場所に窓が開き、もう一度押すと隠れる。

| 操作                          | 動き                                  |
| ----------------------------- | ------------------------------------- |
| クリック、Enter               | コピーする。窓は開いたまま            |
| Ctrl+クリック、Ctrl+Enter     | コピーして窓を隠す                    |
| 右クリック、Shift+F10         | 肌の色や性別の違いから選ぶ            |
| 矢印キー                      | 絵文字を選ぶ                          |
| Alt+↓                         | 直近 10 件の検索履歴を開く。Delete で 1 件消す |
| Ctrl+ホイール、Ctrl++、Ctrl+- | 絵文字の大きさを変える。Ctrl+0 で戻す |
| Esc                           | 1 段ずつ戻り、最後に窓を隠す          |

設定で「カーソルのある所に入れる」をオンにすると、使っているアプリにカーソルを残したまま窓が開き、クリックした絵文字がそこに入る（コピーして Ctrl+V を送る）。検索するときは、もう一度 `Ctrl+Alt+E` を押すか検索欄をクリックしてから打つ。そのため、`Ctrl+Alt+E` で隠すには、開いた後に 2 回押す。Enter や Esc などのキーが効くのも、検索欄に移ってからになる。Ctrl+V で貼り付けないアプリと、管理者として動いているアプリには入らないので、そのときは手で貼る。

意味検索では、検索欄に入れた言葉が Google に送られる。

## 設定

検索欄の右のボタンか、通知領域のメニューから開く。ショートカット、Windows の起動時に立ち上げるか、常に手前に表示するか、カーソルのある所に入れるか、いつもの肌の色、API キーを変えられる。最近使った絵文字と検索履歴もここから消せる。

API キーは Windows の資格情報マネージャーに保存する。設定で入れていなければ、環境変数 `GEMINI_API_KEY` を使う。

設定と履歴は `%APPDATA%\io.github.tokage-works.kotoemo`、ログは `%LOCALAPPDATA%\io.github.tokage-works.kotoemo\logs` にある。検索した言葉と API キーはログに書かない。これらと API キーは、アンインストールしても残る。

## 開発

`.env.example` を `.env` にコピーし、`GEMINI_API_KEY` を書いておく。

| コマンド            | 内容                                           |
| ------------------- | ---------------------------------------------- |
| `npm run dev`       | 開発用に起動する                               |
| `npm run check`     | 型、lint、テスト、clippy をまとめて確かめる    |
| `npm run check:ui`  | 画面だけを、窓の無いブラウザで確かめる         |
| `npm run check:app` | 本物のアプリを、見えないデスクトップで確かめる |
| `npm run data:eval` | 検索の質を測る                                 |

検索用のデータは [data/](data/) にある。説明文（`descriptions.json`）や、題材に似合う色（`colors.json`）は手で直せる。直した後は `npm run data:embed` でベクトルを作り直す。

仕様は [docs/spec.md](docs/spec.md)、見た目の決まりは [DESIGN.md](DESIGN.md) にある。
