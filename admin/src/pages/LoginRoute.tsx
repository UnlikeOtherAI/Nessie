import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { EntryHold } from '../providers/EntryStageProvider'
import { hasWebExternalAuthCallback, WEB_EXTERNAL_AUTH_LANDING_PATH } from '../lib/external-auth-callback'
import { openingTeamIdentity } from '../lib/opening-team'
import { readPendingExternalAuth } from '../lib/pkce'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { LoginPage } from './LoginPage'
import { hasInvitationReturn, readInvitationTarget } from '../lib/invitation-return'
import { readChatMessageTarget } from '../lib/chat-message-link'
import { InvitationTeamEntry } from './login/InvitationTeamEntry'

/**
 * The provider returns to /login because that exact URI is bound into its
 * authorization code (a sign-in that can finish on a team's own address is
 * delivered there instead and never reaches this route:
 * lib/tenant-session-handoff.ts), and the callback completes right here: while it is in
 * the address the interactive form is not mounted, and this route holds the
 * one waiting card (providers/EntryStageProvider.tsx) until the session lands or
 * the browser leaves for the team's own address. Completion is owned by the
 * always-mounted external-auth bridge, never by this screen.
 *
 * A code is spent once. A callback that is reloaded, or whose exchange never
 * answers, has nothing left to finish it, so once the wait has run long the
 * card offers the way back to this address without the code: the sign-in
 * page, or wherever a session that did land belongs.
 */
export const LoginRoute = () => {
  const location = useLocation()
  if (hasWebExternalAuthCallback(location.search)) return <ExternalAuthCallbackWaiting />
  if (new URLSearchParams(location.search).has('chat')) {
    const target = readChatMessageTarget(location.search)
    return <InvitationTeamEntry target={target} messagePath={target?.route} />
  }
  if (hasInvitationReturn(location.search)) {
    return <InvitationTeamEntry target={readInvitationTarget(location.search)} />
  }
  return <LoginPage />
}

const StartAgain = () => {
  const { t } = useTranslation('shell')
  return (
    <a className="admin-button admin-button-primary" href={WEB_EXTERNAL_AUTH_LANDING_PATH}>
      {t('tenantPortal.tryAgain')}
    </a>
  )
}
// One element for every render, as a wait's actions must be.
const startAgain = <StartAgain />

const ExternalAuthCallbackWaiting = () => {
  const session = useOptionalAuthSession()
  // Read once: completion clears the pending record before the page leaves,
  // and the card must keep the name it opened with.
  const [target] = useState(() => readPendingExternalAuth()?.targetTeam ?? null)
  return <EntryHold identity={openingTeamIdentity({ me: session?.me, target })} actions={startAgain} />
}
