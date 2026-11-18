import { useEffect, useState } from 'react'
import { TeamEntryFailure } from '../../components/primitives/TeamEntryFailure'
import { EntryHold, useEntryDeparture } from '../../providers/EntryStageProvider'
import { fetchInvitationApp } from '../../facades/team/invitations'
import { createApiClient } from '../../lib/api-client'
import { readTenantHandoffUrl } from '../../lib/browser-handoff'
import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import type { InvitationTarget } from '../../lib/invitation-return'
import { openingTeamIdentity } from '../../lib/opening-team'
import { clearPendingExternalAuthMatching, matchesRetry,
  readPendingExternalAuth, rememberTeamAuthorizationRetry } from '../../lib/pkce'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { useTheme } from '../../providers/ThemeProvider'
import { LoginPage } from '../LoginPage'

type InvitationAttempt = { key: string; result: Promise<void> }
// Applying the selected session can remount this view while its appearance
// resolves. Keep one document-local operation across that presentation change.
let invitationAttempt: InvitationAttempt | null = null

/** The accepted team owns entry until live membership and its destination are verified. */
export const InvitationTeamEntry = ({ target }: { target: InvitationTarget | null }) => {
  const { me, sessionState, startupSettled, token,
    readCurrentUserId, readCurrentAccountSlot, switchUoaTeam } = useAuthSession()
  const depart = useEntryDeparture()
  const { signInTheme } = useTheme()
  const landInTeam = useTeamSwitchNavigation()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [returnedFromHistory, setReturnedFromHistory] = useState(false)
  const organizationId = target?.organizationId
  const teamId = target?.teamId
  const userId = me?.user.id
  const providerId = me?.auth.providerId
  // Somebody who has just joined a family starts at its setup: their own
  // email and calendar, or only Welcome for a child. The team's interface is
  // read from the person's own directory, never from the invitation link.
  const landingPath = me?.uoaTeams?.some((team) => team.organizationId === organizationId
    && team.teamId === teamId && team.interface === 'family') ? FAMILY_SETUP_PATH : undefined

  useEffect(() => {
    const leave = () => { invitationAttempt = null }
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      invitationAttempt = null
      setRetry(0)
      setFailed(true)
      setReturnedFromHistory(true)
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', restore)
    }
  }, [])

  useEffect(() => {
    if (!organizationId || !teamId || !userId || sessionState !== 'authenticated'
      || startupSettled === false || returnedFromHistory) return
    const slot = readCurrentAccountSlot()
    const href = window.location.href
    const key = JSON.stringify([organizationId, teamId, userId, slot, href])
    let abandoned = false
    if (invitationAttempt?.key !== key) {
      const pending = readPendingExternalAuth()
      // Back from hosted authorization is a cancellation, including when the
      // browser reloads this document instead of restoring its page cache.
      if (retry === 0 && pending?.sourceUserId === userId && pending.providerId === providerId
        && pending.targetTeam?.organizationId === organizationId && pending.targetTeam.teamId === teamId) {
        clearPendingExternalAuthMatching(pending.state)
        rememberTeamAuthorizationRetry(pending)
        setFailed(true)
        return
      }
      setFailed(false)
      const current: InvitationAttempt = { key, result: Promise.resolve() }
      invitationAttempt = current
      const isCurrent = () => invitationAttempt === current && window.location.href === href
        && readCurrentUserId() === userId && readCurrentAccountSlot() === slot
      current.result = (async () => {
        // An invitation to a team of the other app is accepted there: its own
        // sign-in, never this session (docs/standards/two-apps.md). Unanswered,
        // the switch below goes on, and the server refuses a team of the other app.
        const elsewhere = token
          ? await fetchInvitationApp(createApiClient(token), { organizationId, teamId }).catch(() => null) : null
        if (elsewhere) {
          if (isCurrent()) depart(elsewhere, { replace: true })
          return
        }
        let handoffUrl: string | null
        try {
          // The URL is only a request. UOA's live membership and exact-team
          // authorization remain the authority, including after revocation.
          handoffUrl = readTenantHandoffUrl(await switchUoaTeam({ organizationId, teamId, browserHandoff: true }))
        } catch (error) {
          if (!isCurrent()) return
          if (classifyTeamSwitchFailure(error) !== 'reauthorize' || !providerId
            || (retry === 0 && matchesRetry({ providerId, targetTeam: { organizationId, teamId } }))) throw error
          await startTeamSwitchReauthorization({
            providerId, sourceUserId: userId, targetTeam: { organizationId, teamId }, theme: signInTheme, isCurrent,
          })
          return
        }
        if (isCurrent()) await landInTeam(teamId, landingPath, isCurrent, handoffUrl)
      })()
    }
    const current = invitationAttempt
    void current.result.catch(() => {
      if (!abandoned && invitationAttempt === current) setFailed(true)
    })
    return () => {
      abandoned = true
      if (window.location.href !== href && invitationAttempt === current) invitationAttempt = null
    }
  }, [organizationId, teamId, userId, providerId, sessionState, startupSettled, retry, returnedFromHistory,
    readCurrentAccountSlot, readCurrentUserId, switchUoaTeam, landInTeam, signInTheme, landingPath, token, depart])

  if (!target || failed) return <TeamEntryFailure onRetry={target ? () => {
    invitationAttempt = null
    setReturnedFromHistory(false)
    setRetry((value) => value + 1)
  } : undefined} />
  if (sessionState === 'unauthenticated') return <LoginPage />
  return <EntryHold identity={openingTeamIdentity({ me, target })} />
}
