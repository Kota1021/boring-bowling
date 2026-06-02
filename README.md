# Boring Bowling

スマートフォンを**ボールを投げるように振る**ことで投球できる、ブラウザ完結のボウリングゲーム。
[curling.game.suag.site](https://curling.game.suag.site/) のボウリング版として、スマホをメインターゲットに作っています。

- 3D 表示: **Three.js**
- 物理シミュレーション: **Rapier (Rust → WebAssembly)** ※ボール／ピンの剛体運動
- 操作: ブラウザ標準の **DeviceMotion API**（加速度センサー）
- ビルド: **Vite + TypeScript**

## 遊び方

1. スマホをポートレートで持って起動する
2. 画面の「**スタート**」をタップ（iOS はセンサー権限のダイアログが出るので許可）
3. 画面下中央の **「投げる」ボタンを長押し** → 腕を後ろに引いて **前方に振る** → 振り切ったタイミングで指を離すと投球
4. スイングの **前方加速度** → 球速、**横方向の成分** → 投球コース、**手首のひねり** → カーブ（フック）

センサーが拾えない端末 (PC ブラウザなど) ではボタンの**長押し時間がパワーメーター**として働く、タップ投球フォールバックが自動で有効になります。

## 開発

```sh
npm install
npm run dev      # ローカル開発サーバー（同一 LAN からスマホでも開ける）
npm run build    # 本番ビルド
npm run preview  # ビルド済みアセットを配信
npm run typecheck
```

`vite --host` で LAN 内のスマホからアクセスできます (`http://192.168.x.x:5173/`)。

### iOS Safari でセンサーを使うには HTTPS が必要

`DeviceMotionEvent.requestPermission` は **secure context (HTTPS or localhost)** でしか動きません。LAN 経由でスマホで試すときは以下のいずれかが必要です。

- `localhost` でビルド済みプレビューを使い、Mac/PC とスマホを USB テザリングで接続する
- Cloudflare Tunnel / ngrok など HTTPS トンネルを噛ませる
- `@vitejs/plugin-basic-ssl` を導入して `vite --host --https` で自己署名証明書を使う (`vite.config.ts` を編集)

## GitHub Pages にデプロイ

`.github/workflows/deploy.yml` を入れてあるので、`main` に push するだけで自動デプロイされます。

1. GitHub でリポジトリを作って push:
   ```sh
   gh repo create boring-bowling --public --source=. --remote=origin --push
   # または手動: git remote add origin git@github.com:USER/boring-bowling.git && git push -u origin main
   ```
2. リポジトリ設定 → **Settings → Pages → Build and deployment → Source** を **"GitHub Actions"** にする（初回のみ）
3. push すると Actions が走り、`https://<user>.github.io/boring-bowling/` で公開されます

`vite.config.ts` の `base: './'` で相対パス出力にしているのでサブディレクトリでもそのまま動きます。GitHub Pages は HTTPS なので、iOS Safari の DeviceMotion 権限ダイアログもちゃんと出ます。

カスタムドメインを使う場合は `public/CNAME` にドメイン名を 1 行で書いて push してください。

## アーキテクチャ

```
DeviceMotion ──▶ ThrowDetector ──▶ throwToLaunch ──▶ BowlingPhysics (Rapier) ──▶ BowlingScene (Three.js)
                                                              │
                                                              ▼
                                                   Game (フレーム/スコア) ──▶ UI (HUD・トースト)
```

| モジュール | 役割 |
|---|---|
| `src/main.ts` | エントリ。フェーズ管理 (`idle → arming → rolling → counting`) と各モジュールの結線 |
| `src/physics.ts` | Rapier WASM 物理。レーン／ガーター／ピン×10／ボールの剛体定義、ステップ、ピン倒れ判定 |
| `src/scene.ts` | Three.js シーン。レーン・ピン (LatheGeometry)・ボール・照明・カメラ。物理ボディから位置同期 |
| `src/motion.ts` | DeviceMotion を受け取って前方加速度を積分。スイング速度・横成分・スピンを抽出 |
| `src/game.ts` | 10 フレームのボウリングスコア計算。ストライク／スペアのボーナス処理 |
| `src/ui.ts` | DOM バインディング (スコアボード／トースト／投球ボタン) |

座標系: `+Z` がレーン奥（ピン方向）／`+X` が右／`+Y` が上。長さの単位はメートル。ファウルラインを `z = 0`、ヘッドピンを `z = 18.288 m` (60 ft) に置いています。

## WebAssembly の使いどころ

ピン同士の連鎖衝突は剛体本数 (10 ピン + ボール) × CCD ありで Rapier の Rust 実装の方が JS 実装より安定かつ高速。`@dimforge/rapier3d-compat` を使い、WASM をパッケージに内包する形で配信しています (ロード後に `RAPIER.init()` を await)。

ビルド時に `three` と `@dimforge/rapier3d-compat` は別チャンクに分割してキャッシュ効率を上げています (`vite.config.ts`)。

## 既知の制限

- iOS は HTTPS 必須 (上述)
- Android Chrome の一部 / Firefox では `DeviceMotionEvent.acceleration` が `null` の端末があり、その場合は重力込み加速度から推定する経路にフォールバックします
- 物理は厳密ではなく、ピンアクションは現実のボウリングよりやや軽め
