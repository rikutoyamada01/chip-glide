import { useEffect, useRef, useState } from 'react';
import { BLIND_PRESETS, getTotalPot, validateBlinds } from '../core/pokerEngine';
import { formatStatusJa } from '../core/playerStats';
import type { GameCommand, GameState, TransitionResult } from '../core/types';
import type { SessionMetrics } from '../observability';
import { broadcastRoomCodeSonic, type SonicBand } from '../net/sonicPairing';

export type DrawerSectionFocus = 'top' | 'blinds';

interface HostDrawerProps {
  open: boolean;
  focusSection: DrawerSectionFocus;
  onClose: () => void;
  state: GameState;
  sessionMode: 'demo' | 'host' | 'guest';
  localPlayerId: string;
  autoOpponents: boolean;
  metrics: SessionMetrics;
  audioCtx: AudioContext | null;
  onDispatch: (
    command: GameCommand,
    opts?: { allowGuestLocalSettings?: boolean }
  ) => TransitionResult | null;
  onSonicPairingResult?: (band: SonicBand, success: boolean) => void;
  onBuildDiagnosticJson?: () => string;
  onLeaveRoom: () => void;
}

function formatStreetJa(street: GameState['street']): string {
  switch (street) {
    case 'idle':
      return 'ハンド待機中';
    case 'preflop':
      return 'PREFLOP';
    case 'flop':
      return 'FLOP';
    case 'turn':
      return 'TURN';
    case 'river':
      return 'RIVER';
    case 'showdown':
      return 'SHOWDOWN';
    case 'ended':
      return '試合終了';
  }
}

export function HostDrawer({
  open,
  focusSection,
  onClose,
  state,
  sessionMode,
  localPlayerId,
  autoOpponents,
  metrics,
  audioCtx,
  onDispatch,
  onSonicPairingResult,
  onBuildDiagnosticJson,
  onLeaveRoom,
}: HostDrawerProps) {
  const isHostAuthority = sessionMode === 'demo' || sessionMode === 'host';
  const isMidHand = state.street !== 'idle' && state.street !== 'ended';

  const [newPlayerName, setNewPlayerName] = useState('');
  const [newPlayerStack, setNewPlayerStack] = useState(String(state.settings.initialStack));
  const [sbDraft, setSbDraft] = useState(
    String(state.pendingBlinds?.smallBlind ?? state.settings.smallBlind)
  );
  const [bbDraft, setBbDraft] = useState(
    String(state.pendingBlinds?.bigBlind ?? state.settings.bigBlind)
  );
  const [sonicBand, setSonicBand] = useState<SonicBand>('chime');
  const [sonicMsg, setSonicMsg] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmEndGame, setConfirmEndGame] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const blindsSectionRef = useRef<HTMLElement | null>(null);

  // Reset transient feedback/confirmations only when the drawer opens
  useEffect(() => {
    if (!open) return;
    setConfirmEndGame(false);
    setConfirmLeave(false);
    setFeedback(null);
  }, [open]);

  // Sync draft fields whenever drawer opens or active/pending blinds change externally
  useEffect(() => {
    if (!open) return;
    setSbDraft(String(state.pendingBlinds?.smallBlind ?? state.settings.smallBlind));
    setBbDraft(String(state.pendingBlinds?.bigBlind ?? state.settings.bigBlind));
    setNewPlayerStack(String(state.settings.initialStack));
  }, [
    open,
    state.settings.smallBlind,
    state.settings.bigBlind,
    state.pendingBlinds?.smallBlind,
    state.pendingBlinds?.bigBlind,
    state.settings.initialStack,
  ]);

  // Focus blinds section when opened from top strip SB/BB pill
  useEffect(() => {
    if (open && focusSection === 'blinds') {
      window.setTimeout(() => {
        blindsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  }, [open, focusSection]);

  if (!open) return null;

  const activePlayerName = state.activePlayerId
    ? state.players.find((p) => p.id === state.activePlayerId)?.name ?? '—'
    : '—';
  const totalPot = getTotalPot(state);

  const parsedSB = Number(sbDraft.trim());
  const parsedBB = Number(bbDraft.trim());
  const blindsError =
    sbDraft.trim() === '' || bbDraft.trim() === ''
      ? 'SBとBBを入力してください'
      : validateBlinds(parsedSB, parsedBB);

  const runHostCommand = (
    cmd: GameCommand,
    successText?: string,
    closeAfter = false
  ): boolean => {
    const res = onDispatch(cmd);
    if (!res) return false;
    if (!res.ok) {
      setFeedback({ kind: 'err', text: res.error.message });
      return false;
    }
    if (successText) {
      setFeedback({ kind: 'ok', text: successText });
    }
    if (closeAfter) {
      onClose();
    }
    return true;
  };

  const handleBroadcastSonic = async () => {
    if (!audioCtx) {
      onSonicPairingResult?.(sonicBand, false);
      setSonicMsg('音声システムが未初期化です。画面を一度タップしてから再試行してください。');
      return;
    }
    try {
      setSonicMsg('招待音を送信中...');
      await broadcastRoomCodeSonic(audioCtx, state.roomCode, sonicBand);
      onSonicPairingResult?.(sonicBand, true);
      setSonicMsg(`ルーム ${state.roomCode} の招待音を送信しました`);
    } catch {
      onSonicPairingResult?.(sonicBand, false);
      setSonicMsg('招待音の送信に失敗しました（ルームコードを手動共有してください）');
    }
  };

  const handleCopyDiagnostics = async () => {
    if (!onBuildDiagnosticJson) return;
    try {
      await navigator.clipboard.writeText(onBuildDiagnosticJson());
      setFeedback({ kind: 'ok', text: '診断ログ（匿名・PII除外済み）をコピーしました' });
    } catch {
      setFeedback({ kind: 'err', text: 'クリップボードへのコピーに失敗しました' });
    }
  };

  const handleApplyBlinds = (applyImmediately: boolean) => {
    if (blindsError) {
      setFeedback({ kind: 'err', text: blindsError });
      return;
    }
    const label = `SB ${parsedSB} / BB ${parsedBB}`;
    const msg =
      !isMidHand || applyImmediately
        ? `ブラインドを ${label} に変更しました`
        : `次のハンドから ${label} を適用するよう予約しました`;
    runHostCommand(
      {
        type: 'UPDATE_BLINDS',
        smallBlind: parsedSB,
        bigBlind: parsedBB,
        applyImmediately,
      },
      msg
    );
  };

  const handleUndoStep = () => {
    const res = onDispatch({ type: 'UNDO', steps: 1 });
    if (!res) return;
    if (!res.ok) {
      setFeedback({ kind: 'err', text: res.error.message });
      return;
    }
    const actor = res.state.activePlayerId
      ? res.state.players.find((p) => p.id === res.state.activePlayerId)?.name
      : null;
    setFeedback({
      kind: 'ok',
      text: `1手戻しました（#${res.state.handNumber} ${formatStreetJa(res.state.street)}${
        actor ? ` · 手番: ${actor}` : ''
      }）`,
    });
  };

  const handleUndoToMyTurn = () => {
    const res = onDispatch({ type: 'UNDO_TO_PLAYER_TURN', playerId: localPlayerId });
    if (!res) return;
    if (!res.ok) {
      setFeedback({ kind: 'err', text: res.error.message });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: `直前の操作位置へ戻しました（#${res.state.handNumber} ${formatStreetJa(res.state.street)}）`,
    });
    onClose();
  };

  const hasLocalTurnInHistory = state.undoStack.some(
    (snap) => snap.activePlayerId === localPlayerId || snap.street === 'idle'
  );

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="卓の管理・設定"
        onClick={(e) => e.stopPropagation()}
        data-testid="host-drawer"
      >
        <header className="drawer-header">
          <div>
            <h2>卓の管理・設定</h2>
            <div className="drawer-meta-row">
              <span className="drawer-room-tag">ROOM: {state.roomCode}</span>
              <span className="drawer-role-tag">
                {sessionMode === 'demo' ? 'DEMO' : sessionMode === 'host' ? 'HOST' : 'GUEST'}
              </span>
            </div>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="閉じる">
            ✕
          </button>
        </header>

        {/* Live Table Status Strip (verifiable feedback for every drawer action) */}
        <div className="drawer-status-bar tabular" data-testid="drawer-status-bar">
          <div>
            <span>進行</span>
            <strong>
              #{state.handNumber} · {formatStreetJa(state.street)}
            </strong>
          </div>
          <div>
            <span>手番 / POT</span>
            <strong>
              {activePlayerName} / {totalPot.toLocaleString()}
            </strong>
          </div>
          <div>
            <span>現在 SB/BB</span>
            <strong>
              {state.settings.smallBlind} / {state.settings.bigBlind}
              {state.pendingBlinds
                ? ` → ${state.pendingBlinds.smallBlind}/${state.pendingBlinds.bigBlind}`
                : ''}
            </strong>
          </div>
        </div>

        {feedback && (
          <div
            className={`drawer-feedback ${feedback.kind === 'err' ? 'is-error' : 'is-ok'}`}
            data-testid="drawer-feedback"
          >
            {feedback.text}
          </div>
        )}

        <div className="drawer-scroll">
          {/* 1. Host Game Flow & Undo Controls */}
          {isHostAuthority ? (
            <section className="drawer-section">
              <h3>ゲーム進行・やり直し</h3>

              <div className="drawer-btn-row">
                <button
                  className="btn-warning"
                  onClick={handleUndoStep}
                  disabled={state.undoStack.length === 0}
                  data-testid="btn-undo"
                >
                  1手戻す ({state.undoStack.length})
                </button>

                {state.street === 'idle' && (
                  <button
                    className="btn-primary"
                    onClick={() =>
                      runHostCommand({ type: 'START_HAND' }, '新しいハンドを開始しました', true)
                    }
                    data-testid="btn-drawer-start-hand"
                  >
                    次のハンドを開始
                  </button>
                )}

                {isMidHand && (
                  <button
                    className="btn-secondary"
                    onClick={() =>
                      runHostCommand(
                        { type: 'ABORT_HAND' },
                        'ハンドを中止し、投入チップを全員へ返却しました'
                      )
                    }
                    data-testid="btn-abort-hand"
                  >
                    ハンド中止（返却）
                  </button>
                )}

                {state.street === 'ended' && (
                  <button
                    className="btn-primary"
                    onClick={() =>
                      runHostCommand({ type: 'REOPEN_GAME' }, '試合を再開しました', true)
                    }
                    data-testid="btn-reopen-game"
                  >
                    試合を再開する
                  </button>
                )}
              </div>

              {sessionMode === 'demo' && autoOpponents && hasLocalTurnInHistory && (
                <button
                  className="btn-secondary drawer-full-btn"
                  onClick={handleUndoToMyTurn}
                  disabled={state.undoStack.length === 0}
                  data-testid="btn-undo-to-turn"
                >
                  自分の直前の手番まで戻す
                </button>
              )}

              {sessionMode === 'demo' && autoOpponents && (
                <p className="drawer-hint">
                  ※ 管理メニュー表示中はAI自動進行を一時停止しています。
                </p>
              )}

              {/* End Game -> Settlement flow */}
              {state.street !== 'ended' && (
                <div className="drawer-end-game-box">
                  {!confirmEndGame ? (
                    <button
                      className="btn-danger-outline"
                      onClick={() => setConfirmEndGame(true)}
                      data-testid="btn-end-game"
                    >
                      ゲームを終了して精算する
                    </button>
                  ) : (
                    <div className="drawer-confirm-box" data-testid="confirm-end-game-box">
                      <p className="drawer-confirm-text">
                        試合を終了して精算表を表示しますか？
                        {isMidHand ? '（進行中ポットのチップは全員へ自動返却されます）' : ''}
                      </p>
                      <div className="drawer-btn-row">
                        <button
                          className="btn-secondary"
                          onClick={() => setConfirmEndGame(false)}
                        >
                          キャンセル
                        </button>
                        <button
                          className="btn-danger-solid"
                          onClick={() => {
                            setConfirmEndGame(false);
                            runHostCommand({ type: 'END_GAME' }, undefined, true);
                          }}
                          data-testid="btn-confirm-end-game"
                        >
                          終了して精算表示
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : (
            <section className="drawer-section">
              <h3>ゲスト端末モード</h3>
              <p className="drawer-hint">
                進行管理・SB/BB変更・Undo・リバイはホスト端末から操作します。ここでは表示設定のみ変更できます。
              </p>
            </section>
          )}

          {/* 2. Mid-Game Blinds (SB/BB) Editor (Host/Demo only) */}
          {isHostAuthority && (
            <section
              className="drawer-section"
              ref={blindsSectionRef}
              data-testid="blinds-section"
            >
              <h3>ブラインド設定（SB / BB・試合中変更可）</h3>

              {state.pendingBlinds && (
                <div className="pending-blinds-banner" data-testid="pending-blinds-banner">
                  <span className="tabular">
                    次ハンド予約: SB {state.pendingBlinds.smallBlind} / BB{' '}
                    {state.pendingBlinds.bigBlind}
                  </span>
                  <button
                    className="btn-ghost-sm"
                    onClick={() =>
                      runHostCommand(
                        { type: 'CANCEL_PENDING_BLINDS' },
                        'ブラインド変更の予約を取り消しました'
                      )
                    }
                    data-testid="btn-cancel-pending-blinds"
                  >
                    取消
                  </button>
                </div>
              )}

              <div className="blind-presets-grid">
                {BLIND_PRESETS.map((preset) => {
                  const selected =
                    parsedSB === preset.smallBlind && parsedBB === preset.bigBlind;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`blind-preset-btn tabular ${selected ? 'active' : ''}`}
                      onClick={() => {
                        setSbDraft(String(preset.smallBlind));
                        setBbDraft(String(preset.bigBlind));
                      }}
                      data-testid={`preset-blind-${preset.smallBlind}-${preset.bigBlind}`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="field-row" style={{ marginTop: 8 }}>
                <label className="field">
                  <span>SB（スモール）</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={sbDraft}
                    onChange={(e) => setSbDraft(e.target.value)}
                    data-testid="input-sb"
                  />
                </label>
                <label className="field">
                  <span>BB（ビッグ）</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={bbDraft}
                    onChange={(e) => setBbDraft(e.target.value)}
                    data-testid="input-bb"
                  />
                </label>
              </div>

              {blindsError && (
                <p className="field-error" data-testid="blinds-error">
                  {blindsError}
                </p>
              )}

              {!isMidHand ? (
                <button
                  className="btn-primary drawer-full-btn"
                  style={{ marginTop: 8 }}
                  disabled={Boolean(blindsError)}
                  onClick={() => handleApplyBlinds(true)}
                  data-testid="btn-apply-blinds"
                >
                  SB {sbDraft || '—'} / BB {bbDraft || '—'} を適用
                </button>
              ) : (
                <div className="drawer-btn-row" style={{ marginTop: 8 }}>
                  <button
                    className="btn-primary"
                    disabled={Boolean(blindsError)}
                    onClick={() => handleApplyBlinds(false)}
                    data-testid="btn-apply-blinds-next"
                  >
                    次ハンドから適用
                  </button>
                  <button
                    className="btn-secondary"
                    disabled={Boolean(blindsError)}
                    onClick={() => handleApplyBlinds(true)}
                    data-testid="btn-apply-blinds-now"
                  >
                    今すぐ反映
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 3. Display & Theme Settings (Available for both Host & Guest) */}
          <section className="drawer-section">
            <h3>表示・テーマ設定</h3>
            <label className="toggle-row">
              <span>全員のスタックを常時表示</span>
              <input
                type="checkbox"
                checked={state.settings.showAllStacks}
                onChange={(e) =>
                  onDispatch(
                    { type: 'UPDATE_SETTINGS', patch: { showAllStacks: e.target.checked } },
                    { allowGuestLocalSettings: true }
                  )
                }
              />
            </label>
            <label className="toggle-row">
              <span>BB換算で表示</span>
              <input
                type="checkbox"
                checked={state.settings.displayInBB}
                onChange={(e) =>
                  onDispatch(
                    { type: 'UPDATE_SETTINGS', patch: { displayInBB: e.target.checked } },
                    { allowGuestLocalSettings: true }
                  )
                }
              />
            </label>
            <label className="toggle-row">
              <span>VIP演出テーマ（Vegas Gold）</span>
              <input
                type="checkbox"
                checked={state.settings.themeId === 'vegas-gold'}
                onChange={(e) =>
                  onDispatch(
                    {
                      type: 'UPDATE_SETTINGS',
                      patch: {
                        themeId: e.target.checked ? 'vegas-gold' : 'classic-green',
                      },
                    },
                    { allowGuestLocalSettings: true }
                  )
                }
                data-testid="toggle-vip-theme"
              />
            </label>
          </section>

          {/* 4. Players: Late Join / Sit Out / Rebuy / Cash-Out (Host/Demo only) */}
          {isHostAuthority && (
            <section className="drawer-section">
              <h3>プレイヤー管理（途中参加・リバイ・離席）</h3>
              <div className="add-player-row">
                <input
                  placeholder="途中参加名"
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  maxLength={12}
                  data-testid="input-new-player-name"
                />
                <input
                  type="number"
                  inputMode="numeric"
                  className="add-player-stack-input tabular"
                  value={newPlayerStack}
                  onChange={(e) => setNewPlayerStack(e.target.value)}
                  aria-label="初期スタック"
                  min={1}
                />
                <button
                  className="btn-secondary"
                  onClick={() => {
                    const trimmed = newPlayerName.trim();
                    const stackVal = Math.floor(
                      Number(newPlayerStack) || state.settings.initialStack
                    );
                    if (!trimmed) {
                      setFeedback({ kind: 'err', text: 'プレイヤー名を入力してください' });
                      return;
                    }
                    const ok = runHostCommand(
                      {
                        type: 'ADD_PLAYER',
                        id: `p-${Date.now()}-${state.players.length}`,
                        name: trimmed,
                        stack: stackVal,
                      },
                      `${trimmed} を追加しました`
                    );
                    if (ok) setNewPlayerName('');
                  }}
                  data-testid="btn-add-player"
                >
                  追加
                </button>
              </div>
              <ul className="player-manage-list">
                {state.players.map((p) => {
                  const rebuyStep = Math.max(100, state.settings.bigBlind * 50);
                  const canRemove =
                    state.players.length > 2 &&
                    p.totalContributed === 0 &&
                    (state.street === 'idle' ||
                      p.status === 'sitting_out' ||
                      p.status === 'waiting_next_hand');
                  return (
                    <li key={p.id}>
                      <div className="player-manage-info">
                        <strong>{p.name}</strong>
                        <span className="muted tabular">
                          {p.stack.toLocaleString()} · {formatStatusJa(p.status)}
                        </span>
                      </div>
                      <div className="mini-actions">
                        <button
                          onClick={() =>
                            runHostCommand(
                              { type: 'REBUY_PLAYER', playerId: p.id, amount: rebuyStep },
                              `${p.name} に +${rebuyStep.toLocaleString()} リバイしました`
                            )
                          }
                          data-testid={`btn-rebuy-${p.id}`}
                        >
                          +{rebuyStep.toLocaleString()}
                        </button>
                        <button
                          onClick={() =>
                            runHostCommand(
                              { type: 'TOGGLE_SIT_OUT', playerId: p.id },
                              p.status === 'sitting_out'
                                ? `${p.name} を復帰させました`
                                : `${p.name} を離席にしました`
                            )
                          }
                          disabled={
                            state.street === 'ended' ||
                            (p.status === 'allin' && state.street !== 'idle')
                          }
                          data-testid={`btn-sitout-${p.id}`}
                        >
                          {p.status === 'sitting_out' ? '復帰' : '離席'}
                        </button>
                        {canRemove && (
                          <button
                            className="mini-btn-danger"
                            onClick={() =>
                              runHostCommand(
                                { type: 'REMOVE_PLAYER', playerId: p.id },
                                `${p.name} を精算退席にしました`
                              )
                            }
                            data-testid={`btn-remove-${p.id}`}
                          >
                            退席
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* 5. Invite & Sonic Pairing */}
          {isHostAuthority && (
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
          )}

          {/* 6. Telemetry & Performance Metrics */}
          <section className="drawer-section" data-testid="drawer-metrics-section">
            <h3>通信・パフォーマンス・メトリクス</h3>
            <div className="metrics-grid tabular">
              <div>
                <span>通信 / ペアリング</span>
                <strong>
                  {metrics.connectionMode} · {metrics.pairingMethod}
                </strong>
              </div>
              <div>
                <span>Actionパケット / RTT</span>
                <strong>
                  {metrics.lastPacketBytes || 9}B ·{' '}
                  {metrics.avgRttMs > 0 ? `${metrics.avgRttMs}ms` : '—'}
                </strong>
              </div>
              <div>
                <span>Wake Lock / 再接続</span>
                <strong>
                  {metrics.wakeLockActive ? 'ON' : '待機'} · {metrics.reconnectCount}回
                  {metrics.avgReconnectMs > 0 ? ` (${metrics.avgReconnectMs}ms)` : ''}
                </strong>
              </div>
              <div>
                <span>ハンド / All-In / Undo</span>
                <strong>
                  {metrics.handsPlayed} / {metrics.allInCount} / {metrics.undoCount}
                </strong>
              </div>
              <div>
                <span>稼働FPS / WASM</span>
                <strong>
                  {metrics.avgFps > 0 ? `${metrics.avgFps}fps` : '静止'} ·{' '}
                  {metrics.avgWasmStepMs > 0 ? `${metrics.avgWasmStepMs}ms` : '—'}
                </strong>
              </div>
              <div>
                <span>WebGLロスト / 拒否</span>
                <strong>
                  {metrics.webglContextLostCount} / {metrics.rejectedCommandCount}
                </strong>
              </div>
            </div>
            {onBuildDiagnosticJson && (
              <button
                className="btn-secondary drawer-full-btn"
                onClick={() => void handleCopyDiagnostics()}
                data-testid="btn-copy-diagnostics"
              >
                診断ログをコピー（匿名・PII除外済み）
              </button>
            )}
          </section>

          {/* 7. Return to Lobby (with safe guard when match is active) */}
          <div className="drawer-leave-box">
            {!confirmLeave ? (
              <button
                className="btn-secondary drawer-full-btn"
                onClick={() => {
                  if (state.street === 'ended' || state.handNumber === 0) {
                    onLeaveRoom();
                  } else {
                    setConfirmLeave(true);
                  }
                }}
                data-testid="btn-leave-room"
              >
                ロビーへ戻る
              </button>
            ) : (
              <div className="drawer-confirm-box" data-testid="confirm-leave-box">
                <p className="drawer-confirm-text">
                  卓を閉じてロビーへ戻りますか？保存中の卓データはクリアされます。
                </p>
                <div className="drawer-btn-row">
                  <button className="btn-secondary" onClick={() => setConfirmLeave(false)}>
                    キャンセル
                  </button>
                  <button
                    className="btn-danger-solid"
                    onClick={onLeaveRoom}
                    data-testid="btn-confirm-leave"
                  >
                    ロビーへ戻る
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
