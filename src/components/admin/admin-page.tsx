import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function AdminPage({ width = 'wide', className, ...props }: ComponentProps<'section'> & { width?: 'wide' | 'narrow' }) {
  return <section data-slot="admin-page" className={cn(
    'mx-auto grid w-full min-w-0 gap-5',
    width === 'narrow' ? 'max-w-[1080px]' : 'max-w-[1360px]', className,
  )} {...props} />
}
