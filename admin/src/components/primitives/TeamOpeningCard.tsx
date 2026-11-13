import type { ReactNode } from 'react'

import { EntryCard, EntryCardActions } from './EntryCard'
import type { EntryIdentity } from '../../lib/entry-stage-store'

/**
 * The waiting card. Its shape never changes: the team's picture, its name and
 * the status line have their places before they are known, so finding them
 * out moves nothing. Drawn by the entry stage
 * (components/overlays/EntryStageSurface.tsx) and, as static markup, by
 * `index.html` before the bundle runs; no screen renders it itself.
 *
 * The words are for the eye. The stage announces them from a live region of
 * its own, because one that arrives already holding its text is not read out.
 */
export const TeamOpeningCard = ({ identity, message, children }: {
  identity: EntryIdentity | null
  /** `null` while there are no words for this wait yet. */
  message: string | null
  /** A way out, shown once the wait has run long. */
  children?: ReactNode
}) => (
  <EntryCard identity={identity} landmark={false}>
    {message === null
      ? <span className="team-opening__message team-opening__pending" aria-hidden="true" />
      : <p className="team-opening__message" aria-hidden="true">{message}</p>}
    <span className="team-opening__progress" aria-hidden="true" />
    {children ? <EntryCardActions>{children}</EntryCardActions> : null}
  </EntryCard>
)
