import type { CommsContactListRow } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsTeam } from '../../../../facades/comms/teams'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { commsInboxPath } from '../inbox-criteria'
import { ProviderMarks } from './ProviderMarks'

type Row = CommsContactListRow
type ContactRow = Extract<Row, { kind: 'contact' }>

const DASH = '—'

const rowKey = (row: Row): string => row.kind === 'contact' ? row.id
  : `record:${row.record.key.provider}:${row.record.key.teamId}:${row.record.key.recordId}`

const contactPath = (id: string, link = false) =>
  `/comms/customers/${encodeURIComponent(id)}${link ? '?link=1' : ''}`

const recordPath = (row: Extract<Row, { kind: 'record' }>) => {
  const { provider, recordId, teamId } = row.record.key
  return `/comms/customers/${provider}/${encodeURIComponent(teamId)}/${encodeURIComponent(recordId)}`
}

/**
 * The Contacts table (surfaces.md §2): one row per person, or — in a
 * lifecycle stage — per CRM record, joined to its contact when one is linked.
 * The column set is the same for both; the row's kind decides each cell.
 * Below `sm` every column but Open folds into the name cell.
 */
export const ContactsTable = ({ empty, loading, rows, teams }: {
  empty: ReactNode
  loading: boolean
  rows: Row[]
  teams: CommsTeam[]
}) => {
  const { t } = useTranslation('commsCrm')
  const teamName = (teamId: string) => teams.length > 1 ? teams.find((team) => team.id === teamId)?.name : undefined

  const lifecycle = (row: Row): string => {
    if (row.kind === 'record') return row.record.lifecycle ?? DASH
    if (row.lifecycle) return row.lifecycle
    return row.recordLink && row.recordLink.status !== 'ready' ? t('contacts.unavailable') : DASH
  }
  const email = (row: Row) => (row.kind === 'record' ? row.record.emails[0] : row.email) ?? DASH
  const phone = (row: Row) => (row.kind === 'record' ? row.record.phones[0] : row.phone) ?? DASH
  const crmLabel = (row: Row): string => row.kind === 'record' ? t('contacts.crm.recordOnly')
    : row.recordLink ? t('contacts.crm.linked')
      : row.hasOpenSuggestion ? t('contacts.crm.suggested') : t('contacts.crm.notLinked')
  const crm = (row: Row): ReactNode => row.kind === 'contact' && !row.recordLink ? (
    <Link className="text-[color:var(--lnk)] hover:underline" to={contactPath(row.id, true)}>{crmLabel(row)}</Link>
  ) : crmLabel(row)
  const channels = (row: Row): ReactNode => row.kind === 'contact'
    ? <ProviderMarks channels={row.channels} />
    : <span className="text-[color:var(--tx3)]">{t('contacts.noChannels')}</span>

  const nameCell = (row: Row) => {
    const label = row.kind === 'contact' ? row.label : row.record.displayName
    const team = teamName(row.kind === 'contact' ? row.teamId : row.record.key.teamId)
    const folded = [lifecycle(row), row.kind === 'contact' ? row.email ?? row.phone : row.record.emails[0]]
      .filter((value) => value && value !== DASH)
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <CustomerIdentityTile
          name={label}
          pictureUrl={row.kind === 'contact' ? row.pictureUrl : null}
          seed={row.seed}
          size={30}
        />
        <div className="min-w-0">
          <Link
            className="block truncate font-medium text-[color:var(--tx)] hover:underline"
            to={row.kind === 'contact' ? contactPath(row.id) : recordPath(row)}
          >
            {label}
          </Link>
          {team ? <div className="truncate text-xs text-[color:var(--tx3)]">{team}</div> : null}
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[color:var(--tx3)] sm:hidden">
            {channels(row)}
            <span>{crm(row)}</span>
            {folded.map((value) => <span className="min-w-0 max-w-full truncate" key={value}>{value}</span>)}
          </div>
        </div>
      </div>
    )
  }

  const truncated = (value: string) => <span className="block truncate" title={value}>{value}</span>
  // A fixed layout: Name and Email share what the fixed columns leave, and a
  // long address truncates rather than pushing CRM and Open off the table.
  const columns: Array<DataTableColumn<Row>> = [
    { header: t('contacts.columns.name'), key: 'name', render: nameCell },
    { header: t('contacts.columns.channels'), key: 'channels', render: channels, secondary: true, width: '6rem' },
    {
      header: t('contacts.columns.lifecycle'), key: 'lifecycle', secondary: true, width: '7.5rem',
      render: (row) => truncated(lifecycle(row)),
    },
    { header: t('contacts.columns.email'), key: 'email', secondary: true, render: (row) => truncated(email(row)) },
    {
      header: t('contacts.columns.phone'), key: 'phone', secondary: true, width: '9.5rem',
      render: (row) => truncated(phone(row)),
    },
    { header: t('contacts.columns.crm'), key: 'crm', render: crm, secondary: true, width: '7rem' },
    {
      align: 'right', header: t('contacts.columns.open'), key: 'open', width: '4.5rem',
      render: (row) => row.kind === 'contact' && row.openConversations > 0 ? (
        <Link
          aria-label={t('contacts.openConversations', { count: row.openConversations })}
          className="text-[color:var(--lnk)] hover:underline"
          to={commsInboxPath({ view: 'all', contact: (row as ContactRow).id })}
        >
          {row.openConversations}
        </Link>
      ) : null,
    },
  ]

  return (
    <DataTable
      columns={columns}
      empty={empty}
      expandable={false}
      label={t('contacts.tableLabel')}
      layout="fixed"
      loading={loading}
      rowKey={rowKey}
      rows={rows}
    />
  )
}
