import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { accountPagePath } from '../../components/features/accounts/account-presentation'
import { Notice } from '../../components/primitives/Notice'
import { useAccounts } from '../../facades/accounts/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/**
 * A Gmail shared with the team stops when its owner's Google grant is gone or
 * the owner no longer has the team: the channel says so instead of going
 * quiet. Reconnecting is the owner's own sign-in, so the button opens their
 * Google account, found among the viewer's own accounts by this address;
 * anyone else is told who can fix it, and a manager can still disconnect.
 */
export const SharedMailReconnectNotice = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const navigate = useOpenRoute()
  const lost = endpoint.status !== 'disconnected' && endpoint.connection?.status === 'needs_reauthorization'
  const own = useAccounts('me', lost)
  if (!lost) return null
  const address = endpoint.address.toLowerCase()
  const account = own.data?.accounts.find((row) => row.kind === 'comms' && row.service === 'google'
    && row.label.toLowerCase() === address)
  return (
    <Notice className="my-3" role="status" tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 flex-1">
          {t('accounts.sharedMail.needsReconnecting')}
          {account ? '' : ` ${t('accounts.sharedMail.askOwner')}`}
        </span>
        {account ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => void navigate(accountPagePath(account))}
            type="button"
          >
            {t('accounts.meta.reconnect')}
          </button>
        ) : null}
      </div>
    </Notice>
  )
}
