import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryRetryButton } from '../components/primitives/EntryRetryButton'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { useTenantHost } from '../facades/team/tenant-host'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from '../providers/EntryStageProvider'
import { useTenantWaitSignIn } from './tenant/tenant-brand'
import { isNativeShell } from '../lib/tenant-navigation'
import { openingTeamIdentity } from '../lib/opening-team'

/**
 * What the appearance providers show in place of screens whose theme or
 * language is not resolved yet: a hold on the one waiting surface, or the
 * retry card when a required appearance read failed.
 *
 * The hold says nothing in words: the person's language is one of the things
 * still being resolved, and a visitor who is not signed in is not opening a
 * team. Session restoration is waited for here, before the tenant gate
 * exists, so on a known tenant's address this wait keeps the tenant's sign-in
 * within reach once it has run long, as the gate's own waits do, except while
 * an arriving entry is still being redeemed (docs/standards/team-hosts.md).
 * On the ordinary browser origin, explicit sign-in retires the pending ambient
 * restore. Other appearance failures and incoming entries keep their retry.
 * A sign-in finishing on a team's address names the organisation, then the
 * team, on the card while it waits.
 */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  const { data: host } = useTenantHost()
  const session = useOptionalAuthSession()
  const arriving = Boolean(session?.incomingEntry?.isPending())
  const tenantSignIn = useTenantWaitSignIn(host?.kind ? host.signInOrigin : undefined, arriving)
  const restartSignIn = session?.restartSignIn
  const canRestart = host?.kind === null && session?.startupSettled === false && !arriving && !isNativeShell()
  const signIn = useMemo(() => tenantSignIn ?? (canRestart && restartSignIn
    ? <button className="signin-cta signin-cta-primary" type="button" onClick={() => void restartSignIn()}>
      {t('tenantPortal.signIn', { ns: 'shell' })}
    </button> : undefined), [canRestart, restartSignIn, t, tenantSignIn])
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), 30_000)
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
    return <EntryHold wordless identity={team ?? organisation} provisional={!team} actions={signIn} />
  }
  return (
    <EntryRefusal message={t(expired ? 'forms.accessUnavailable' : 'forms.serviceUnavailable', { ns: 'common' })}>
      {signIn}
      <EntryRetryButton retry={arriving && session?.incomingEntry ? session.incomingEntry.retry
        : error && onRetry ? onRetry : () => window.location.reload()} />
    </EntryRefusal>
  )
}
