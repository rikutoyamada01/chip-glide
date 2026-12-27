import { cva, type VariantProps } from 'class-variance-authority';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export const buttonVariants = cva(
  [
    'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium',
    'transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface-0',
    'active:translate-y-px disabled:pointer-events-none disabled:opacity-50',
    'select-none cursor-pointer',
  ],
  {
    variants: {
      variant: {
        primary:
          'bg-gold text-[#08120D] font-semibold border border-[#E7C261] hover:bg-[#E4BC54] shadow-[0_1px_0_rgba(255,255,255,0.28)_inset,0_10px_28px_-12px_rgba(217,174,67,0.45)]',
        secondary:
          'bg-surface-1 text-ink border border-hairline hover:bg-surface-2 hover:border-[#345C49]',
        ghost:
          'bg-transparent text-muted hover:text-ink hover:bg-surface-1/70 border border-transparent',
        felt:
          'bg-felt text-ink border border-[#2A6B50] hover:bg-[#144C36] hover:border-[#378263]',
      },
      size: {
        sm: 'h-9 px-3.5 text-[13px] rounded-md',
        md: 'h-11 px-5 text-sm rounded-lg',
        lg: 'h-12 px-6 text-[15px] rounded-lg',
        icon: 'h-10 w-10 rounded-lg',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export type ButtonVariantProps = VariantProps<typeof buttonVariants>;

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    ButtonVariantProps {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export interface LinkButtonProps
  extends AnchorHTMLAttributes<HTMLAnchorElement>,
    ButtonVariantProps {}

export function LinkButton({
  className,
  variant,
  size,
  ...props
}: LinkButtonProps) {
  return (
    <a
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
