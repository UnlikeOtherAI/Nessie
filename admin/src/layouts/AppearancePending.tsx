import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryRetryButton } from '../components/primitives/EntryRetryButton'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { useTenantHost } from '../facades/team/tenant-host'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from '../providers/EntryStageProvider'
import { TenantSignInButton } from './tenant/tenant-brand'
import { openingTeamIdentity } from '../lib/opening-team'

/** Bounded startup wait before offering recovery actions (sign in or retry). */
export const APPEARANCE_PENDING_TIMEOUT_MS = 12_000

/**
 * What the appearance providers show in place of screens whose theme or
 * language is not resolved yet: a hold on the one waiting surface, or the
 * retry card when a required appearance read failed.
 *
 * The hold says nothing in words: the person's language is one of the things
 * still being resolved, and a visitor who is not signed in is not opening a
 * team. Session restoration is waited for here, before the tenant gate
 * exists, so on a known tenant's address this wait keeps the tenant's sign-in
 * within reach on the timeout screen, as the gate's own waits do, except while
 * an arriving entry is still being redeemed (docs/standards/team-hosts.md).
 * On the ordinary browser origin and in native shells, explicit sign-in retires
 * the pending ambient restore. Other appearance failures and incoming entries
 * keep their retry. A sign-in finishing on a team's address names the
 * organisation, then the team, on the card while it waits.
 */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  const { data: host } = useTenantHost()
  const session = useOptionalAuthSession()
  const arriving = Boolean(session?.incomingEntry?.isPending())
  const restartSignIn = session?.restartSignIn
  const canRestart = host?.kind === null && session?.startupSettled === false && !arriving
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), APPEARANCE_PENDING_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [])
  // A sign-in finishing on this team's address is the one wait here that
  // knows whose it is: the organisation from the address at once, and the
  // team it signed into as soon as the exchange answers.
  const signingIn = session?.incomingEntry?.kind === 'sign-in'
  const team = signingIn ? openingTeamIdentity({ me: session?.me }) : null
  const organisation = signingIn && host?.kind
    ? { name: host.organisation.name, imageUrl: host.organisation.iconUrl } : null
  if (!error && !expired) {
    return <EntryHold wordless identity={team ?? organisation} provisional={!team} hasDeadline />
  }
  return (
    <EntryRefusal message={t(expired ? 'forms.accessUnavailable' : 'forms.serviceUnavailable', { ns: 'common' })}>
      {host?.kind && !arriving ? <TenantSignInButton signInOrigin={host.signInOrigin} /> : null}
      {canRestart && restartSignIn ? (
        <button className="signin-cta signin-cta-primary" type="button" onClick={() => void restartSignIn()}>
          {t('tenantPortal.signIn', { ns: 'shell' })}
        </button>
      ) : null}
      <EntryRetryButton retry={arriving && session?.incomingEntry ? session.incomingEntry.retry
        : error && onRetry ? onRetry : () => window.location.reload()} />
    </EntryRefusal>
  )
}
