import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import { GoogleConnect } from '../../components/features/google/GoogleConnect'
import { GmailTransferRequests } from '../../components/features/mailbox-connections/GmailTransferRequests'
import { Dialog } from '../../components/shared/Dialog'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useAccounts } from '../../facades/accounts/hooks'
import { useConnectionLanding } from '../../components/features/comms/useConnectionLanding'

const keepGooglePage = () => undefined

export const GooglePage = () => {
  const { t } = useTranslation('settingsConnections')
  const { t: settingsT } = useTranslation('settings')
  const { state } = useLocation()
  const accounts = useAccounts('me')
  const rows = (accounts.data?.accounts ?? []).filter((account) => account.kind === 'comms' && account.service === 'google')
  const [connecting, setConnecting] = useState(false)
  const { notice } = useConnectionLanding('mail', keepGooglePage)

  return (
    <SettingsPanel
      actions={rows.length > 0 ? [{
        id: 'connect-google', label: t('googlePage.connect'), onSelect: () => setConnecting(true),
        primary: true, priority: 100,
      }] : []}
      eyebrow={settingsT('security.yourSettings')}
      subtitle={<p className="text-sm text-[color:var(--tx2)]">{t('googlePage.description')}</p>}
      title="Google"
    >
      <div className="settings-content-stack">
        <GmailTransferRequests />
        {notice ? <p role="status">{notice.message}</p> : null}
        <QueryState errorLabel={t('page.accountListError')} loadingLabel={t('page.accountListLoading')} query={accounts}>
          {() => rows.length > 0
            ? <AccountsList accounts={rows} empty={null} label={t('googlePage.accounts')} routeState={state} />
            : <GoogleConnect />}
        </QueryState>
      </div>
      <Dialog description={t('googlePage.description')} onClose={() => setConnecting(false)} open={connecting} title={t('googlePage.connect')}>
        <div className="p-4"><GoogleConnect /></div>
      </Dialog>
    </SettingsPanel>
  )
}
