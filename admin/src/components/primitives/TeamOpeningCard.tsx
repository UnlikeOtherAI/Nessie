import type { ReactNode } from 'react'

import { IdentityTile } from './IdentityTile'
import { identityInitials } from '../../lib/identity-shape'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'

/** One waiting surface while a selected team is being opened. */
export const TeamOpeningCard = ({ name, imageUrl = null, message, children }: {
  name?: string
  imageUrl?: string | null
  message: string
  children?: ReactNode
}) => (
  <main className="team-opening">
    <section className="team-opening__card">
      {name ? <>
        <IdentityTile size={56} imageUrl={teamDirectoryImageUrl(imageUrl ?? undefined)} label={name} fit="contain"
          background="var(--accent-soft)" color="var(--accent)"
          fallback={{ kind: 'initials', text: identityInitials(name) }} />
        <h1 className="team-opening__name">{name}</h1>
      </> : null}
      <p className="team-opening__message" role="status" aria-live="polite">{message}</p>
      {children}
    </section>
  </main>
)
