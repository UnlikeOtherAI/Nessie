import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { useTenantHost } from '../facades/team/tenant-host'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from '../providers/EntryStageProvider'
import { TenantSignInButton } from './tenant/tenant-brand'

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
 */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  const { data: host } = useTenantHost()
  const arriving = Boolean(useOptionalAuthSession()?.incomingEntry?.isPending())
  const signInOrigin = host?.kind ? host.signInOrigin : undefined
  const signIn = useMemo(() => (signInOrigin === undefined || arriving
    ? undefined : <TenantSignInButton signInOrigin={signInOrigin} />), [arriving, signInOrigin])
  if (!error) return <EntryHold wordless actions={signIn} />
  return (
    <EntryRefusal message={t('forms.serviceUnavailable', { ns: 'common' })}>
      <button className="admin-button admin-button-primary" type="button" onClick={onRetry}>
        {t('tenantPortal.tryAgain', { ns: 'shell' })}
      </button>
    </EntryRefusal>
  )
}
