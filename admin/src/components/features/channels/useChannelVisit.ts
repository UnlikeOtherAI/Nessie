import { useLayoutEffect, useMemo, useRef } from 'react'
import { isCurrentTeamContent } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'

/** Returning to the same room starts another visit, even if the component stayed mounted. */
export const useChannelVisit = (scope: string | null) => {
  const team = useTeamContentContext()
  const active = useRef<symbol | null>(null)
  const visit = useMemo(() => {
    const id = Symbol(scope ?? undefined)
    return { id, team, isOpen: () => active.current === id && isCurrentTeamContent(team) }
  }, [scope, team])
  useLayoutEffect(() => {
    active.current = visit.id
    return () => { active.current = null }
  }, [visit])
  return visit
}
