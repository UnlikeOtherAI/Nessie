import type { ReactNode } from 'react'

/** Where a later tranche's part goes, until it is built: a plain line, nothing that looks finished. */
export const SlotPlaceholder = ({ children, testId }: { children: ReactNode; testId: string }) => (
  <div className="flex min-h-24 flex-1 items-center justify-center rounded-[var(--surface-radius)] border border-dashed
    border-[color:var(--sep)] p-6 text-sm text-[color:var(--tx3)]" data-testid={testId}>
    {children}
  </div>
)
