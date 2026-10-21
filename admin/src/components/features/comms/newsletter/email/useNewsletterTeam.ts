import { useMemo } from 'react'

import { useTeamAvatarRevision } from '../../../../../facades/team/hooks'
import { useTeamAvatarUrl } from '../../../../../hooks/useTeamAvatarUrl'
import { teamsFromMe } from '../../../../../lib/teams'
import { useAuthSession } from '../../../../../providers/AuthSessionProvider'

/**
 * Whose newsletter this is: the selected team's name and its picture, which
 * the Team logo block and every footer carry. The picture is the team's own
 * (Admin › Team); nothing is uploaded for a newsletter.
 */
export const useNewsletterTeam = (enabled = true): { logoUrl: string | null; name: string } => {
  const { me, token } = useAuthSession()
  // A local install names the team by the session's own; UnlikeOtherAI's directory marks it active.
  const team = useMemo(() => teamsFromMe(me).find((entry) =>
    entry.active || entry.teamId === me?.context.teamId) ?? null, [me])
  const revision = useTeamAvatarRevision()
  const logoUrl = useTeamAvatarUrl({
    directoryImageFirst: true, enabled, imageUrl: team?.avatarImageUrl, revision, token,
  })
  return { logoUrl, name: team?.label ?? '' }
}
