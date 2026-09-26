import type { AccountRecord } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'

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

type AccountsListProps = {
  accounts: AccountRecord[]
  empty: ReactNode
  label: string
  loading?: boolean
}

const columns: DataTableColumn<AccountRecord>[] = [
  {
    header: 'Account',
    key: 'account',
    render: (account) => {
      const owner = ownerLine(account)
      return (
        <div className="min-w-0">
          <div className="truncate font-medium text-[color:var(--tx)]">{account.label}</div>
          <div className="truncate text-xs text-[color:var(--tx3)]">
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
    header: 'Status',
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
  },
  {
    header: 'Agents',
    key: 'agents',
    render: (account) => (
      <span className="text-xs text-[color:var(--tx2)]">{agentsSummary(account.agents)}</span>
    ),
    secondary: true,
  },
]

export const AccountsList = ({ accounts, empty, label, loading = false }: AccountsListProps) => {
  const navigate = useNavigate()
  return (
    <DataTable
      columns={columns}
      empty={empty}
      expandable={false}
      label={label}
      layout="fixed"
      loading={loading}
      onRowClick={(account) => void navigate(accountPagePath(account))}
      rowActionLabel={(account) => `Open ${account.label}`}
      rowKey={(account) => account.id}
      rows={accounts}
      skeletonRows={3}
    />
  )
}
