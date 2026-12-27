import * as AccordionPrimitive from '@radix-ui/react-accordion';
import { Plus } from 'lucide-react';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '../../lib/utils';

export const Accordion = AccordionPrimitive.Root;

export function AccordionItem({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>) {
  return (
    <AccordionPrimitive.Item
      className={cn('border-b border-hairline', className)}
      {...props}
    />
  );
}

export function AccordionTrigger({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        className={cn(
          'group flex flex-1 items-center justify-between gap-6 py-5 text-left text-[15px] sm:text-base font-medium text-ink',
          'transition-colors duration-200 hover:text-gold',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface-0 rounded-sm',
          'cursor-pointer',
          className,
        )}
        {...props}
      >
        <span>{children}</span>
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-1 text-muted transition-[transform,border-color,color] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:border-[#345C49] group-hover:text-ink group-data-[state=open]:rotate-45 group-data-[state=open]:border-gold/50 group-data-[state=open]:text-gold"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
        </span>
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
}

export function AccordionContent({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content
      className="hp-accordion-content overflow-hidden text-sm sm:text-[15px] leading-relaxed text-muted"
      {...props}
    >
      <div className={cn('pb-6 pr-10', className)}>{children}</div>
    </AccordionPrimitive.Content>
  );
}
