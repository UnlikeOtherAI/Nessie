import type { ReactNode } from 'react'

import { EntryCard, EntryCardActions, type EntryCardIdentity } from './EntryCard'

/**
 * The waiting card. Its shape never changes: the team's picture and name have
 * their places before they are known, so finding them out moves nothing.
 * Drawn by the entry stage (layouts/entry/EntryStage.tsx) and, as static
 * markup, by `index.html` before the bundle runs; no screen renders it itself.
 */
export const TeamOpeningCard = ({ identity, message, landmark, children }: {
  identity: EntryCardIdentity | null
  message: string
  landmark?: boolean
  /** A way out, shown once the wait has run long. */
  children?: ReactNode
}) => (
  <EntryCard identity={identity} busy landmark={landmark}>
    <p className="team-opening__message" role="status" aria-live="polite">{message}</p>
    <span className="team-opening__progress" aria-hidden="true" />
    {children ? <EntryCardActions>{children}</EntryCardActions> : null}
  </EntryCard>
)
