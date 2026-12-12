import type { ReactNode } from 'react'

// A flat divider-only list — deliberately not `RowList`, which draws its own
// bordered box outside a Card. The prototype has no boxes here, only thin
// row dividers.
export const FlatList = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y divide-[color:var(--sep)]">{children}</ul>
)

export const EmptyLine = ({ children }: { children: string }) => (
  <p className="text-sm text-[color:var(--tx2)]">{children}</p>
)
