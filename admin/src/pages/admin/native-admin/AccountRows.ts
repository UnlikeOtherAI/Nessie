import type { AccountRecord } from '@nessie/schemas'
import { useLocation } from 'react-router-dom'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { accountPagePath, agentsSummary, ownerLine, statusWordLabel } from '../../../components/features/accounts/account-presentation'

export function useAccountRows() {
  const open = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { state } = useLocation()
  return (accounts: readonly AccountRecord[], pathFor: (account: AccountRecord) => string = accountPagePath) =>
    accounts.map((account, index): AdminItem => {
      const service = [account.serviceName, account.detail, ownerLine(account)].filter(Boolean).join(' · ')
      const help = account.status.word === 'connected' ? null : account.status.sentence
      return { id: 'account-' + index, kind: 'row', label: account.label, meta: statusWordLabel(account.status.word),
        detail: [service, help, agentsSummary(account)].filter(Boolean).join('\n'),
        run: () => void open(settingsPath(pathFor(account)), { state }) }
    })
}
