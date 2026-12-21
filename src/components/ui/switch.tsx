import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Accessible sliding toggle backed by a native `<input type="checkbox" role="switch">`. */
export function Switch({ className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'role'>) {
  return (
    <span className={cn('group relative inline-flex h-[22px] w-10 shrink-0 items-center', className)}>
      <input
        type="checkbox"
        role="switch"
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none flex h-[22px] w-10 items-center rounded-full border border-[var(--border)] bg-muted px-0.5 transition-[background-color,border-color,box-shadow] duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] peer-checked:border-transparent peer-checked:bg-primary peer-focus-visible:shadow-[var(--control-glow)] peer-disabled:opacity-45"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-[3px] size-4 rounded-full bg-card shadow-[var(--shadow-xs)] transition-[transform,width] duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-active:peer-enabled:scale-95 peer-checked:translate-x-[18px] peer-checked:bg-primary-foreground"
      />
    </span>
  )
}
