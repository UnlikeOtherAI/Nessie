import { useCallback, useEffect, useRef, useState } from 'react'

import { teamKey, type Team } from '../../lib/teams'

export type TeamOpeningFailure = {
  organizationId: string
  userId: string | null
  accountSlot: string | null
  message: string
  needsCanonicalSignIn: boolean
}

export type TeamDeparture = 'document' | 'route'

/** The selected row owns this card until navigation, failure or browser Back. */
export const useTeamOpening = (authority: string | null = null) => {
  const [owner, setOwner] = useState(authority)
  const [openingTeam, setOpeningTeam] = useState<{ key: string; name: string; imageUrl: string | null } | null>(null)
  const [failure, setFailure] = useState<TeamOpeningFailure | null>(null)
  const pending = useRef(false)
  const generation = useRef(0)
  const mounted = useRef(true)
  const selectedAccount = useRef<string | null>(null)
  if (owner !== authority) {
    setOwner(authority)
    if (selectedAccount.current !== authority) {
      setOpeningTeam(null)
      setFailure(null)
      generation.current += 1
      pending.current = false
    }
    selectedAccount.current = null
  }
  const clear = useCallback(() => {
    generation.current += 1
    pending.current = false
    selectedAccount.current = null
    if (mounted.current) setOpeningTeam(null)
  }, [])
  const begin = useCallback((team: Team): number | null => {
    if (!mounted.current || pending.current) return null
    setFailure(null)
    // Only an explicitly picked account row may carry its opening across an account change.
    selectedAccount.current = team.account ? JSON.stringify([team.account.userId, team.account.slot]) : null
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
  const fail = useCallback((attempt: number, value: TeamOpeningFailure) => {
    if (isCurrent(attempt)) setFailure(value)
  }, [isCurrent])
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
  return { openingTeam, begin, complete, isCurrent, failure, fail }
}
