import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { IdentityTile } from '../../primitives/IdentityTile'
import { CustomerAvatarFace } from './CustomerAvatarFace'
import { customerAvatarFace } from './customer-avatar'

/**
 * A customer's picture: the profile picture their network gave (Facebook,
 * Instagram) when one is stored, otherwise Nessie's generated face — one of
 * eight dark line faces on one of twelve vivid tones, fixed by the seed. The
 * face is also what shows while the picture loads and if it fails. Drawn
 * through the house identity tile, so the shape and size match every other
 * avatar; the accessible name is the customer's name, never the face.
 */
export const CustomerIdentityTile = ({ name, seed, pictureUrl = null, size = 30 }: {
  name: string
  /**
   * The contact's id wherever a contact exists — a list row, the Inbox, a
   * suggestion, the review — so one person wears one face everywhere and
   * keeps it through a merge into them. A stream no identity reached seeds
   * with its address, and a CRM record no contact holds with its scoped key.
   */
  seed: string
  /**
   * The stored network picture's authenticated path (`pictureUrl` on the
   * conversation, queue row or contact); absent for a CRM record, which has none.
   */
  pictureUrl?: string | null
  size?: number
}) => {
  const face = customerAvatarFace(seed)
  const token = useOptionalAuthSession()?.token ?? null
  // The bytes sit behind the bearer, so without one the picture is not asked for.
  const imageUrl = useAuthedObjectUrlFromPath(token ? pictureUrl : null, token)
  return (
    <IdentityTile
      className={`customer-avatar customer-avatar-tone-${face.tone}`}
      fallback={{ kind: 'icon', icon: <CustomerAvatarFace face={face.face} /> }}
      imageUrl={imageUrl}
      label={name}
      size={size}
    />
  )
}
