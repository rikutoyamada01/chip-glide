# Chip Glide（チップグライド）

**Three.js 3D卓 × 超軽量 C/WASM チップ物理（3.4KB） × サーバーレス P2P ポーカーチップ Web アプリ**

スマホをテーブルに平置きし、片手でリアルなトランプを持ちながら、もう片手でクレイチップを積んで奥へ滑らせる（Glide）体験を追求したポーカーチップ管理アプリです。

## 主な特徴

- **超軽量 3D ＆ 専用物理**：Three.js（単一 `InstancedMesh`・プロシージャルテクスチャ・静止時スリープのオンデマンド描画）＋ Emscripten 不要の C 言語 WASM 物理エンジン（`3.4KB`）。
- **平置き3ゾーン＆キラーUX**：
  - 仮置き（ステージング）→ **ベットライン越えで確定（Glide）** による誤爆ゼロ設計
  - マグネット・コール束、単押し/長押し積み上げ＋控えめプリセット（`Min / 1/2 / Pot / 2x`）
  - フェルト2回タップ（トントン）で **CHECK**
  - **ALL-IN**：80ms ヒットストップ＋チップ雪崩＋赤金ショックウェーブ（全端末同期）
- **完全自動のチップ管理**：BB/SB 自動進行（ヘッズアップ `BTN=SB` 準拠）、複数人オールイン時のメイン/サイドポット自動分割＆チョップ端数配分、途中参加・離席（Sit Out）・リバイ・**Undo（1手戻す）**。
- **サーバーレス通信 ＆ iOS Safari 対策**：9バイト `ActionIntent` / 6バイト `ChipHover` バイナリプロトコル、WebRTC デュアル DataChannel、FSK 音波ルームIDペアリング（高域チャイム／準超音波）、`Screen Wake Lock API`、状態永続化＆軽量メトリクス収集。

## 設計ドキュメント

- 開発指針：[GUIDELINES.md](./GUIDELINES.md)
- デザインシステム：[DESIGN.md](./DESIGN.md)
- 画面レイアウト＆キラーUX設計：[LAYOUT.md](./LAYOUT.md)

## 動作確認の方法

### 1. ローカルで今すぐ動かす
```bash
# C -> WASM コンパイラ（Ubuntu/Debian の場合は lld、macOS は Homebrew llvm）
git clone https://github.com/rikutoyamada01/chip-glide.git
cd chip-glide
npm install
npm run dev
```
ブラウザで `http://localhost:5173`（スマホから確認する場合は同一Wi-Fi上の `http://<PCのIP>:5173`）を開き、**「3Dポーカー卓を起動（デモ4人卓）」** を押すとすぐに全機能を体感できます。

### 2. 複数画面でのホスト↔ゲスト同期テスト（サーバー不要）
1. タブ1で「卓を作る」→ ルームコード（例：`A7K2`）でホスト卓を開く
2. タブ2で同じ URL を開き「参加する」→ 同じルームコードを入力
3. 9バイトのバイナリパケットでリアルタイム同期されることを確認できます

### 3. ホスティング（無料枠）
- **GitHub Pages**：`main` マージ時に `.github/workflows/deploy-pages.yml` で自動ビルド＆公開（リポジトリ Settings > Pages > Source を `GitHub Actions` に設定）
- **Firebase Hosting（Spark 無料枠）**：`npm run build && npx -y firebase-tools@latest deploy --only hosting`
