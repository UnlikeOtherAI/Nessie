import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { TeamOpeningCard } from '../components/primitives/TeamOpeningCard'
import { hasWebExternalAuthCallback } from '../lib/external-auth-callback'
import { openingTeamIdentity } from '../lib/opening-team'
import { readPendingExternalAuth } from '../lib/pkce'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { LoginPage } from './LoginPage'
import { hasInvitationReturn, readInvitationTarget } from '../lib/invitation-return'
import { InvitationTeamEntry } from './login/InvitationTeamEntry'

/**
 * The provider returns to /login because that exact URI is bound into its
 * authorization code, and the callback completes right here: while it is in
 * the address the interactive form is not mounted, and the one waiting card
 * stands in for it until the session lands or the browser leaves for the
 * team's own address. Completion is owned by the always-mounted external-auth
 * bridge, never by this screen.
 */
export const LoginRoute = () => {
  const location = useLocation()
  if (hasWebExternalAuthCallback(location.search)) return <ExternalAuthCallbackWaiting />
  if (hasInvitationReturn(location.search)) {
    return <InvitationTeamEntry target={readInvitationTarget(location.search)} />
  }
  return <LoginPage />
}

const ExternalAuthCallbackWaiting = () => {
  const { t } = useTranslation('shell')
  const session = useOptionalAuthSession()
  // Read once: completion clears the pending record before the page leaves,
  // and the card must keep the name it opened with.
  const [target] = useState(() => readPendingExternalAuth()?.targetTeam ?? null)
  const opening = openingTeamIdentity({ me: session?.me, target })
  return <TeamOpeningCard name={opening.name} imageUrl={opening.imageUrl} message={t('tenantPortal.openingTeam')} />
}
