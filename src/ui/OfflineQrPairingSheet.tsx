import { useCallback, useEffect, useRef, useState } from 'react';
import { QrCodeSvg } from './QrCodeSvg';

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

interface WindowWithBarcodeDetector extends Window {
  BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
}

export interface HostOfflineQrProps {
  mode: 'host';
  open: boolean;
  onClose: () => void;
  onCreateOffer: () => Promise<{ peerId: string; token: string }>;
  onCompleteAnswer: (peerId: string, answerToken: string) => Promise<void>;
}

export interface GuestOfflineQrProps {
  mode: 'guest';
  open: boolean;
  playerName: string;
  onClose: () => void;
  onAcceptOffer: (offerToken: string, playerName: string) => Promise<string>;
}

type OfflineQrPairingSheetProps = HostOfflineQrProps | GuestOfflineQrProps;

export function OfflineQrPairingSheet(props: OfflineQrPairingSheetProps) {
  const { open, onClose } = props;
  const [busy, setBusy] = useState(false);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [generatedToken, setGeneratedToken] = useState('');
  const [inputToken, setInputToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScanning(false);
  }, []);

  const generateHostInvite = useCallback(async () => {
    if (props.mode !== 'host') return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('招待QRを作成しています...');
    setCopied(false);
    try {
      const res = await props.onCreateOffer();
      setPeerId(res.peerId);
      setGeneratedToken(res.token);
      setStatusMsg('① このQRを友達に見せるか、コードをコピーして送ってください');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '招待QRの作成に失敗しました');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  }, [props]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setInputToken('');
      setGeneratedToken('');
      setPeerId(null);
      setErrorMsg(null);
      setStatusMsg(null);
      setCopied(false);
      return;
    }
    if (props.mode === 'host') {
      void generateHostInvite();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.mode]);

  const handleCopyToken = async () => {
    if (!generatedToken) return;
    try {
      await navigator.clipboard.writeText(generatedToken);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('コピーできませんでした。下のコード欄から長押しでコピーしてください。');
    }
  };

  const handleSubmitHostAnswer = async (rawVal?: string) => {
    if (props.mode !== 'host') return;
    const answerVal = (rawVal ?? inputToken).trim();
    if (!peerId || !answerVal) {
      setErrorMsg('友達の返答コードを入力してください');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('接続しています...');
    try {
      await props.onCompleteAnswer(peerId, answerVal);
      setStatusMsg('接続しました！まもなく卓に参加します。');
      window.setTimeout(() => onClose(), 500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '返答コードを読み込めませんでした');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitGuestOffer = async (rawVal?: string) => {
    if (props.mode !== 'guest') return;
    const offerVal = (rawVal ?? inputToken).trim();
    if (!offerVal) {
      setErrorMsg('ホストの招待コードを入力してください');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('返答QRを作成しています...');
    setCopied(false);
    try {
      const answerToken = await props.onAcceptOffer(offerVal, props.playerName.trim() || 'Guest');
      setGeneratedToken(answerToken);
      setStatusMsg('② この返答QRをホストに見せると自動で卓に入ります');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '招待コードを読み込めませんでした');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const handleStartCameraScan = async () => {
    setErrorMsg(null);
    const DetectorCtor = (window as WindowWithBarcodeDetector).BarcodeDetector;
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        'この端末ではカメラ読取に対応していないため、コードのコピー＆貼り付けをご利用ください。'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);

      const detector = new DetectorCtor({ formats: ['qr_code'] });
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 40);

      scanTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) return;
        void detector
          .detect(video)
          .then((codes) => {
            const first = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim());
            if (!first?.rawValue) return;
            const scanned = first.rawValue.trim();
            stopCamera();
            setInputToken(scanned);
            if (props.mode === 'host') {
              void handleSubmitHostAnswer(scanned);
            } else {
              void handleSubmitGuestOffer(scanned);
            }
          })
          .catch(() => {
            // Keep scanning on transient decode frame error
          });
      }, 180);
    } catch {
      stopCamera();
      setErrorMsg('カメラを起動できませんでした。コードのコピー＆貼り付けをご利用ください。');
    }
  };

  if (!open) return null;

  return (
    <div className="sheet-backdrop hand-rankings-backdrop" onClick={onClose}>
      <div
        className="board-sheet offline-qr-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={props.mode === 'host' ? 'ネット不要で直接つなぐ' : 'ネット不要で直接参加'}
        onClick={(e) => e.stopPropagation()}
        data-testid="offline-qr-sheet"
      >
        <div className="sheet-head">
          <h3>
            {props.mode === 'host' ? 'ネット不要で直接つなぐ（QR）' : 'ネット不要で直接参加（QR）'}
          </h3>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="閉じる"
            data-testid="btn-close-offline-qr"
          >
            ✕
          </button>
        </div>

        <p className="offline-qr-lead">
          {props.mode === 'host'
            ? 'インターネット回線がなくても、QRを2回見せ合うだけでスマホ同士を直接つなげます。'
            : 'ホストの招待QRを読み取り、出てきた返答QRをホストに見せるだけで直接参加できます。'}
        </p>

        {props.mode === 'host' ? (
          <>
            <div className="offline-qr-step">
              <div className="offline-step-head">
                <strong>① 招待QRを友達に見せる</strong>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={busy}
                  onClick={() => void generateHostInvite()}
                >
                  作り直す
                </button>
              </div>
              {generatedToken ? (
                <div className="offline-qr-center">
                  <QrCodeSvg
                    value={generatedToken}
                    size={176}
                    label="友達を招待するQRコード"
                    testId="offline-offer-qr"
                  />
                  <div className="offline-copy-row">
                    <input
                      type="text"
                      readOnly
                      className="offline-code-field"
                      value={generatedToken}
                      aria-label="招待コード"
                      data-testid="offline-offer-code"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleCopyToken()}
                      data-testid="btn-copy-offline-offer"
                    >
                      {copied ? 'コピー済' : 'コピー'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="muted">招待QRを作成しています...</p>
              )}
            </div>

            <div className="offline-qr-step">
              <div className="offline-step-head">
                <strong>② 友達の返答QRを読み取る</strong>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => (scanning ? stopCamera() : void handleStartCameraScan())}
                  data-testid="btn-scan-offline-answer"
                >
                  {scanning ? 'カメラ停止' : 'カメラ読取'}
                </button>
              </div>

              {scanning && (
                <div className="qr-scanner-box">
                  <video ref={videoRef} playsInline muted className="qr-scanner-video" />
                </div>
              )}

              <textarea
                rows={2}
                className="offline-code-textarea"
                placeholder="友達から受け取った返答コードを貼り付け"
                value={inputToken}
                onChange={(e) => setInputToken(e.target.value)}
                data-testid="input-offline-answer"
              />
              <button
                type="button"
                className="btn-primary drawer-full-btn"
                disabled={busy || !peerId || !inputToken.trim()}
                onClick={() => void handleSubmitHostAnswer()}
                data-testid="btn-apply-offline-answer"
              >
                接続を完了する
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="offline-qr-step">
              <div className="offline-step-head">
                <strong>① ホストの招待QRを読み取る</strong>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => (scanning ? stopCamera() : void handleStartCameraScan())}
                  data-testid="btn-scan-offline-offer"
                >
                  {scanning ? 'カメラ停止' : 'カメラ読取'}
                </button>
              </div>

              {scanning && (
                <div className="qr-scanner-box">
                  <video ref={videoRef} playsInline muted className="qr-scanner-video" />
                </div>
              )}

              <textarea
                rows={2}
                className="offline-code-textarea"
                placeholder="ホストから受け取った招待コードを貼り付け"
                value={inputToken}
                onChange={(e) => setInputToken(e.target.value)}
                data-testid="input-offline-offer"
              />
              <button
                type="button"
                className="btn-primary drawer-full-btn"
                disabled={busy || !inputToken.trim()}
                onClick={() => void handleSubmitGuestOffer()}
                data-testid="btn-accept-offline-offer"
              >
                返答QRを作る
              </button>
            </div>

            {generatedToken && (
              <div className="offline-qr-step">
                <div className="offline-step-head">
                  <strong>② 返答QRをホストに見せる</strong>
                </div>
                <div className="offline-qr-center">
                  <QrCodeSvg
                    value={generatedToken}
                    size={176}
                    label="ホストに見せる返答QRコード"
                    testId="offline-answer-qr"
                  />
                  <div className="offline-copy-row">
                    <input
                      type="text"
                      readOnly
                      className="offline-code-field"
                      value={generatedToken}
                      aria-label="返答コード"
                      data-testid="offline-answer-code"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleCopyToken()}
                      data-testid="btn-copy-offline-answer"
                    >
                      {copied ? 'コピー済' : 'コピー'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {statusMsg && (
          <p className="offline-qr-status" role="status" data-testid="offline-qr-status">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="field-error" role="alert" data-testid="offline-qr-error">
            {errorMsg}
          </p>
        )}
      </div>
    </div>
  );
}
