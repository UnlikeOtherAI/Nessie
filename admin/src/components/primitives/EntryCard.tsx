import type { ReactNode } from 'react'

import { IdentityTile } from './IdentityTile'
import type { EntryIdentity } from '../../lib/entry-stage-store'
import { identityInitials } from '../../lib/identity-shape'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'

/**
 * The one card every way into a team is drawn on: the wait, a tenant's door,
 * the organisation's team list and a refusal. One shape and one place on the
 * screen, so a wait that ends in a door or a refusal changes what the card
 * holds, not where it is.
 *
 * `identity` is the subject of the card: a team, or the organisation whose
 * address this is. `null` keeps its place unfilled while it is not known yet;
 * leave it out for a card that has no subject.
 */
export const EntryCard = ({ identity, detail, landmark = true, children }: {
  identity?: EntryIdentity | null
  /** A second line under the name: the address the person opened. */
  detail?: string
  /** False where the card covers a page that already has its own `main`. */
  landmark?: boolean
  children?: ReactNode
}) => {
  const Screen = landmark ? 'main' : 'div'
  return (
    <Screen className="team-opening">
      <section className="team-opening__card">
        {identity === undefined ? null : identity ? <>
          <IdentityTile size={56} imageUrl={teamDirectoryImageUrl(identity.imageUrl ?? undefined)}
            label={identity.name} fit="contain" background="var(--accent-soft)" color="var(--accent)"
            fallback={{ kind: 'initials', text: identityInitials(identity.name) }} />
          <h1 className="team-opening__name" title={identity.name}>{identity.name}</h1>
        </> : <>
          <span className="team-opening__mark" aria-hidden="true" />
          <span className="team-opening__name team-opening__pending" aria-hidden="true" />
        </>}
        {detail ? <p className="team-opening__detail">{detail}</p> : null}
        {children}
      </section>
    </Screen>
  )
}

/** The actions under a card's message: one column, the main action first. */
export const EntryCardActions = ({ children }: { children: ReactNode }) => (
  <div className="team-opening__actions">{children}</div>
)

/**
 * An entry that could not finish: what happened, and the ways on. Every
 * refusal on the way into a team is this card, whichever step refused.
 */
export const EntryRefusal = ({ identity, detail, message, children }: {
  identity?: EntryIdentity | null
  detail?: string
  message: string
  /** The ways on: buttons and links, the main one first. */
  children?: ReactNode
}) => (
  <EntryCard identity={identity} detail={detail}>
    <p className="team-opening__message" role="alert">{message}</p>
    {children ? <EntryCardActions>{children}</EntryCardActions> : null}
  </EntryCard>
)
