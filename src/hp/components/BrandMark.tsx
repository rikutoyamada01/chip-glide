import { cn } from '../lib/utils';

interface BrandMarkProps {
  className?: string;
}

/**
 * Geometric clay poker chip emblem in Chip Glide's Classic Green + Gold palette.
 */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('h-7 w-7 shrink-0', className)}
    >
      <circle cx="16" cy="16" r="15" fill="#0F3D2B" stroke="#D9AE43" strokeWidth="1.5" />
      <circle
        cx="16"
        cy="16"
        r="11.2"
        stroke="#F2F0E8"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeDasharray="3.6 3.45"
      />
      <circle cx="16" cy="16" r="6.2" fill="#091510" stroke="#D9AE43" strokeWidth="1.25" />
      <path d="M16 12.2L19 16L16 19.8L13 16L16 12.2Z" fill="#D9AE43" />
    </svg>
  );
}
