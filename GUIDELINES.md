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

### 2.2 メトリクス・ログ収集指針
- **プレイ中の通信を絶対に邪魔しない**：クライアント側でメモリ／`IndexedDB` に軽量イベントをバッファリングし、ハンド終了の合間やセッション離脱時に `navigator.sendBeacon()` で非同期バッチ送信する。
- **必須計測項目（プロダクト改善の生命線）**：
  - 接続方式（LAN直結 mDNS / STUN / 音波ペアリング成否 / QR）
  - iOS / Android OS別：切断回数、自動再接続所要時間（目標 0.5秒以内）、平均RTT
  - ゲーム体験：1セッションあたりのハンド数、アクション種別比率、オールイン回数、Undo（誤操作修正）回数
  - パフォーマンス：平均FPS（動作中のみ）、WASMステップ処理時間、WebGLコンテキストロスト発生率
- **プライバシー**：個人を特定する情報（PII）やローカルIPアドレスは一切送信・保存しない。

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
