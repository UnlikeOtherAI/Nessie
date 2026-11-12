import { useCallback, useEffect, useRef, useState } from 'react'

import { teamKey, type Team } from '../../lib/teams'

export type TeamDeparture = 'document' | 'route'

/**
 * The selected row owns this card until navigation, failure or browser Back.
 * `departing` is whether the document has been told to leave: a departure the
 * browser never made ends the opening, so the screen comes back.
 */
export const useTeamOpening = (departing = false) => {
  const [openingTeam, setOpeningTeam] = useState<{ key: string; name: string; imageUrl: string | null } | null>(null)
  const pending = useRef(false)
  const generation = useRef(0)
  const mounted = useRef(true)
  const clear = useCallback(() => {
    generation.current += 1
    pending.current = false
    if (mounted.current) setOpeningTeam(null)
  }, [])
  const begin = useCallback((team: Team): number | null => {
    if (!mounted.current || pending.current) return null
    pending.current = true
    generation.current += 1
    setOpeningTeam({ key: teamKey(team), name: team.label, imageUrl: team.avatarImageUrl ?? null })
    return generation.current
  }, [])
  const complete = useCallback((attempt: number, departure: TeamDeparture | undefined) => {
    if (attempt !== generation.current) return
    if (departure !== 'document') clear()
  }, [clear])
  const isCurrent = useCallback((attempt: number): boolean =>
    mounted.current && pending.current && attempt === generation.current, [])
  useEffect(() => {
    mounted.current = true
    const returned = (event: PageTransitionEvent) => { if (event.persisted) clear() }
    window.addEventListener('pageshow', returned)
    return () => {
      window.removeEventListener('pageshow', returned)
      mounted.current = false
      pending.current = false
      generation.current += 1
    }
  }, [clear])
  const wasDeparting = useRef(false)
  useEffect(() => {
    if (wasDeparting.current && !departing) clear()
    wasDeparting.current = departing
  }, [clear, departing])
  return { openingTeam, begin, complete, isCurrent }
}
