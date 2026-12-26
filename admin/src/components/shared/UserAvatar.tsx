import { useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import { userKeys } from '../../facades/users/keys'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthedObjectUrl, useAuthedObjectUrlFromPath } from '../../hooks/useAuthedFile'
import { AvatarBadges } from './AvatarBadges'
import { IdentityTile } from '../primitives/IdentityTile'
import { userAvatarInitials } from '../../lib/avatar'
import { PersonPictureContext } from './person-picture'

// Everything that can identify a picture for a user. Precedence: the picture
// UnlikeOtherAI holds for them, then a locally uploaded attachment, then the
// provider (Google) picture, then initials.
export type AvatarSources = {
  avatarAttachmentId?: string
  avatarUrl?: string
  // Nessie user id. It resolves the UnlikeOtherAI-hosted avatar through the API
  // relay, so passing it upgrades the picture wherever it is available.
  userId?: string
  // UOA subject, for people named only by UOA — a team roster row may have
  // no local user row at all. It resolves the same picture through the
  // roster-scoped relay, which is why the two are alternatives, never a chain:
  // both end at the one image UOA holds for that person.
  uoaSub?: string
  // Bumping this refetches the relay after the signed-in person changes their
  // UOA picture, which lives at the same URL and would otherwise be served from
  // the browser cache. Only surfaces that can trigger that change pass it.
  revision?: number
}

/**
 * Pick the picture, given whatever the two authenticated byte endpoints have
 * resolved so far. UnlikeOtherAI comes first because it owns the profile of
 * everyone who signs in through it: a local upload can no longer sit on top of
 * the picture the person manages there. It stays in the chain for deployments
 * with no UOA, where the relay simply answers 404.
 *
 * Gravatar used to be the last image source. It is gone: it is derived from the
 * email address, which is UOA's data, and it leaked every member's address hash
 * to a third party to render a fallback that initials already cover.
 */
export const resolveAvatarSource = (
  sources: Pick<AvatarSources, 'avatarUrl'>,
  resolved: { customUrl: string | null; uoaUrl: string | null },
): string | null =>
  resolved.uoaUrl ?? resolved.customUrl ?? sources.avatarUrl ?? null

/**
 * Which authenticated relay serves this person's UnlikeOtherAI picture. A
 * Nessie user id goes through the organization-scoped relay; a person known
 * only by UOA subject (a team roster row with no local user) goes through
 * the roster-scoped one, which checks the subject against the same roster the
 * Members page is served from before relaying any bytes.
 */
export const uoaAvatarPath = (
  sources: Pick<AvatarSources, 'userId' | 'uoaSub'>,
): string | null => {
  if (sources.userId) return `/api/v1/identity/users/${sources.userId}/avatar`
  if (sources.uoaSub) {
    return `/api/v1/identity/team/members/${encodeURIComponent(sources.uoaSub)}/avatar`
  }
  return null
}

// Resolve the best avatar URL. The first two sources are authenticated byte
// endpoints fetched as object URLs; until one resolves (or if it fails — an
// unlinked user answers 404) the next source is used, and ultimately `null`
// (the caller renders initials).
export const useResolvedAvatarUrl = (
  sources: AvatarSources,
  token: string | null,
): string | null => {
  const { data: liveRevision } = useQuery({ queryKey: userKeys.avatarRevision(sources.userId ?? sources.uoaSub ?? ''),
    enabled: false, initialData: 0, queryFn: () => 0 })
  const revision = (sources.revision ?? 0) + liveRevision
  const relayPath = token ? uoaAvatarPath(sources) : null
  const uoaUrl = useAuthedObjectUrlFromPath(
    relayPath && revision ? `${relayPath}?v=${revision}` : relayPath,
    token,
  )
  // UOA takes precedence over legacy attachment avatars; skip fetching or
  // retaining a second blob once the UOA avatar resolves.
  const customUrl = useAuthedObjectUrl(uoaUrl ? null : (sources.avatarAttachmentId ?? null), token)
  return resolveAvatarSource(sources, {
    customUrl: !uoaUrl && sources.avatarAttachmentId ? customUrl : null,
    uoaUrl,
  })
}

type UserAvatarProps = AvatarSources & {
  displayName: string | null
  token: string | null
  // Rendered edge length in pixels.
  size?: number
  className?: string
  // Overlay the user's presence dot / active-status emoji. Both need `userId`.
  focusPresence?: boolean
  showPresence?: boolean
  showStatus?: boolean
  // Background the avatar sits on (for the badges' separating ring).
  ringColor?: string
  presenceRingWidth?: number
}

// A person's picture. Resolution (UnlikeOtherAI > local upload > Google >
// initials) lives here; the tile itself is the shared `IdentityTile`, so a
// person, an agent and a team are the same shape at the same size.
// Presence + active-status badges are opt-in. An interface with its own way of
// drawing a person (Nessie Family) gives it through `PersonPictureContext`.
export const UserAvatar = (props: UserAvatarProps) => {
  const draw = useContext(PersonPictureContext)
  if (!draw) return <UserTile {...props} />
  const { avatarAttachmentId, avatarUrl, displayName, revision, size = 32, uoaSub, userId } = props
  return draw({ avatarAttachmentId, avatarUrl, displayName, revision, size, uoaSub, userId })
}

const UserTile = ({
  displayName,
  token,
  size = 32,
  className,
  focusPresence,
  showPresence,
  showStatus,
  ringColor,
  presenceRingWidth,
  ...sources
}: UserAvatarProps) => {
  const url = useResolvedAvatarUrl(sources, token)
  const label = userDisplayLabel(displayName)

  const tile = (
    <IdentityTile
      background="color-mix(in srgb, currentColor 10%, transparent)"
      className={className}
      color="inherit"
      fallback={{ kind: 'initials', text: userAvatarInitials(label) }}
      imageUrl={url}
      label={label}
      size={size}
    />
  )

  if (!sources.userId || (!showPresence && !showStatus)) {
    return tile
  }

  return (
    <AvatarBadges
      ringColor={ringColor}
      ringWidth={presenceRingWidth}
      focusPresence={focusPresence}
      showPresence={showPresence}
      showStatus={showStatus}
      size={size}
      userId={sources.userId}
    >
      {tile}
    </AvatarBadges>
  )
}
