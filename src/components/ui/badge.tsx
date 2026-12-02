import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-caption font-medium whitespace-nowrap transition-colors',
  {
    variants: {
      variant: {
        default:
          'border-[var(--glass-border)] bg-[var(--button-fill)] text-foreground',
        secondary:
          'border-transparent bg-[var(--button-fill)] text-foreground',
        destructive:
          'border-transparent bg-destructive/12 text-destructive',
        outline:
          'border-[var(--hairline-control)] bg-transparent text-muted-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export default Badge;
