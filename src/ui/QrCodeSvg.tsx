import { useMemo } from 'react';
import { buildQrSvgData } from '../net/qrCode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label: string;
  testId?: string;
}

export function QrCodeSvg({ value, size = 148, label, testId }: QrCodeSvgProps) {
  const qr = useMemo(() => {
    if (!value) return null;
    try {
      return buildQrSvgData(value, 4);
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) return null;

  return (
    <div className="qr-frame" style={{ width: size, height: size }} data-testid={testId}>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#ffffff" />
        <path d={qr.pathD} fill="#091510" />
      </svg>
    </div>
  );
}
