import { useSyncExternalStore } from 'react'
import { useOptionalAuthSession } from './AuthSessionProvider'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { readTeamContentContext, subscribeTeamContent } from '../lib/team-content-context'

/** Current viewer and page-layer admission shared by Finance readers and editors. */
export const useFinancePageAdmission = () => {
  const session = useOptionalAuthSession()
  const me = session?.me
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const covered = useOverlayLayerCovered()
  const sectionAllowed = me?.context.allowedSections?.includes('finance') !== false
  const enabled = Boolean(sectionAllowed && me?.context.teamId && me.context.teamInterface !== 'family')
  const identity = JSON.stringify([content.generation, me?.user.id, me?.session.sessionId,
    me?.context.organizationId, me?.context.teamId, enabled])
  return { enabled, employee: sectionAllowed && Boolean(me?.context.teamId), identity, covered,
    principalId: me?.user.id, organizationId: me?.context.organizationId,
    teamId: me?.context.teamId }
}
