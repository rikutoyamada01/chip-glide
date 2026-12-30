import { ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BLIND_PRESETS, getTotalPot, validateBlinds } from '../core/pokerEngine';
import { formatStatusJa } from '../core/playerStats';
import type {
  ChipSkinId,
  GameCommand,
  GameState,
  TableSkinId,
  TransitionResult,
} from '../core/types';
import type { SessionMetrics } from '../observability';
import { buildInviteUrl } from '../net/sdpCodec';
import { broadcastRoomCodeSonic, type SonicBand } from '../net/sonicPairing';
import { CHIP_SKINS, DEFAULT_CHIP_SKIN_ID } from '../render/chipSkins';
import { TABLE_SKINS, resolveTableSkinId } from '../render/tableSkins';
import { QrCodeSvg } from './QrCodeSvg';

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
  soundMuted?: boolean;
  onToggleSoundMuted?: (muted: boolean) => void;
  onPreviewChipSkinSound?: (skinId: ChipSkinId) => void;
  onSonicPairingResult?: (band: SonicBand, success: boolean) => void;
  onOpenOfflineQr?: () => void;
  onBuildDiagnosticJson?: () => string;
  onLeaveRoom: () => void;
}

function formatStreetJa(street: GameState['street']): string {
  switch (street) {
    case 'idle':
      return '待機中';
    case 'preflop':
      return 'プリフロップ';
    case 'flop':
      return 'フロップ';
    case 'turn':
      return 'ターン';
    case 'river':
      return 'リバー';
    case 'showdown':
      return 'ショーダウン';
    case 'ended':
      return '試合終了';
  }
}

function formatRoleJa(mode: 'demo' | 'host' | 'guest'): string {
  switch (mode) {
    case 'demo':
      return 'デモ卓';
    case 'host':
      return 'ホスト';
    case 'guest':
      return '参加中';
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
  soundMuted = false,
  onToggleSoundMuted,
  onPreviewChipSkinSound,
  onSonicPairingResult,
  onOpenOfflineQr,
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
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmEndGame, setConfirmEndGame] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const blindsSectionRef = useRef<HTMLElement | null>(null);

  // Close drawer cleanly on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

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

  // Focus blinds section when opened from top strip SB/BB button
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
      setSonicMsg('音声の準備ができていません。画面を一度タップしてからお試しください。');
      return;
    }
    try {
      setSonicMsg('招待音を鳴らしています...');
      await broadcastRoomCodeSonic(audioCtx, state.roomCode, sonicBand);
      onSonicPairingResult?.(sonicBand, true);
      setSonicMsg(`ルーム ${state.roomCode} の招待音を送信しました`);
    } catch {
      onSonicPairingResult?.(sonicBand, false);
      setSonicMsg('招待音を鳴らせませんでした。4桁のルーム番号をお伝えください。');
    }
  };

  const handleCopyDiagnostics = async () => {
    if (!onBuildDiagnosticJson) return;
    try {
      await navigator.clipboard.writeText(onBuildDiagnosticJson());
      setFeedback({ kind: 'ok', text: '診断ログ（匿名）をコピーしました' });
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
        actor ? `、手番: ${actor}` : ''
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
      text: `自分の手番まで戻しました（#${res.state.handNumber} ${formatStreetJa(res.state.street)}）`,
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
        aria-label="Chip Glide 卓の管理"
        onClick={(e) => e.stopPropagation()}
        data-testid="host-drawer"
      >
        <header className="drawer-header">
          <div className="drawer-header-title">
            <div className="drawer-brand-line">
              <a
                href="../"
                className="drawer-brand-link"
                data-testid="link-drawer-brand"
                title="Chip Glide トップページへ"
              >
                Chip Glide
              </a>
              <span className="drawer-role-tag">{formatRoleJa(sessionMode)}</span>
            </div>
            <div className="drawer-meta-row">
              <h2>卓の管理</h2>
              <span className="drawer-room-tag tabular">ルーム {state.roomCode}</span>
            </div>
          </div>
          <button className="btn-icon drawer-close-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        {/* Live Table Status Strip */}
        <div className="drawer-status-bar tabular" data-testid="drawer-status-bar">
          <div>
            <span>進行</span>
            <strong>
              #{state.handNumber} {formatStreetJa(state.street)}
            </strong>
          </div>
          <div>
            <span>手番 / ポット</span>
            <strong>
              {activePlayerName} / {totalPot.toLocaleString()}
            </strong>
          </div>
          <div>
            <span>SB / BB</span>
            <strong>
              {state.settings.smallBlind} / {state.settings.bigBlind}
              {state.pendingBlinds
                ? ` (${state.pendingBlinds.smallBlind}/${state.pendingBlinds.bigBlind}予約)`
                : ''}
            </strong>
          </div>
        </div>

        {feedback && (
          <div
            className={`drawer-feedback ${feedback.kind === 'err' ? 'is-error' : 'is-ok'}`}
            data-testid="drawer-feedback"
            role="status"
          >
            {feedback.text}
          </div>
        )}

        <div className="drawer-scroll" data-testid="drawer-scroll">
          {/* 1. Game Flow & Undo */}
          {isHostAuthority ? (
            <section className="drawer-section">
              <h3>ゲーム進行とやり直し</h3>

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
                        'ハンドを中止し、チップを全員へ返却しました'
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
                  管理画面を開いている間は自動進行を一時停止しています。
                </p>
              )}

              {state.street !== 'ended' && (
                <div className="drawer-end-game-box">
                  {!confirmEndGame ? (
                    <button
                      className="btn-danger-outline drawer-full-btn"
                      onClick={() => setConfirmEndGame(true)}
                      data-testid="btn-end-game"
                    >
                      ゲームを終了して精算する
                    </button>
                  ) : (
                    <div className="drawer-confirm-box" data-testid="confirm-end-game-box">
                      <p className="drawer-confirm-text">
                        試合を終了して精算表を表示しますか？
                        {isMidHand ? '進行中ポットのチップは全員へ自動で戻ります。' : ''}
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
                          終了して精算する
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : (
            <section className="drawer-section">
              <h3>参加者モード</h3>
              <p className="drawer-hint">
                進行管理・ブラインド変更・やり直し・リバイはホスト端末から操作します。ここでは画面の表示設定を変更できます。
              </p>
            </section>
          )}

          {/* 2. Mid-Game Blinds (SB / BB) */}
          {isHostAuthority && (
            <section
              className="drawer-section"
              ref={blindsSectionRef}
              data-testid="blinds-section"
            >
              <h3>ブラインド設定（試合中も変更可）</h3>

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

              <div className="field-row drawer-field-row">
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
                  disabled={Boolean(blindsError)}
                  onClick={() => handleApplyBlinds(true)}
                  data-testid="btn-apply-blinds"
                >
                  SB {sbDraft || '—'} / BB {bbDraft || '—'} を適用
                </button>
              ) : (
                <div className="drawer-btn-row drawer-action-gap">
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

          {/* 3. Players: Late Join / Sit Out / Rebuy / Cash-Out */}
          {isHostAuthority && (
            <section className="drawer-section">
              <h3>プレイヤー管理</h3>
              <div className="add-player-row">
                <input
                  placeholder="途中参加の名前"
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
                  aria-label="初期チップ"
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
                        isConnected: sessionMode !== 'host',
                      },
                      sessionMode === 'host'
                        ? `${trimmed} を代打ち席として追加しました`
                        : `${trimmed} を追加しました`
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
                        <strong>
                          {p.name}
                          {sessionMode === 'host' && !p.isHost && !p.isConnected && (
                            <span className="player-proxy-tag">代打ち</span>
                          )}
                        </strong>
                        <span className="muted tabular">
                          {p.stack.toLocaleString()} ({formatStatusJa(p.status)})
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

          {/* 4. Chip & Table Skin Dress-Up (Available for both Host & Guest) */}
          <section className="drawer-section" data-testid="drawer-skins-section">
            <h3>チップスキン着せ替え</h3>
            <div className="skin-grid" role="radiogroup" aria-label="チップスキン選択">
              {CHIP_SKINS.map((skin) => {
                const activeId = state.settings.chipSkinId ?? DEFAULT_CHIP_SKIN_ID;
                const selected = activeId === skin.id;
                return (
                  <button
                    key={skin.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`skin-card ${selected ? 'active' : ''}`}
                    onClick={() => {
                      onDispatch(
                        { type: 'UPDATE_SETTINGS', patch: { chipSkinId: skin.id } },
                        { allowGuestLocalSettings: true }
                      );
                      onPreviewChipSkinSound?.(skin.id);
                    }}
                    data-testid={`chip-skin-${skin.id}`}
                  >
                    <span className="skin-chip-swatches" aria-hidden="true">
                      {skin.previewColors.map((hex, i) => (
                        <span
                          key={`${skin.id}-${i}`}
                          className="skin-chip-dot"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <strong className="skin-name">{skin.name}</strong>
                    <span className="skin-desc">{skin.subtitle}</span>
                  </button>
                );
              })}
            </div>

            <h3 className="drawer-subheading">テーブルスキン</h3>
            <div className="skin-grid" role="radiogroup" aria-label="テーブルスキン選択">
              {TABLE_SKINS.map((skin) => {
                const activeTableId: TableSkinId = resolveTableSkinId(
                  state.settings.tableSkinId,
                  state.settings.themeId
                );
                const selected = activeTableId === skin.id;
                return (
                  <button
                    key={skin.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`skin-card skin-card-compact ${selected ? 'active' : ''}`}
                    onClick={() =>
                      onDispatch(
                        {
                          type: 'UPDATE_SETTINGS',
                          patch: {
                            tableSkinId: skin.id,
                            themeId: skin.id === 'vegas-crimson' ? 'vegas-gold' : 'classic-green',
                          },
                        },
                        { allowGuestLocalSettings: true }
                      )
                    }
                    data-testid={`table-skin-${skin.id}`}
                  >
                    <span className="skin-table-swatch" aria-hidden="true">
                      <span
                        className="skin-table-felt"
                        style={{ backgroundColor: skin.previewHex }}
                      />
                      <span
                        className="skin-table-rail"
                        style={{ backgroundColor: skin.previewRailHex }}
                      />
                    </span>
                    <strong className="skin-name">{skin.name}</strong>
                    <span className="skin-desc">{skin.subtitle}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 5. Display & Sound Settings */}
          <section className="drawer-section">
            <h3>表示・サウンド設定</h3>
            <label className="toggle-row">
              <span>効果音</span>
              <span className="drawer-switch">
                <input
                  type="checkbox"
                  checked={!soundMuted}
                  onChange={(e) => onToggleSoundMuted?.(!e.target.checked)}
                  data-testid="toggle-sound-enabled"
                />
                <span className="drawer-switch-track" aria-hidden="true" />
              </span>
            </label>
            <label className="toggle-row">
              <span>全員のチップを常時表示</span>
              <span className="drawer-switch">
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
                <span className="drawer-switch-track" aria-hidden="true" />
              </span>
            </label>
            <label className="toggle-row">
              <span>BB単位で表示</span>
              <span className="drawer-switch">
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
                <span className="drawer-switch-track" aria-hidden="true" />
              </span>
            </label>
          </section>

          {/* 5. Invite Friends */}
          {isHostAuthority && (
            <section className="drawer-section" data-testid="drawer-invite-section">
              <h3>友達を招待</h3>
              {state.roomCode !== 'DEMO' && (
                <div className="drawer-invite-qr-card">
                  <QrCodeSvg
                    value={buildInviteUrl(state.roomCode)}
                    size={120}
                    label={`ルーム ${state.roomCode} への招待QRコード`}
                    testId="drawer-invite-qr"
                  />
                  <div className="drawer-invite-meta">
                    <span className="muted">4桁ルームコード</span>
                    <strong className="drawer-invite-code tabular">{state.roomCode}</strong>
                    <button
                      type="button"
                      className="btn-secondary"
                      data-testid="btn-drawer-copy-invite"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(buildInviteUrl(state.roomCode));
                          setCopiedInviteLink(true);
                          window.setTimeout(() => setCopiedInviteLink(false), 2000);
                        } catch {
                          setFeedback({ kind: 'err', text: '招待リンクをコピーできませんでした' });
                        }
                      }}
                    >
                      {copiedInviteLink ? 'コピーしました' : '招待リンクコピー'}
                    </button>
                  </div>
                </div>
              )}

              {onOpenOfflineQr && (
                <button
                  type="button"
                  className="btn-secondary drawer-full-btn drawer-offline-qr-btn"
                  onClick={onOpenOfflineQr}
                  data-testid="btn-drawer-offline-qr"
                >
                  ネット不要で直接つなぐ（QR）
                </button>
              )}

              <div className="drawer-sonic-controls">
                <div className="drawer-segment" role="group" aria-label="招待音の種類">
                  <button
                    type="button"
                    aria-pressed={sonicBand === 'chime'}
                    className={sonicBand === 'chime' ? 'active' : ''}
                    onClick={() => setSonicBand('chime')}
                  >
                    チャイム音
                  </button>
                  <button
                    type="button"
                    aria-pressed={sonicBand === 'ultrasound'}
                    className={sonicBand === 'ultrasound' ? 'active' : ''}
                    onClick={() => setSonicBand('ultrasound')}
                  >
                    静かな高音
                  </button>
                </div>
                <button
                  className="btn-primary drawer-full-btn"
                  onClick={() => void handleBroadcastSonic()}
                >
                  招待音を鳴らす
                </button>
              </div>
              {sonicMsg && <p className="sonic-status">{sonicMsg}</p>}
            </section>
          )}

          {/* 6. Navigation (Lobby & Product LP) */}
          <section className="drawer-section drawer-nav-section">
            <h3>移動</h3>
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

              <a
                href="../"
                className="btn-secondary drawer-full-btn drawer-lp-btn"
                data-testid="link-drawer-lp"
              >
                Chip Glide トップページへ
              </a>
            </div>
          </section>

          {/* 7. Diagnostics (Collapsible so players aren't cluttered with engineering metrics) */}
          <details className="drawer-disclosure" data-testid="drawer-metrics-section">
            <summary className="drawer-disclosure-summary">
              <span>動作情報・診断ログ</span>
              <ChevronDown size={15} strokeWidth={1.75} aria-hidden="true" />
            </summary>
            <div className="drawer-disclosure-body">
              <div className="metrics-grid tabular">
                <div>
                  <span>通信 / 接続</span>
                  <strong>
                    {metrics.connectionMode} / {metrics.pairingMethod}
                  </strong>
                </div>
                <div>
                  <span>パケット / 応答</span>
                  <strong>
                    {metrics.lastPacketBytes || 9}B /{' '}
                    {metrics.avgRttMs > 0 ? `${metrics.avgRttMs}ms` : '—'}
                  </strong>
                </div>
                <div>
                  <span>スリープ抑止 / 再接続</span>
                  <strong>
                    {metrics.wakeLockActive ? 'ON' : '待機'} / {metrics.reconnectCount}回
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
                  <span>描画FPS / 演算</span>
                  <strong>
                    {metrics.avgFps > 0 ? `${metrics.avgFps}fps` : '静止'} /{' '}
                    {metrics.avgWasmStepMs > 0 ? `${metrics.avgWasmStepMs}ms` : '—'}
                  </strong>
                </div>
                <div>
                  <span>描画復旧 / 拒否</span>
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
                  診断ログをコピー（匿名）
                </button>
              )}
            </div>
          </details>
        </div>
      </aside>
    </div>
  );
}
