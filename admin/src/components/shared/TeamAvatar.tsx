import { useTeamAvatarUrl } from '../../hooks/useTeamAvatarUrl'
import type { TeamAvatarSource } from '../../lib/team-avatar'
import { IdentityTile } from '../primitives/IdentityTile'
import { Icon } from '../primitives/icons'

type TeamAvatarProps = TeamAvatarSource & {
  label: string
  token: string | null
  // Rendered edge length in pixels.
  size?: number
  className?: string
  // Bumping this refetches after an upload/remove, whose new image lives at the
  // same URL and would otherwise be served from the browser cache.
  revision?: number
  // UOA's public, always-resolving team-avatar endpoint. It covers directory
  // entries that have not been materialised as local Nessie teams yet.
  imageUrl?: string
  // Shell identity surfaces use one public source with a stable provider-derived
  // version so a cached generated image cannot mask an upload. A positive
  // revision still asks the current-team relay after an upload or removal.
  directoryImageFirst?: boolean
  // A specific local team id makes the component use the membership-scoped
  // relay. `null` skips that relay so an unmaterialised SSO team can use
  // imageUrl (or the team icon when the public image is absent/broken); omitting the
  // id preserves the current-team endpoint used by settings.
  teamId?: string | null
}

const confirmTeamPicture = (url: string) => {
  if (!url.startsWith('https:') && !url.startsWith('http:')) return
  const worker = navigator.serviceWorker?.controller
  if (worker && new URL(worker.scriptURL).searchParams.get('nativeCache') === '1') {
    worker.postMessage({ type: 'nessie.team-picture.loaded', url })
  }
}

/**
 * UOA uploaded/provider pictures override the selected theme's team logo.
 * Generated UOA pictures yield to that logo; without one, the existing
 * directory/relay image or team icon applies. IdentityTile owns the rendering.
 */
export const TeamAvatar = ({
  label,
  token,
  size = 36,
  className,
  revision = 0,
  imageUrl,
  directoryImageFirst = false,
  teamId,
  themeLogo,
}: TeamAvatarProps) => {
  const url = useTeamAvatarUrl({ token, revision, imageUrl, directoryImageFirst, teamId, themeLogo })

  return (
    <IdentityTile
      background="var(--overlay)"
      className={className}
      color="var(--tx)"
      fallback={{ kind: 'icon', icon: <Icon name="team" size={size < 32 ? 'sm' : 'lg'} /> }}
      imageUrl={url}
      onImageLoad={confirmTeamPicture}
      fit={themeLogo && url?.startsWith('data:image/png;base64,') ? 'contain' : 'cover'}
      label={label}
      size={size}
    />
  )
}
