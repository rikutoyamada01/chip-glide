import type { ReactNode } from 'react';
import { cn } from '../lib/utils';

interface DeviceFrameProps {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
}

/**
 * Minimal bezel framing real 540:1169 captures cleanly without drawn OS chrome.
 * All tones and shadows are tokenized in src/hp/tokens.css.
 */
export function DeviceFrame({
  children,
  className,
  elevated = true,
}: DeviceFrameProps) {
  return (
    <div
      className={cn(
        'relative mx-auto w-full rounded-[32px] p-2',
        elevated ? 'hp-device-chassis' : 'hp-device-chassis-quiet',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="hp-device-spec pointer-events-none absolute inset-x-8 top-0 h-[1px]"
      />
      <div className="relative aspect-[540/1169] w-full overflow-hidden rounded-[24px] bg-device-screen">
        {children}
      </div>
    </div>
  );
}
