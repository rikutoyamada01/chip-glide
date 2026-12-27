# Chip Glide メトリクス・ログ規約（OBSERVABILITY.md）

本ドキュメントは **Chip Glide** における構造化ログおよびクライアントサイド・メトリクスの設計・実装・運用規則を定義します。すべてのモジュールは本規約を厳守してください。

---

## 1. 基本原則（5大ルール）

1. **プレイ体験・通信を絶対に阻害しない（Zero Hot-Path Blocking）**
   - `requestAnimationFrame` ループ内や 1 フレーム毎の物理演算（`step_physics`）内で **ログ出力・文字列生成・ネットワーク送信・ストレージ書込を行わない**。
   - パフォーマンス計測は数値アキュムレータで軽量集計し、アニメーション停止時または一定フレーム間隔（30フレーム毎）にのみサマリ反映する。
   - 外部送信（`navigator.sendBeacon`）は **ハンド終了後の待機遷移（`idle`）・試合終了（`ended`）・バックグラウンド遷移（`visibilitychange: hidden`）・離脱（`pagehide`）** のみで非同期バッチ実行する。
2. **厳格なプライバシー＆PII除外（Zero PII / Zero Secret）**
   - 以下の情報はログ・メトリクス・診断エクスポートのいずれにも **絶対に記録・送信しない**：
     - プレイヤー名（`playerName`, `name`）
     - ルームコード（`roomCode`）
     - ローカル／グローバル IP アドレス（IPv4 / IPv6）、mDNS ホスト名（`*.local`）
     - WebRTC SDP 本文（`sdp`）、ICE candidate の生アドレス
     - 認証トークン・APIキー・メールアドレス
   - すべてのメタデータは [`sanitizeMeta`](file:///home/antigravity/rikutoyamada01/chip-glide/src/observability/policy.ts) を経由し、禁止キー除去およびパターンマスクを機械的に強制する。
3. **生 `console.*` 禁止・構造化ロガー統一**
   - アプリケーションコードから直接 `console.log` / `console.warn` / `console.error` を呼び出さない。
   - 必ず [`AppLogger`](file:///home/antigravity/rikutoyamada01/chip-glide/src/observability/logger.ts) を経由し、`{ seq, ts, level, domain, event, meta }` 形式の構造化エントリとして記録する。
4. **有界メモリ＆有界ペイロード（Bounded Footprint）**
   - ログリングバッファ上限：**150 件**（古いエントリから自動破棄）。
   - テレメトリイベントキュー上限：**100 件**。
   - 1回の `sendBeacon` 送信ペイロード上限：**16 KB**。
5. **ドメイン分離（`src/core/` 純粋性の維持）**
   - `src/core/`（ポーカーエンジン本体）はロガーやメトリクスへ直接依存しない。状態遷移結果（`TransitionResult`）とエラーコード（`EngineErrorCode`）を返すのみとし、計測・ロギングは上位シェル（`App.tsx` 等）で行う。

---

## 2. ログレベル運用基準

| レベル | 用途 | 本番コンソール出力 | リングバッファ保存 |
|---|---|---|---|
| `debug` | 開発時の詳細トレース（状態バージョン遷移、パケット詳細など） | 開発ビルドのみ | 開発ビルドのみ |
| `info` | 正常なライフサイクル節目（セッション開始/終了、ハンド開始、ブラインド変更、再接続完了） | 出力しない（診断コピーで参照） | 常に保存 |
| `warn` | 回復可能な異常・拒否（不正コマンド拒否、破損パケット破棄、WakeLock拒否、音波タイムアウト、WebGLコンテキストロスト） | 出力する（匿名化済み） | 常に保存 |
| `error` | 予期しない例外・不変条件違反・WASM初期化失敗 | 出力する（匿名化済み） | 常に保存 |

### ログドメイン（`LogDomain`）
- `engine`：コマンド結果、拒否理由、不変条件検証
- `net`：P2P 接続状態、切断・再接続所要時間、パケット異常、音波ペアリング成否
- `render`：WASM 物理初期化、FPS/ステップ時間サマリ、WebGL コンテキストロスト/復帰
- `audio`：AudioContext 初期化・解除、再生失敗
- `resilience`：WakeLock 取得/解放、永続化保存/復元
- `ui`：セッション開始・退出、管理操作の主要節目

---

## 3. 必須メトリクス定義（`SessionMetrics`）

### 3.1 通信・接続・ペアリング
| メトリクス | 型 | 説明・目標 |
|---|---|---|
| `connectionMode` | `'demo' \| 'broadcast-local' \| 'webrtc-p2p'` | 現在の通信方式 |
| `pairingMethod` | `'demo' \| 'code' \| 'sonic-chime' \| 'sonic-ultrasound'` | 入室・招待方式 |
| `sonicAttempts` / `sonicSuccesses` | `number` | 音波ペアリング試行／成功回数 |
| `disconnectCount` / `reconnectCount` | `number` | 切断および自動再接続完了回数 |
| `avgReconnectMs` / `lastReconnectMs` | `number` | 自動再接続所要時間（目標 **500ms 以内**） |
| `avgRttMs` | `number` | ローリング平均 RTT（ms） |
| `lastPacketBytes` | `number` | 直近アクションパケットサイズ（目標 **9 bytes**） |
| `wakeLockActive` | `boolean` | Screen Wake Lock の稼働状態 |

### 3.2 ゲーム体験・操作健全性
| メトリクス | 型 | 説明 |
|---|---|---|
| `handsPlayed` | `number` | 1セッションあたり開始ハンド数 |
| `actionsCount` | `number` | 総アクション数 |
| `actionCounts` | `Record<ActionType, number>` | `fold / check / call / bet / raise / allin` 種別ごとの回数（比率算出用） |
| `allInCount` | `number` | オールイン回数 |
| `undoCount` | `number` | Undo（誤操作修正）回数 |
| `abortHandCount` | `number` | ハンド中止（チップ返却）回数 |
| `blindsChangeCount` | `number` | 試合中 SB/BB 変更回数 |
| `rejectedCommandCount` | `number` | エンジンに拒否された不正操作回数 |

### 3.3 パフォーマンス・安定性
| メトリクス | 型 | 説明・予算 |
|---|---|---|
| `avgFps` | `number` | 動作中フレームのみのローリング平均 FPS（静止時は 0% 稼働） |
| `avgWasmStepMs` / `maxWasmStepMs` | `number` | WASM `step_physics` 処理時間（平均／最大 ms） |
| `sampledFrames` | `number` | 計測済みアクティブフレーム数 |
| `webglContextLostCount` | `number` | WebGL コンテキストロスト発生回数 |

---

## 4. 診断エクスポート規則

- 管理ドロワーおよび開発パネルから、匿名化済みの JSON 診断レポート（`schemaVersion`, `platform`, `metrics`, `recentLogs`）をワンタップでコピーできる。
- エクスポート出力にも必ず PII サニタイズ済みデータのみを含め、実機（iOS Safari / Android Chrome）での不具合報告・チューニングにそのまま安全に共有可能とする。
