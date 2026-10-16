import { useTeamAvatarUrl, type TeamAvatarSource } from '../../lib/team-avatar'
export { TEAM_AVATAR_PATH, teamAvatarPath } from '../../lib/team-avatar'
import { IdentityTile } from './IdentityTile'
import { identityInitials } from '../../lib/identity-shape'

type TeamAvatarProps = TeamAvatarSource & {
  // Initials are the final fallback when neither UOA nor the theme supplies an image.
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
  // The team directory and native chrome both draw this public URL. Shell
  // identity surfaces set this so a generated picture keeps one style rather
  // than a second resolver's. The current team (no teamId) still asks the
  // relay and keeps an uploaded/provider answer, because UOA caches the public
  // generated picture for a day; a positive revision refetches that relay
  // after an upload or removal.
  directoryImageFirst?: boolean
  // A specific local team id makes the component use the membership-scoped
  // relay. `null` skips that relay so an unmaterialised SSO team can use
  // imageUrl (or initials when the public image is absent/broken); omitting the
  // id preserves the current-team endpoint used by settings.
  teamId?: string | null
}

/**
 * UOA uploaded/provider pictures override the selected theme's team logo.
 * Generated UOA pictures yield to that logo; without one, the existing
 * directory/relay image and initials apply. IdentityTile owns the rendering.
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
      fallback={{ kind: 'initials', text: identityInitials(label, 'W') }}
      imageUrl={url}
      fit={themeLogo && url?.startsWith('data:image/png;base64,') ? 'contain' : 'cover'}
      label={label}
      size={size}
    />
  )
}
