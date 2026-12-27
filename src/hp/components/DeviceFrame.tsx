import type { ReactNode } from 'react';
import { cn } from '../lib/utils';

interface DeviceFrameProps {
  children: ReactNode;
  className?: string;
  /** Subtle ambient rim tint when showcased as primary stage */
  elevated?: boolean;
}

/**
 * Precision obsidian-titanium mobile chassis sized to the exact 540:1169
 * iPhone capture ratio so real app screenshots render edge-to-edge without cropping.
 */
export function DeviceFrame({
  children,
  className,
  elevated = true,
}: DeviceFrameProps) {
  return (
    <div
      className={cn(
        'relative mx-auto w-full rounded-[38px] p-[9px]',
        'bg-linear-to-b from-[#2A3B33] via-[#13201A] to-[#0B1510]',
        'ring-1 ring-inset ring-white/10',
        elevated
          ? 'shadow-[0_42px_90px_-24px_rgba(0,0,0,0.88),0_14px_30px_-10px_rgba(0,0,0,0.75),0_0_0_1px_rgba(35,63,50,0.7)]'
          : 'shadow-[0_28px_60px_-20px_rgba(0,0,0,0.78),0_0_0_1px_rgba(35,63,50,0.55)]',
        className,
      )}
    >
      {/* Top specular highlight on chassis bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-[1px] h-[1px] bg-linear-to-r from-transparent via-white/25 to-transparent"
      />

      {/* Side hardware buttons (subtle tactile realism) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-[2px] top-[24%] h-12 w-[2px] rounded-r-full bg-[#2B3E35]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-[2px] top-[20%] h-7 w-[2px] rounded-l-full bg-[#2B3E35]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-[2px] top-[29%] h-10 w-[2px] rounded-l-full bg-[#2B3E35]"
      />

      {/* Inner display glass */}
      <div className="relative aspect-[540/1169] w-full overflow-hidden rounded-[30px] bg-[#06110C] ring-1 ring-black/80">
        {/* Dynamic island notch */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-2.5 z-20 h-[18px] w-[78px] -translate-x-1/2 rounded-full bg-[#050907] ring-1 ring-white/[0.06]"
        />

        {children}

        {/* Subtle bottom home indicator */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-1/2 z-20 h-[4px] w-[96px] -translate-x-1/2 rounded-full bg-white/25"
        />
      </div>
    </div>
  );
}
