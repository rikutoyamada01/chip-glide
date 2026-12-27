import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '../../lib/utils';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;
export const SheetTitle = DialogPrimitive.Title;
export const SheetDescription = DialogPrimitive.Description;

export function SheetContent({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="hp-sheet-overlay fixed inset-0 z-50 bg-[#040B08]/75 backdrop-blur-xs" />
      <DialogPrimitive.Content
        className={cn(
          'hp-sheet-content fixed inset-y-0 right-0 z-50 flex w-[min(86vw,340px)] flex-col border-l border-hairline bg-surface-0 p-6 shadow-2xl',
          'focus:outline-none',
          className,
        )}
        {...props}
      >
        <div className="flex items-center justify-between border-b border-hairline pb-4">
          <span className="font-display text-sm font-semibold tracking-[0.14em] text-ink">
            CHIP GLIDE
          </span>
          <DialogPrimitive.Close
            aria-label="メニューを閉じる"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-surface-1 text-muted transition-colors hover:border-[#345C49] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
