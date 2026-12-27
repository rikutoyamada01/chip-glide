# Chip Glide 開発指針（GUIDELINES）

本ドキュメントは **Chip Glide** の設計・実装・運用における判断基準（灯台）を定義します。実装に迷った場合は常に本指針に立ち返ってください。

---

## 1. プロダクト哲学（コア・プリンシプル）

1. **管理ツールではなく「触り心地とポーカーの熱狂」を届ける**
   - チップ計算は裏側で100%正確に自動化し、プレイヤーには「クレイチップを積み、滑らせ（Glide）、オールインで押し出す快感」に集中させる。
2. **テンポ最優先（遅さは罪）**
   - 通常アクションの演出は **0.2〜0.35秒** 以内に収める。
   - オールイン等の派手な演出中でも、次のプレイヤーの入力をブロックしない（演出の裏で入力を受け付ける）。
3. **「ギュッとしてパッと解消」のリズム設計**
   - レイズの積み上げやオールインの長押しチャージで緊張感を溜め、解放の瞬間にヒットストップ・音・衝撃波で一気に解放する。
4. **パラメータを外に出す**
   - 摩擦係数・初速・ヒットストップ長・音量カーブなどの手触り数値はコードに直書きせず、定数テーブル／設定オブジェクトとして分離し、即座にチューニングできるようにする。

---

## 2. ホスティング・インフラ・メトリクス選定指針

Chip Glide は **完全静的SPA（Vite + React + Three.js + C/WASM）** であり、ゲーム進行自体はホスト権威型の P2P（WebRTC DataChannel）で行うため、サーバー負荷は極小です。

### 2.1 ホスティング比較と採用方針

| 候補 | 無料枠 | 特徴・メトリクス連携 | Chip Glide での位置づけ |
|---|---|---|---|
| **Firebase Hosting（Classic）** | **Sparkプラン完全無料**<br>(10GB/月転送・SSL標準) | **Firebase Analytics（GA4）** と **Firebase Realtime Database（Spark無料枠）** が同一プロジェクトで統合可能。RTDBをWebRTC初回シグナリング（数KB/回）に流用できる。 | **第1候補（推奨）**。<br>※`Firebase App Hosting` は SSR（Next.js等）向けかつ Blaze（従量課金）必須のため不採用。 |
| **Cloudflare Pages** | **完全無料**<br>(帯域無制限・商用可) | **Cloudflare Web Analytics** / **Workers + Analytics Engine**（1日10万req無料）と高速連携。エッジ配信が極めて高速。 | **第2候補（代替・スケール時）**。<br>転送量がSpark枠を超えた場合の最有力移行先。 |
| **GitHub Pages** | **完全無料** | `dist/` をそのまま公開可能で最も手軽。ただしシグナリング・カスタムメトリクス受信は外部サービス併用が必要。 | **第3候補（検証・デモ公開用）**。<br>`vite.config.ts` の `base: './'` により設定変更なしで即対応可能。 |

### 2.2 メトリクス・ログ収集指針（詳細規約：[OBSERVABILITY.md](./OBSERVABILITY.md)）
- **プレイ中の通信・描画を絶対に邪魔しない**：ホットパス（`requestAnimationFrame` 内）でのログ出力や通信を禁止。メモリ上の有界リングバッファ（ログ最大150件・イベント最大100件）に集計し、**ハンド終了（`idle`）・試合終了（`ended`）・裏回り（`visibilitychange: hidden`）・離脱（`pagehide`）** 時に `navigator.sendBeacon()`（1回16KB上限）で非同期バッチ送信する。
- **生 `console.*` の禁止**：アプリコードからの直接出力を禁止し、必ず構造化ロガー（`src/observability/logger.ts`）を経由する。`src/core/` はロガーに依存しない純粋層を維持する。
- **必須計測項目（プロダクト改善の生命線）**：
  - 接続・ペアリング：接続方式（`demo` / `broadcast-local` / `webrtc-p2p`）、ペアリング方式（コード / 音波チャイム / 準超音波）、音波ペアリング試行・成功数
  - OS別通信品質（`ios` / `android` / `desktop`）：切断回数、自動再接続所要時間（目標 0.5秒以内）、ローリング平均RTT、アクションパケットサイズ（9B目標）
  - ゲーム体験：ハンド数、アクション種別別カウント（`fold/check/call/bet/raise/allin`）、オールイン回数、Undo回数、ハンド中止回数、SB/BB変更回数、不正コマンド拒否回数
  - パフォーマンス：平均FPS（動作中フレームのみ）、WASMステップ処理時間（平均・最大ms）、WebGLコンテキストロスト発生回数
- **プライバシー（機械的強制）**：プレイヤー名・ルームコード・ローカル/グローバルIP・mDNS `.local`・SDP・トークン等の PII/機密情報は [`sanitizeMeta`](file:///home/antigravity/rikutoyamada01/chip-glide/src/observability/policy.ts) で必ず除去・マスクし、一切送信・保存しない。

---

## 3. アーキテクチャ＆パフォーマンス規約

### 3.1 4層分離アーキテクチャ
1. **Poker Core Engine (`src/core/`)**：DOM・Three.js・WebRTCに一切依存しない純粋TypeScript。サイドポット分割、BB/SB・ヘッズアップ、途中参加/離脱、Undoを**Vitestで網羅テスト**する。
2. **C/WASM Chip Physics (`wasm/chip_physics.c`)**：`clang --target=wasm32 -O3 -nostdlib` でビルドするスタンドアロンWASM（目標 **20KB以下**）。共有メモリ（`Float32Array`）経由でゼロコピー連携。
3. **3D Table & Theme Renderer (`src/render/`)**：Three.js 最小構成＋`InstancedMesh`（全チップを1ドローコール描画）。ロジック層から完全に分離し、将来のVIP卓・課金演出を差し替え可能にする。
4. **P2P Sync & Pairing (`src/net/`)**：ホスト権威型スターP2P。バイナリパケット（アクションパケット **9バイト目標**）、Reliable/Unreliable デュアルDataChannel、音波/QR/コード接続。

### 3.2 パフォーマンス＆バッテリー予算
- **静止時 GPU/CPU 稼働率 0%**：チップが静止したら `requestAnimationFrame` を完全停止する**オンデマンド描画**を厳守。
- **テクスチャはプロシージャル生成**：外部画像・重いGLBモデルを極力持たず、`CanvasTexture` で起動時に生成する。
- **DPRクランプ**：`renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))` を徹底（iPhone 3x描画による発熱防止）。
- **初回ロード目標**：JS + WASM 合計 gzip **250KB以下**。

---

## 4. iOS Safari 絶対厳守ルール

1. **切断前提の設計**：画面スリープや裏回りでWebRTCは必ず切れる前提とし、`Screen Wake Lock API`（`visibilitychange` 復帰時再取得）＋ **0.5秒自動再接続＆スナップショット復元**を必須とする。
2. **ホスト状態の二重保護**：ホストのゲーム状態は毎ハンド `IndexedDB` に永続化し、全ゲスト端末にも最新スナップショットをミラー保持する。
3. **AudioContextの初回タップ解除**：最初のユーザー操作（「卓を作る」「着席する」）内で `AudioContext.resume()` と `wakeLock.request()` を必ず同時に実行する。
4. **Vibration API 非対応への対処**：iOS Safariは `navigator.vibrate()` 非対応のため、Androidは振動＋音、iOSは**アタック強めの音＋視覚（ヒットストップ・微振動）による疑似触覚**で同等以上の手触りを保証する。
5. **WebGLコンテキストロスト対策**：`webglcontextlost` / `webglcontextrestored` イベントを必ずハンドリングし、バックグラウンド復帰後に画面が真っ黒にならないようにする。
6. **音波ペアリングの現実解**：iOSでは超音波帯域（15〜20kHz）が減衰しやすいため、デフォルトは「心地よい高域チャイム音（ルームID 4〜6バイトのみ）」とし、超音波はオプション扱い＋QR/コードの3段構えを必須とする。

---

## 5. 開発・テスト・デプロイ規約

- **ビルドコマンド**：
  - WASM単体ビルド：`npm run build:wasm`
  - 型チェック：`npm run typecheck`
  - ユニットテスト：`npm test`
  - 本番ビルド：`npm run build`（`dist/` 生成）
- **セキュリティ**：シークレットや `FIREBASE_TOKEN` をリポジトリやセットアップスクリプトに絶対に直書きしない。Firebase CLIは `--non-interactive` を徹底する。

---

## 6. 検証可能ロジック設計・監査判断基準（Core Architecture Criteria）

Main マージ前および今後の機能拡張において、ロジック層の品質を以下の **6つの判断基準** で判定します。

1. **単一コマンド Reducer と完全決定論（Pure Command-Driven FSM）**
   - すべてのゲーム状態遷移は単一の純粋関数 `reduceGame(state, command, ctx)` を経由する。
   - `src/core/` 内での `Date.now()`・`Math.random()`・DOM/WebRTC/Three.js 依存を禁止する（時刻・連番は `ReducerContext` から注入）。
   - 不正な操作を黙殺せず、型付き `EngineError` を含む判別共用体 `TransitionResult`（`ok: true | false`）を返す。
2. **数学的不変条件（Domain Invariants）の常時保証**
   - `validateGameInvariants(state)` を定義し、全コマンド・全テスト・ランダムファズ検証で違反ゼロを保証する：
     - **チップ保存則**：$\sum(\text{stack} + \text{totalContributed}) = \sum \text{totalBuyIn}$
     - **非負整数制約**：`stack`, `bet`, `totalContributed`, `smallBlind`, `bigBlind` はすべて非負の有限整数かつ `bet <= totalContributed`
     - **ポット整合性**：進行中ハンドでは $\sum \text{pots} = \sum \text{totalContributed}$、待機/終了時はポット空かつ全員 `bet = 0, totalContributed = 0`
     - **獲得資格制約**：サイドポットの `eligiblePlayerIds` は `active` / `allin` のみ（`folded` / `sitting_out` / `waiting_next_hand` を絶対に含めない）
     - **手番整合性**：ベッティングストリート中のみ `activePlayerId !== null` かつ対象は `status === 'active'`
     - **ブラインド制約**：`1 <= smallBlind <= bigBlind`
3. **厳密なノーリミット・ホールデム規約**
   - 非オールインのレイズが最小レイズ額未満なら拒否する。
   - 最小レイズ未満のショートオールインは `currentBet` を更新するが `minRaiseDelta` を更新せず、既に同ストリートでアクション済みのプレイヤーにはレイズ権を再開放しない（コール／フォールドのみ許可）。
   - ヘッズアップ（2人卓）は BTN = SB（プリフロップ先手・ポストフロップ後手）を厳守する。
4. **試合中 SB/BB 変更・Undo・ハンド中止・ゲーム終了（精算）の安全性**
   - **SB/BB 変更**：試合中いつでも変更可能。ハンド進行中は原則「次ハンド予約（`pendingBlinds`）」として安全に反映し、必要に応じて即時反映も選択可能にする（入力途中の値リセットや `SB > BB` を防止）。
   - **1手戻す（Undo）**：管理ドロワー表示中はデモAIタイマーを一時停止し、状態巻き戻し時に3Dテーブルのチップ表示も完全再同期する。
   - **ハンド中止（`ABORT_HAND`）**：進行中ハンドの投入チップを全員へ返却して待機状態へ戻す（進行中にチップを消失させる強制次ハンド開始を禁止）。
   - **ゲーム終了（`END_GAME`）**：進行中チップを返却したうえで終了状態（`ended`）へ遷移し、収支・精算ガイドを表示。ロビー退出時は永続ストレージ・WakeLock・通信・UI状態を完全クリーンアップする。
5. **ホスト権威・境界制御・クラッシュ耐性**
   - ゲスト端末にはホスト専用の卓操作（Undo / SB・BB変更 / リバイ / 離席 / 終了）を許可しない。
   - `actionLog` / `handHistory` は上限件数で有界化し、スナップショットフレーム長は 32bit 化、全 `JSON.parse` に例外・バージョン単調性ガードを入れる。
6. **UI/3D 操作到達性**
   - ショーダウンや終了オーバーレイ表示中でもハンバーガーメニュー（`≡`）へ常にアクセス可能にする。

