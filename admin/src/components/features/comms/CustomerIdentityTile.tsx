import { IdentityTile } from '../../primitives/IdentityTile'
import { customerAvatarFace, type CustomerAvatarFace } from './customer-avatar'

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  strokeWidth: 2.2,
}

const Eyes = ({ eyes }: { eyes: CustomerAvatarFace['eyes'] }) => {
  if (eyes === 'dots') {
    return <><circle cx="11.5" cy="13.5" fill="currentColor" r="2.1" /><circle cx="20.5" cy="13.5" fill="currentColor" r="2.1" /></>
  }
  if (eyes === 'arcs') {
    return <><path d="M9 14.5 Q11.5 11 14 14.5" {...stroke} /><path d="M18 14.5 Q20.5 11 23 14.5" {...stroke} /></>
  }
  return <><path d="M9.2 13.8 H13.8" {...stroke} /><path d="M18.2 13.8 H22.8" {...stroke} /></>
}

const Mouth = ({ mouth }: { mouth: CustomerAvatarFace['mouth'] }) => {
  if (mouth === 'smile') return <path d="M11.5 19.5 Q16 24.2 20.5 19.5" {...stroke} />
  if (mouth === 'open') return <ellipse cx="16" cy="21" fill="currentColor" rx="2.8" ry="2.3" />
  return <path d="M12.8 21 H19.2" {...stroke} />
}

/**
 * A customer's picture: Nessie's own generated face on one of eight tones,
 * drawn through the house identity tile so the shape and size match every
 * other avatar. The accessible name is the customer's name, never the face.
 */
export const CustomerIdentityTile = ({ name, seed, size = 30 }: {
  name: string
  /**
   * The contact's id wherever a contact exists — a list row, the Inbox, a
   * suggestion, the review — so one person wears one face everywhere and
   * keeps it through a merge into them. A stream no identity reached seeds
   * with its address, and a CRM record no contact holds with its scoped key.
   */
  seed: string
  size?: number
}) => {
  const face = customerAvatarFace(seed)
  return (
    <IdentityTile
      className={`customer-avatar customer-avatar-tone-${face.tone}`}
      fallback={{
        kind: 'icon',
        icon: (
          <svg aria-hidden="true" height="100%" viewBox="0 0 32 32" width="100%">
            <Eyes eyes={face.eyes} />
            <Mouth mouth={face.mouth} />
          </svg>
        ),
      }}
      imageUrl={null}
      label={name}
      size={size}
    />
  )
}
