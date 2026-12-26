import type { GameState } from '../core/types';
import type { SessionMetrics } from '../net/iosResilience';

interface DevToolsPanelProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  localPlayerId: string;
  autoOpponents: boolean;
  metrics: SessionMetrics;
  onSwitchSeat: (playerId: string) => void;
  onToggleAutoOpponents: (enabled: boolean) => void;
  onTriggerMultiAllIn: () => void;
  onAddMyStack: (amount: number) => void;
  onResetDemoTable: () => void;
  onDealNextHand: () => void;
}

export function DevToolsPanel({
  open,
  onClose,
  state,
  localPlayerId,
  autoOpponents,
  metrics,
  onSwitchSeat,
  onToggleAutoOpponents,
  onTriggerMultiAllIn,
  onAddMyStack,
  onResetDemoTable,
  onDealNextHand,
}: DevToolsPanelProps) {
  if (!open) return null;

  return (
    <div className="dev-panel" data-testid="dev-panel">
      <div className="dev-header">
        <span>DEV TOOLS (1人テストプレイ用)</span>
        <button className="btn-icon" onClick={onClose} aria-label="閉じる">
          ✕
        </button>
      </div>

      <div className="dev-body">
        <div className="dev-group">
          <div className="dev-label">操作する席を切替（他プレイヤー視点の確認）</div>
          <div className="dev-seat-row">
            {state.players.map((p) => (
              <button
                key={p.id}
                className={`dev-chip-btn ${p.id === localPlayerId ? 'active' : ''}`}
                onClick={() => onSwitchSeat(p.id)}
                data-testid={`dev-seat-${p.id}`}
              >
                {p.name}
                {state.activePlayerId === p.id ? ' *' : ''}
              </button>
            ))}
          </div>
        </div>

        <label className="dev-toggle">
          <span>他プレイヤーの自動進行（OFFで全員手動操作）</span>
          <input
            type="checkbox"
            checked={autoOpponents}
            onChange={(e) => onToggleAutoOpponents(e.target.checked)}
            data-testid="dev-toggle-auto"
          />
        </label>

        <div className="dev-group">
          <div className="dev-label">ワンタップ検証シナリオ</div>
          <div className="dev-action-grid">
            <button
              className="btn-secondary"
              onClick={onTriggerMultiAllIn}
              data-testid="dev-scenario-sidepot"
            >
              3人ALL-IN（サイドポット）
            </button>
            <button className="btn-secondary" onClick={() => onAddMyStack(2000)}>
              自分の3D塔 +2,000
            </button>
            <button className="btn-secondary" onClick={onDealNextHand}>
              強制 次ハンド開始
            </button>
            <button className="btn-secondary" onClick={onResetDemoTable}>
              全員スタック初期化
            </button>
          </div>
        </div>

        <div className="dev-stats-line tabular">
          <span>Ver:{state.stateVersion}</span>
          <span>Pots:{state.pots.length}</span>
          <span>Pkt:{metrics.lastPacketBytes || 9}B</span>
          <span>WL:{metrics.wakeLockActive ? 'ON' : 'OFF'}</span>
        </div>
      </div>
    </div>
  );
}
