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
      className={cn('border-b border-border', className)}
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
          'group flex flex-1 items-center justify-between gap-6 py-5 text-left text-base font-medium text-ink',
          'transition-colors duration-200 hover:text-accent',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-subtle rounded-xs',
          'cursor-pointer',
          className,
        )}
        {...props}
      >
        <span>{children}</span>
        <Plus
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:text-ink group-data-[state=open]:rotate-45 group-data-[state=open]:text-accent"
          strokeWidth={1.75}
        />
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
      className="hp-accordion-content overflow-hidden text-[15px] leading-relaxed text-ink-secondary"
      {...props}
    >
      <div className={cn('pb-6 pr-8 max-w-[62ch]', className)}>{children}</div>
    </AccordionPrimitive.Content>
  );
}
