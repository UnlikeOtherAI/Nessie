import { useSyncExternalStore } from 'react'
import { useOptionalAuthSession } from './AuthSessionProvider'
import { sectionFeatureEnabled } from '../navigation/section-feature-flags'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { readTeamContentContext, subscribeTeamContent } from '../lib/team-content-context'

/** Current viewer and page-layer admission shared by Finance readers and editors. */
export const useFinancePageAdmission = () => {
  const session = useOptionalAuthSession()
  const me = session?.me
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const covered = useOverlayLayerCovered()
  const enabled = Boolean(me?.context.teamId && sectionFeatureEnabled('finance', { isSuperAdmin: Boolean(me?.user.superAdmin) }))
  const identity = JSON.stringify([content.generation, me?.user.id, me?.session.sessionId,
    me?.context.organizationId, me?.context.teamId, enabled])
  return { enabled, identity, covered, principalId: me?.user.id, organizationId: me?.context.organizationId,
    teamId: me?.context.teamId }
}
