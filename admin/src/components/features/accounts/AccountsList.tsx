import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import type { AccountRecord } from '@nessie/schemas'
import type { ReactNode } from 'react'

import { useTranslation } from 'react-i18next'

import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { AccountStatusPill } from './AccountStatusPill'
import { accountPagePath, agentsSummary, ownerLine } from './account-presentation'

/**
 * The one list of accounts (plan §6.2, §6.4): the same rows on Connected
 * accounts, on Company connections and on an integration's page — service,
 * account, a status sentence in the five words, who may use it, and the row
 * opens the account's own page. It lists what it is given; which accounts a
 * surface shows is that surface's read of `GET /api/v1/identity/accounts`.
 */

/**
 * The list is a fixed table, so a long sentence wraps inside the frame instead
 * of pushing the table sideways. Status and Agents have widths; Account takes
 * what they and the trailing Open column leave — all of it below `sm`, where
 * those two fold into it.
 */
type AccountsListProps = {
  accounts: AccountRecord[]
  empty: ReactNode
  label: string
  loading?: boolean
  /** Where a row opens, for a home that keeps its own accounts beneath it (Email addresses). */
  pathFor?: (account: AccountRecord) => string
  routeState?: unknown
}

const columns = (t: (key: string) => string): DataTableColumn<AccountRecord>[] => [
  {
    header: t('accountsPresentation.accountColumn'),
    key: 'account',
    render: (account) => {
      const owner = ownerLine(account)
      return (
        <div className="min-w-0">
          <div className="font-medium text-[color:var(--tx)] wrap-anywhere">{account.label}</div>
          <div className="text-xs text-[color:var(--tx3)] wrap-anywhere">
            {[account.serviceName, account.detail, owner].filter(Boolean).join(' · ')}
          </div>
          {/* Folded in here below `sm`, where the status and agents columns
              drop away — the remedy sentence with them, or a phone would show
              that an account stopped without saying what to do. */}
          <div className="mt-1 grid gap-1 sm:hidden">
            <div><AccountStatusPill status={account.status} /></div>
            {account.status.word === 'connected' ? null : (
              <p className="whitespace-normal text-xs text-[color:var(--tx2)]">{account.status.sentence}</p>
            )}
            <p className="text-xs text-[color:var(--tx3)]">{agentsSummary(account)}</p>
          </div>
        </div>
      )
    },
  },
  {
    header: t('accountsPresentation.statusColumn'),
    key: 'status',
    render: (account) => (
      <div className="grid gap-1">
        <div><AccountStatusPill status={account.status} /></div>
        {account.status.word === 'connected' ? null : (
          <p className="text-xs text-[color:var(--tx2)]">{account.status.sentence}</p>
        )}
      </div>
    ),
    secondary: true,
    width: '34%',
  },
  {
    header: t('accountsPresentation.agentsColumn'),
    key: 'agents',
    render: (account) => (
      <span className="text-xs text-[color:var(--tx2)]">{agentsSummary(account)}</span>
    ),
    secondary: true,
    width: '24%',
  },
]

export const AccountsList = ({
  accounts, empty, label, loading = false, pathFor = accountPagePath, routeState,
}: AccountsListProps) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  return (
    <DataTable
      columns={columns((key) => t(key))}
      empty={empty}
      expandable={false}
      label={label}
      layout="fixed"
      loading={loading}
      onRowClick={(account) => void navigate(settingsPath(pathFor(account)), { state: routeState })}
      rowActionLabel={(account) => t('accountsPresentation.openAccount', { name: account.label })}
      rowKey={(account) => account.id}
      rows={accounts}
      skeletonRows={3}
    />
  )
}
