import { useState } from 'react';
import { startSonicListener, type SonicBand } from '../net/sonicPairing';
import type { PairingMethod } from '../observability';

export interface LobbyStartConfig {
  mode: 'demo' | 'host' | 'guest';
  playerName: string;
  roomCode: string;
  initialStack: number;
  smallBlind: number;
  bigBlind: number;
  pairingMethod?: PairingMethod;
}

interface LobbyProps {
  onStart: (config: LobbyStartConfig) => void;
  onSonicPairingResult?: (band: SonicBand, success: boolean) => void;
}

function generateRoomCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function getInitialTab(): 'quick' | 'host' | 'join' {
  if (typeof window === 'undefined') return 'quick';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'host' || param === 'join') return param;
  return 'quick';
}

export function Lobby({ onStart, onSonicPairingResult }: LobbyProps) {
  const [tab, setTab] = useState<'quick' | 'host' | 'join'>(getInitialTab);
  const [playerName, setPlayerName] = useState('You');
  const [roomCode, setRoomCode] = useState(() => generateRoomCode());
  const [joinCode, setJoinCode] = useState('');
  const [initialStackText, setInitialStackText] = useState('2000');
  const [smallBlindText, setSmallBlindText] = useState('10');
  const [bigBlindText, setBigBlindText] = useState('20');
  const [listeningSonic, setListeningSonic] = useState(false);
  const [sonicBand, setSonicBand] = useState<SonicBand>('chime');
  const [sonicStatus, setSonicStatus] = useState('');
  const [detectedViaSonic, setDetectedViaSonic] = useState<SonicBand | null>(null);

  const parsedInitialStack = Math.floor(Number(initialStackText));
  const parsedSB = Math.floor(Number(smallBlindText));
  const parsedBB = Math.floor(Number(bigBlindText));
  const hostConfigError =
    !Number.isInteger(parsedInitialStack) || parsedInitialStack < 10
      ? '初期チップは 10 以上にしてください'
      : !Number.isInteger(parsedSB) || parsedSB < 1 || !Number.isInteger(parsedBB) || parsedBB < 1
        ? 'SB / BB は 1 以上の整数にしてください'
        : parsedSB > parsedBB
          ? 'SB は BB 以下にしてください'
          : null;

  const handleSonicListen = async () => {
    if (listeningSonic) return;
    setListeningSonic(true);
    setSonicStatus('周囲の招待音を待機中...');
    let matched = false;
    try {
      const stop = await startSonicListener(sonicBand, (detected) => {
        matched = true;
        setJoinCode(detected);
        setDetectedViaSonic(sonicBand);
        setSonicStatus(`ルーム ${detected} を検出しました！`);
        onSonicPairingResult?.(sonicBand, true);
        stop();
        setListeningSonic(false);
      });
      window.setTimeout(() => {
        stop();
        setListeningSonic(false);
        if (!matched) {
          onSonicPairingResult?.(sonicBand, false);
        }
      }, 10000);
    } catch {
      onSonicPairingResult?.(sonicBand, false);
      setSonicStatus('マイク許可が必要です（4桁コードでも参加できます）');
      setListeningSonic(false);
    }
  };

  return (
    <div className="lobby-root">
      <div className="lobby-card">
        <div className="lobby-brand lobby-brand-row">
          <div>
            <h1>Chip Glide</h1>
            <p className="lobby-subtitle">
              トランプと遊ぶためのポーカーチップ
            </p>
          </div>
          <a
            href="../"
            className="btn-ghost-sm lobby-home-link"
            data-testid="link-lobby-lp"
          >
            トップページ
          </a>
        </div>

        <div className="lobby-tabs" role="tablist">
          <button
            className={tab === 'quick' ? 'active' : ''}
            onClick={() => setTab('quick')}
            data-testid="tab-quick"
          >
            すぐ試す
          </button>
          <button
            className={tab === 'host' ? 'active' : ''}
            onClick={() => setTab('host')}
            data-testid="tab-host"
          >
            卓を作る
          </button>
          <button
            className={tab === 'join' ? 'active' : ''}
            onClick={() => setTab('join')}
            data-testid="tab-join"
          >
            参加する
          </button>
        </div>

        {tab === 'quick' && (
          <div className="lobby-panel">
            <p className="panel-desc">
              1人でも操作感と精算の流れを試せる、4人デモ卓を開きます。
            </p>
            <button
              className="btn-primary btn-large"
              data-testid="btn-start-demo"
              onClick={() =>
                onStart({
                  mode: 'demo',
                  playerName: playerName || 'You',
                  roomCode: 'DEMO',
                  initialStack: 2000,
                  smallBlind: 10,
                  bigBlind: 20,
                })
              }
            >
              4人デモ卓を開く
            </button>
          </div>
        )}

        {tab === 'host' && (
          <div className="lobby-panel">
            <label className="field">
              <span>あなたの名前</span>
              <input
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                maxLength={12}
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>初期チップ</span>
                <input
                  type="number"
                  inputMode="numeric"
                  value={initialStackText}
                  onChange={(e) => setInitialStackText(e.target.value)}
                  step={100}
                />
              </label>
              <label className="field">
                <span>SB / BB</span>
                <div className="sb-bb-inputs">
                  <input
                    type="number"
                    inputMode="numeric"
                    value={smallBlindText}
                    onChange={(e) => setSmallBlindText(e.target.value)}
                  />
                  <span>/</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={bigBlindText}
                    onChange={(e) => setBigBlindText(e.target.value)}
                  />
                </div>
              </label>
            </div>
            {hostConfigError && <p className="field-error">{hostConfigError}</p>}
            <div className="room-code-preview">
              <span>ルームコード</span>
              <strong>{roomCode}</strong>
              <button className="btn-ghost-sm" onClick={() => setRoomCode(generateRoomCode())}>
                再生成
              </button>
            </div>
            <button
              className="btn-primary btn-large"
              data-testid="btn-create-host"
              disabled={Boolean(hostConfigError)}
              onClick={() => {
                if (hostConfigError) return;
                onStart({
                  mode: 'host',
                  playerName: playerName.trim() || 'Host',
                  roomCode,
                  initialStack: parsedInitialStack,
                  smallBlind: parsedSB,
                  bigBlind: parsedBB,
                });
              }}
            >
              ホストとして卓を開く
            </button>
          </div>
        )}

        {tab === 'join' && (
          <div className="lobby-panel">
            <label className="field">
              <span>あなたの名前</span>
              <input
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                maxLength={12}
              />
            </label>
            <label className="field">
              <span>4桁ルームコード</span>
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="例: A7K2"
                maxLength={6}
                className="code-input"
              />
            </label>

            <div className="sonic-box">
              <button
                className="btn-secondary"
                onClick={() => void handleSonicListen()}
                disabled={listeningSonic}
              >
                {listeningSonic ? '音波受信中...' : '音波で自動参加（マイク受信）'}
              </button>
              <select
                value={sonicBand}
                onChange={(e) => setSonicBand(e.target.value as SonicBand)}
                aria-label="Sonic Band"
              >
                <option value="chime">高域チャイム（iOS推奨）</option>
                <option value="ultrasound">準超音波（静かな部屋）</option>
              </select>
            </div>
            {sonicStatus && <p className="sonic-status">{sonicStatus}</p>}

            <button
              className="btn-primary btn-large"
              disabled={!joinCode.trim()}
              onClick={() =>
                onStart({
                  mode: 'guest',
                  playerName: playerName.trim() || 'Guest',
                  roomCode: joinCode.trim(),
                  initialStack: Number.isInteger(parsedInitialStack) && parsedInitialStack >= 10 ? parsedInitialStack : 2000,
                  smallBlind: Number.isInteger(parsedSB) && parsedSB >= 1 ? parsedSB : 10,
                  bigBlind: Number.isInteger(parsedBB) && parsedBB >= 1 ? parsedBB : 20,
                  pairingMethod:
                    detectedViaSonic === 'ultrasound'
                      ? 'sonic-ultrasound'
                      : detectedViaSonic === 'chime'
                        ? 'sonic-chime'
                        : 'code',
                })
              }
            >
              ルームに参加する
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
