import { useTranslation } from 'react-i18next'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { useTenantHost } from '../facades/team/tenant-host'
import { useOptionalAuthSession } from '../providers/AuthSessionProvider'
import { EntryHold } from './entry/EntryStage'
import { TenantSignInButton } from './tenant/tenant-brand'

/**
 * What the appearance providers show in place of screens whose theme or
 * language is not resolved yet: a hold on the one waiting surface, or the
 * retry card when a required appearance read failed.
 *
 * Session restoration is waited for here, before the tenant gate exists. On a
 * known tenant's address that wait keeps the tenant's sign-in within reach
 * once it has run long, as the gate's own waits do, except while an arriving
 * entry is still being redeemed (docs/standards/team-hosts.md).
 */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  const { data: host } = useTenantHost()
  const arriving = Boolean(useOptionalAuthSession()?.incomingEntry?.isPending())
  if (!error) {
    return <EntryHold actions={host?.kind && !arriving
      ? <TenantSignInButton signInOrigin={host.signInOrigin} /> : undefined} />
  }
  return (
    <EntryRefusal message={t('forms.serviceUnavailable', { ns: 'common' })}>
      <button className="admin-button admin-button-secondary" type="button" onClick={onRetry}>
        {t('tenantPortal.tryAgain', { ns: 'shell' })}
      </button>
    </EntryRefusal>
  )
}
