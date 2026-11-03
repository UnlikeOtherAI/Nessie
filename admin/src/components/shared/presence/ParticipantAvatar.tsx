import type { Participant } from '../../../hooks/useCollaborationPresence'
import { identityRingRadius } from '../../../lib/identity-shape'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../AgentAvatar'
import { UserAvatar } from '../UserAvatar'

/**
 * A participant's picture, ringed in their presence colour.
 *
 * It is `UserAvatar` for a person and `AgentAvatar` for an agent — the two
 * resolvers that already decide which picture wins and already draw the one
 * `IdentityTile` — so the strip never composes a fifth avatar variant. The
 * ring is the participant colour, which `presenceColorFor` derives from the
 * id for a person and the avatar background supplies for an agent, so the
 * strip, the popover, the gutter bar and the grid overlay always agree.
 */
export const ParticipantAvatar = ({ muted = false, participant, ringGap = false, size }: {
  muted?: boolean
  participant: Pick<Participant, 'color' | 'isAgent' | 'name' | 'ref'>
  /** A 1 px gap in the surface colour outside the ring, for tiles that overlap. */
  ringGap?: boolean
  size: number
}) => {
  const { token } = useAuthSession()
  const ring = ringGap
    ? `0 0 0 2px ${participant.color}, 0 0 0 3px var(--main)`
    : `0 0 0 2px ${participant.color}`
  return (
    <span
      className="inline-flex flex-shrink-0"
      style={{ borderRadius: identityRingRadius(size), boxShadow: ring }}
    >
      {participant.isAgent ? (
        <AgentAvatar
          agent={{ id: participant.ref.id, name: participant.name }}
          agentId={participant.ref.id}
          muted={muted}
          size={size}
          token={token}
        />
      ) : (
        <UserAvatar
          className={muted ? 'opacity-60' : undefined}
          displayName={participant.name}
          size={size}
          token={token}
          userId={participant.ref.id}
        />
      )}
    </span>
  )
}
