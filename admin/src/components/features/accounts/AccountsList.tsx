import type { AccountRecord } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { AccountStatusPill } from './AccountStatusPill'
import { accountPagePath, agentsSummary, ownerLine } from './account-presentation'

/**
 * The one list of accounts (plan §6.2, §6.4): the same rows on Connected
 * accounts, on Company connections and on an integration's page — service,
 * account, a status sentence in the five words, who may use it, and the row
 * opens the account's own page. It lists what it is given; which accounts a
 * surface shows is that surface's read of `GET /api/accounts`.
 */

/**
 * The list is a fixed table, so a long sentence wraps inside the frame instead
 * of pushing the table sideways. A fixed table gives every column without a
 * width an equal share of what is left, the trailing Open column included —
 * half the row on a phone — so each column here has one, and Account's depends
 * on whether Status and Agents are shown (`secondary` columns appear at `sm`).
 */
const ACCOUNT_COLUMN_WIDTH = 'var(--accounts-account-width)'
const COLUMN_WIDTHS = '[--accounts-account-width:80%] sm:[--accounts-account-width:32%]'

type AccountsListProps = {
  accounts: AccountRecord[]
  empty: ReactNode
  label: string
  loading?: boolean
}

const columns = (t: (key: string) => string): DataTableColumn<AccountRecord>[] => [
  {
    header: t('accountsPresentation.accountColumn'),
    key: 'account',
    width: ACCOUNT_COLUMN_WIDTH,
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
            <p className="text-xs text-[color:var(--tx3)]">{agentsSummary(account.agents)}</p>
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
      <span className="text-xs text-[color:var(--tx2)]">{agentsSummary(account.agents)}</span>
    ),
    secondary: true,
    width: '24%',
  },
]

export const AccountsList = ({ accounts, empty, label, loading = false }: AccountsListProps) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useNavigate()
  return (
    <div className={COLUMN_WIDTHS}>
      <DataTable
        columns={columns((key) => t(key))}
        empty={empty}
        expandable={false}
        label={label}
        layout="fixed"
        loading={loading}
        onRowClick={(account) => void navigate(accountPagePath(account))}
        rowActionLabel={(account) => t('accountsPresentation.openAccount', { name: account.label })}
        rowKey={(account) => account.id}
        rows={accounts}
        skeletonRows={3}
      />
    </div>
  )
}
