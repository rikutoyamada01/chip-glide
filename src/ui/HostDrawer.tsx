import { useState } from 'react';
import type { GameState, TableSettings } from '../core/types';
import type { SessionMetrics } from '../net/iosResilience';
import { broadcastRoomCodeSonic, type SonicBand } from '../net/sonicPairing';

interface HostDrawerProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  metrics: SessionMetrics;
  audioCtx: AudioContext | null;
  onUndo: () => void;
  onAddPlayer: (name: string, stack: number) => void;
  onToggleSitOut: (playerId: string) => void;
  onRebuy: (playerId: string, amount: number) => void;
  onUpdateSettings: (patch: Partial<TableSettings>) => void;
  onStartNextHand: () => void;
  onLeaveRoom: () => void;
}

export function HostDrawer({
  open,
  onClose,
  state,
  metrics,
  audioCtx,
  onUndo,
  onAddPlayer,
  onToggleSitOut,
  onRebuy,
  onUpdateSettings,
  onStartNextHand,
  onLeaveRoom,
}: HostDrawerProps) {
  const [newPlayerName, setNewPlayerName] = useState('');
  const [sonicBand, setSonicBand] = useState<SonicBand>('chime');
  const [sonicMsg, setSonicMsg] = useState('');

  if (!open) return null;

  const handleBroadcastSonic = async () => {
    if (!audioCtx) return;
    setSonicMsg('招待音を送信中...');
    await broadcastRoomCodeSonic(audioCtx, state.roomCode, sonicBand);
    setSonicMsg(`ルーム ${state.roomCode} の招待音を送信しました`);
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer-panel"
        onClick={(e) => e.stopPropagation()}
        data-testid="host-drawer"
      >
        <header className="drawer-header">
          <div>
            <h2>卓の管理・設定</h2>
            <span className="drawer-room-tag">ROOM: {state.roomCode}</span>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="閉じる">
            ✕
          </button>
        </header>

        <div className="drawer-scroll">
          {/* Quick Host Recovery */}
          <section className="drawer-section">
            <h3>クイック操作</h3>
            <div className="drawer-btn-row">
              <button
                className="btn-warning"
                onClick={() => {
                  onUndo();
                  onClose();
                }}
                disabled={state.undoStack.length === 0}
                data-testid="btn-undo"
              >
                ↩ 1手戻す ({state.undoStack.length})
              </button>
              <button
                className="btn-secondary"
                onClick={() => {
                  onStartNextHand();
                  onClose();
                }}
              >
                次のハンドを開始
              </button>
            </div>
          </section>

          {/* Invite & Sonic Pairing */}
          <section className="drawer-section">
            <h3>招待・音波ペアリング</h3>
            <div className="sonic-box">
              <button className="btn-primary" onClick={() => void handleBroadcastSonic()}>
                招待音を鳴らす
              </button>
              <select
                value={sonicBand}
                onChange={(e) => setSonicBand(e.target.value as SonicBand)}
              >
                <option value="chime">高域チャイム</option>
                <option value="ultrasound">準超音波</option>
              </select>
            </div>
            {sonicMsg && <p className="sonic-status">{sonicMsg}</p>}
          </section>

          {/* Display & Theme Settings */}
          <section className="drawer-section">
            <h3>表示・テーマ設定</h3>
            <label className="toggle-row">
              <span>全員のスタックを常時表示</span>
              <input
                type="checkbox"
                checked={state.settings.showAllStacks}
                onChange={(e) => onUpdateSettings({ showAllStacks: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>BB換算で表示</span>
              <input
                type="checkbox"
                checked={state.settings.displayInBB}
                onChange={(e) => onUpdateSettings({ displayInBB: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>VIP演出テーマ（Vegas Gold）</span>
              <input
                type="checkbox"
                checked={state.settings.themeId === 'vegas-gold'}
                onChange={(e) =>
                  onUpdateSettings({
                    themeId: e.target.checked ? 'vegas-gold' : 'classic-green',
                  })
                }
                data-testid="toggle-vip-theme"
              />
            </label>
            <div className="field-row" style={{ marginTop: 8 }}>
              <label className="field">
                <span>SB</span>
                <input
                  type="number"
                  value={state.settings.smallBlind}
                  onChange={(e) =>
                    onUpdateSettings({ smallBlind: Math.max(1, Number(e.target.value) || 10) })
                  }
                />
              </label>
              <label className="field">
                <span>BB</span>
                <input
                  type="number"
                  value={state.settings.bigBlind}
                  onChange={(e) =>
                    onUpdateSettings({ bigBlind: Math.max(2, Number(e.target.value) || 20) })
                  }
                />
              </label>
            </div>
          </section>

          {/* Players: Late Join / Sit Out / Rebuy */}
          <section className="drawer-section">
            <h3>プレイヤー管理（途中参加・離脱・リバイ）</h3>
            <div className="add-player-row">
              <input
                placeholder="途中参加プレイヤー名"
                value={newPlayerName}
                onChange={(e) => setNewPlayerName(e.target.value)}
                maxLength={12}
              />
              <button
                className="btn-secondary"
                onClick={() => {
                  if (!newPlayerName.trim()) return;
                  onAddPlayer(newPlayerName.trim(), state.settings.initialStack);
                  setNewPlayerName('');
                }}
              >
                追加
              </button>
            </div>
            <ul className="player-manage-list">
              {state.players.map((p) => (
                <li key={p.id}>
                  <div>
                    <strong>{p.name}</strong>
                    <span className="muted">
                      {' '}
                      {p.stack.toLocaleString()} ({p.status})
                    </span>
                  </div>
                  <div className="mini-actions">
                    <button onClick={() => onRebuy(p.id, 1000)}>+1000</button>
                    <button onClick={() => onToggleSitOut(p.id)}>
                      {p.status === 'sitting_out' ? '復帰' : '離席'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {/* Telemetry & Net Metrics */}
          <section className="drawer-section">
            <h3>通信・メトリクス（軽量バッチ収集）</h3>
            <div className="metrics-grid">
              <div>
                <span>通信モード</span>
                <strong>{metrics.connectionMode}</strong>
              </div>
              <div>
                <span>Actionパケット</span>
                <strong>{metrics.lastPacketBytes || 9} bytes</strong>
              </div>
              <div>
                <span>Wake Lock</span>
                <strong>{metrics.wakeLockActive ? 'ON (保護中)' : '待機'}</strong>
              </div>
              <div>
                <span>ハンド / All-In</span>
                <strong>
                  {metrics.handsPlayed} / {metrics.allInCount}
                </strong>
              </div>
            </div>
          </section>

          <button className="btn-danger-outline" onClick={onLeaveRoom}>
            ロビーへ戻る
          </button>
        </div>
      </aside>
    </div>
  );
}
