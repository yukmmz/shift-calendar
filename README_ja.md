# シフトタップカレンダー

*[English](README.md) / 日本語*

**→ [アプリを開く](https://shift-calendar-tap.web.app/)**

シフトで働く人向けの、スマホ用カレンダー。1日1タップで1か月分のシフトを入れられ、予定も同じカレンダーで管理できる。

- [機能](#機能)
- [使い方](#使い方)
- [データの扱い](#データの扱い)
- [API](#api)
- [ローカルで動かす](#ローカルで動かす)
- [自分用に公開する](#自分用に公開する)
- [フォルダ構成](#フォルダ構成)
- [ライセンス](#ライセンス)

## 機能

- **1日1タップ** — シフトのボタンを押すとその日に入り、次の日へ進む。ボタンは追加・編集・並べ替え・非表示ができる。
- **1か月分をまとめて入れる** — ほかのカレンダーのスクショを端末の中だけで読み取るか、外部 AI（ChatGPT、Gemini、Claude など）の答えの JSON を取り込む。保存する前に確認して直せる。
- **割り当てとメモ** — 割り当ては1日に何個でも入れられる。メモも書ける。
- **予定** — 複数日と繰り返しに対応。色には名前を付けられる。日付だけで、時刻は無い。
- **日本の祝日** — カレンダーに表示する。
- **圏外でも使える** — つながったときに同期する。
- **バックアップと復元** — 全部を1つの JSON ファイルに保存できる。消したものは30日間ゴミ箱に残る。

## 使い方

1. スマホでアプリを開き、Google でログインする。
2. ホーム画面に追加する。Safari は「共有」→「ホーム画面に追加」、Chrome はブラウザのメニューから。
3. 「**シフト**」を押し、1日ずつシフトのボタンを押す。
4. 割り当てとメモは「**割り当て**」、予定は「**予定**」から入れる。
5. 日付を1回押すとその日の詳細、2回押すと予定の入力が開く。

使い方・色・ゴミ箱・バックアップ・フィードバック・更新履歴は ☰ のメニューにある。

## データの扱い

- データは Cloud Firestore に保存する。圏外でも使えるよう、端末にも写しを持つ。
- セキュリティルールで、ログインした本人だけが自分のデータを読み書きできる。ただし暗号化はしていないので、管理者は仕組み上見ることができる。患者さんの名前など、仕事上の秘密は書かないこと。
- 取り込むスクショは端末の中で読み取り、アプリからは送信しない。外部 AI を使う方法では、スクショを利用者が自分でその AI に渡す。
- フィードバックは「送信」を押したときだけ開発者に届く。アプリのバージョンと言語、付けた画像・動画も一緒に送る。
- 全部消すときは ☰ →「**全データの削除**」。API のトークンも失効する。

## API

AI のアシスタントやスクリプトから、自分のカレンダー（シフト、割り当て、その日のメモ、予定）を読み書きできる REST API（使わなくてもよい）。Cloudflare Workers で動き、アプリと同じデータを扱う。

トークンはアプリの ☰ →「**外部連携（API）**」で発行する。見せるもの（シフトとメモだけ／全部）と、変更もできるかを選べる。AI に渡す説明も、同じ画面でコピーできる。全文が出るのは発行したときの1回だけで、失効はいつでもできる。

```bash
API=https://<Worker の名前>.workers.dev/api/v1
TOKEN=stc_live_xxxxxxxx

curl -H "Authorization: Bearer $TOKEN" \
  "$API/shifts?from=2027-01-01&to=2027-01-31"

curl -X PUT -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"shiftTypeId":"initial-4","note":"メモ"}' \
  "$API/shifts/2027-01-10"

# 「全部」を選んだトークンが必要
curl -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"歯医者","startDate":"2027-01-12"}' \
  "$API/events"
```

- 全部の定義は `/api/v1/openapi.json` にある。
- シフトは1日1件。`version` は最後に変わった時刻から作るので、変更のたびに増えるが連番ではない。
- `note` はその日のメモ欄。シフトを消しても、メモと割り当ては残る。
- 繰り返しの予定を変える・消すときは `scope`（`this`・`following`・`all`）が要る。丸ごと消した予定は、ゴミ箱に30日残る。
- シフトと割り当てのボタン、色の設定は見るだけ。
- 上限は、1つのトークンで1分に約60回、1人で1日に読み取り1万件・書き込み2千件。
- 内容の分かる `User-Agent` を付ける。ライブラリの既定のものは、Cloudflare に止められることがある。
- 圏外のスマホで同じ日を変えていると、つながったときに API の変更を上書きすることがある。

## ローカルで動かす

```bash
npm install
npm run dev
```

URL に `?demo` を付けると、ログインせずに試せる。デモでは何も保存されず、公開版には含まれない。

```bash
# 計算部分のテスト
npm test
# セキュリティルールのテスト（Java が必要）
npm run test:rules
# API のテスト（Java が必要）
npm run test:api
npm run build
```

## 自分用に公開する

Firebase の無料の Spark プランで動く。

1. Firebase のプロジェクトを作り、ウェブアプリ・Google ログイン・Cloud Firestore を用意する。
2. `.env.example` を `.env.local` にコピーし、ウェブアプリの値を書く。
3. Google Cloud で、OAuth クライアントのリダイレクト URI に `https://<公開先のホスト>/__/auth/handler` を足す。
4. ビルドして、自分のプロジェクトへ公開する。

```bash
npm run build
npx firebase-tools@16 deploy \
  --only hosting,firestore:rules \
  --project <プロジェクト ID>
```

API も使うときは、`api/wrangler.jsonc` の `PROJECT_ID` と `APP_ORIGINS` を変える。「Cloud Datastore ユーザー」の役割を持つサービスアカウントを作り、その JSON の鍵を Cloudflare の secret に入れて公開する。この鍵は全利用者のデータを読み書きできるので、絶対にコミットしない。最後に `.env.local` の `VITE_API_URL` に Worker の場所を書き、アプリを公開し直す。

```bash
npx wrangler@4 secret put SERVICE_ACCOUNT \
  -c api/wrangler.jsonc < key.json
openssl rand -hex 32 | npx wrangler@4 secret put \
  TOKEN_KEY -c api/wrangler.jsonc
npm run deploy:api
```

共有の画面のリンクと QR コードは元のアプリを指している。`src/ui/About.tsx` の `APP_URL` と `public/qr.svg` を変える。

## フォルダ構成

```
src/
├── logic/    # 計算: 日付、繰り返し、祝日、バックアップ、スクショの読み取り
├── data/     # Firebase、圏外でも使える保存、フィードバック
└── ui/       # React の画面
api/          # REST API（Cloudflare Workers）とそのテスト
tests/        # 計算のテストと、各版のバックアップファイル
rules-tests/  # Firestore のセキュリティルールのテスト
```

React、TypeScript、Vite、vite-plugin-pwa、Firebase で作っている。

## ライセンス

MIT（[LICENSE](LICENSE)）。
