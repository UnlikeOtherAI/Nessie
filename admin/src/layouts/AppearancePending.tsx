import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { useTenantHost } from '../facades/team/tenant-host'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from '../providers/EntryStageProvider'
import { useTenantWaitSignIn } from './tenant/tenant-brand'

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
 * Without it the card offers a reload, as it does for every wait that has no
 * way out of its own.
 */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  const { data: host } = useTenantHost()
  const arriving = Boolean(useOptionalAuthSession()?.incomingEntry?.isPending())
  const signIn = useTenantWaitSignIn(host?.kind ? host.signInOrigin : undefined, arriving)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [])
  if (!error && !expired) return <EntryHold wordless actions={signIn} />
  return (
    <EntryRefusal message={t(expired ? 'forms.accessUnavailable' : 'forms.serviceUnavailable', { ns: 'common' })}>
      {signIn}
      <button className="admin-button admin-button-primary" type="button"
        onClick={error && onRetry ? onRetry : () => window.location.reload()}>
        {t('tenantPortal.tryAgain', { ns: 'shell' })}
      </button>
    </EntryRefusal>
  )
}
