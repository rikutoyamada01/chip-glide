import { useState } from 'react';
import { startSonicListener, type SonicBand } from '../net/sonicPairing';

export interface LobbyStartConfig {
  mode: 'demo' | 'host' | 'guest';
  playerName: string;
  roomCode: string;
  initialStack: number;
  smallBlind: number;
  bigBlind: number;
}

interface LobbyProps {
  onStart: (config: LobbyStartConfig) => void;
}

function generateRoomCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function Lobby({ onStart }: LobbyProps) {
  const [tab, setTab] = useState<'quick' | 'host' | 'join'>('quick');
  const [playerName, setPlayerName] = useState('You');
  const [roomCode, setRoomCode] = useState(() => generateRoomCode());
  const [joinCode, setJoinCode] = useState('');
  const [initialStack, setInitialStack] = useState(2000);
  const [smallBlind, setSmallBlind] = useState(10);
  const [bigBlind, setBigBlind] = useState(20);
  const [listeningSonic, setListeningSonic] = useState(false);
  const [sonicBand, setSonicBand] = useState<SonicBand>('chime');
  const [sonicStatus, setSonicStatus] = useState('');

  const handleSonicListen = async () => {
    if (listeningSonic) return;
    setListeningSonic(true);
    setSonicStatus('周囲の招待音を待機中...');
    try {
      const stop = await startSonicListener(sonicBand, (detected) => {
        setJoinCode(detected);
        setSonicStatus(`ルーム ${detected} を検出しました！`);
        stop();
        setListeningSonic(false);
      });
      window.setTimeout(() => {
        stop();
        setListeningSonic(false);
      }, 10000);
    } catch {
      setSonicStatus('マイク許可が必要です（4桁コードでも参加できます）');
      setListeningSonic(false);
    }
  };

  return (
    <div className="lobby-root">
      <div className="lobby-card">
        <div className="lobby-brand">
          <div className="brand-chip-icon">CG</div>
          <h1>CHIP GLIDE</h1>
          <p className="lobby-subtitle">
            Three.js 3D卓 × 超軽量C/WASM物理 × サーバーレスP2P
          </p>
        </div>

        <div className="lobby-tabs" role="tablist">
          <button
            className={tab === 'quick' ? 'active' : ''}
            onClick={() => setTab('quick')}
            data-testid="tab-quick"
          >
            すぐ触る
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
              スマホをテーブルに平置きして、チップを積み上げ・滑らせる（Glide）手触りを4人デモ卓で今すぐ体感できます。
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
              3Dポーカー卓を起動（デモ4人卓）
            </button>
            <div className="feature-pills">
              <span>C/WASM 物理</span>
              <span>サイドポット自動計算</span>
              <span>iOS Wake Lock</span>
              <span>9B バイナリ同期</span>
            </div>
          </div>
        )}

        {tab === 'host' && (
          <div className="lobby-panel">
            <label className="field">
              <span>あなたの名前（Host）</span>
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
                  value={initialStack}
                  onChange={(e) => setInitialStack(Number(e.target.value) || 1000)}
                  step={100}
                />
              </label>
              <label className="field">
                <span>SB / BB</span>
                <div className="sb-bb-inputs">
                  <input
                    type="number"
                    value={smallBlind}
                    onChange={(e) => setSmallBlind(Number(e.target.value) || 5)}
                  />
                  <span>/</span>
                  <input
                    type="number"
                    value={bigBlind}
                    onChange={(e) => setBigBlind(Number(e.target.value) || 10)}
                  />
                </div>
              </label>
            </div>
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
              onClick={() =>
                onStart({
                  mode: 'host',
                  playerName: playerName || 'Host',
                  roomCode,
                  initialStack,
                  smallBlind,
                  bigBlind,
                })
              }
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
                  playerName: playerName || 'Guest',
                  roomCode: joinCode.trim(),
                  initialStack,
                  smallBlind,
                  bigBlind,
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
