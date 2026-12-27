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
      <DialogPrimitive.Overlay className="hp-sheet-overlay fixed inset-0 z-50 bg-overlay" />
      <DialogPrimitive.Content
        className={cn(
          'hp-sheet-content hp-sheet-shadow fixed inset-y-0 right-0 z-50 flex w-[min(86vw,340px)] flex-col border-l border-border bg-bg p-6',
          'focus:outline-none',
          className,
        )}
        {...props}
      >
        <div className="flex items-center justify-between border-b border-border pb-4">
          <span className="font-display text-base font-semibold tracking-tight text-ink">
            Chip Glide
          </span>
          <DialogPrimitive.Close
            aria-label="メニューを閉じる"
            className="flex h-9 w-9 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
