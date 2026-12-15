import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { IdentityTile } from '../../primitives/IdentityTile'
import { listingInitials } from './agent-store-view'

type ListingAvatarProps = {
  /** A Nessie-served path under the listing's own visibility, or nothing. */
  avatarUrl: string | null
  backgroundColor: string | null
  name: string
  size: number
}

/**
 * A listing's picture, or its initials. The picture belongs to the listing —
 * a copy made when the version was prepared — never to the agent it came from,
 * so it is read from the listing's own address with the session token, the way
 * an app's mark is (see `AppIcon` for why an `<img src>` cannot do this).
 */
export const ListingAvatar = ({ avatarUrl, backgroundColor, name, size }: ListingAvatarProps) => {
  const { token } = useAuthSession()
  const objectUrl = useAuthedObjectUrlFromPath(avatarUrl, token)

  return (
    <IdentityTile
      background={backgroundColor ?? 'var(--panel-soft)'}
      color="var(--tx2)"
      fallback={{ kind: 'initials', text: listingInitials(name) }}
      imageUrl={objectUrl}
      label={name}
      size={size}
    />
  )
}
