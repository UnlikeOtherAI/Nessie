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

const rowKey = (row: Row): string => {
  if (row.kind === 'contact') return row.id
  const key = row.kind === 'record' ? row.record.key : row.key
  return `${row.kind}:${key.provider}:${key.teamId}:${key.recordId}`
}

/** The CRM record a row stands for, when it has one: what a list holds. */
export const contactRowRecordId = (row: Row): string | null =>
  row.kind === 'record' ? row.record.key.recordId
    : row.kind === 'missing' ? row.key.recordId : row.recordLink?.key.recordId ?? null

const contactPath = (id: string, link = false) =>
  `/comms/customers/${encodeURIComponent(id)}${link ? '?link=1' : ''}`

const recordPath = (row: Extract<Row, { kind: 'record' }>) => {
  const { provider, recordId, teamId } = row.record.key
  return `/comms/customers/${provider}/${encodeURIComponent(teamId)}/${encodeURIComponent(recordId)}`
}

/** One thing a row offers beyond opening it: joining a list, or leaving the one on screen. */
export type ContactRowAction = {
  /** Which rows it is offered on. */
  applies: (row: Row) => boolean
  /** The button's words; the row's name is added for assistive technology. */
  label: string
  onPress: (row: Row, name: string) => void
}

/**
 * The Contacts table (surfaces.md §2): one row per person, or — in a
 * lifecycle stage or a list — per CRM record, joined to its contact when one
 * is linked. The column set is the same for all; the row's kind decides each
 * cell. A list member the reader's CRM access hides, or the CRM cannot give
 * right now, keeps its row and says which, so a list never looks shorter than
 * it is. Below `sm` every column but Open folds into the name cell.
 */
export const ContactsTable = ({ action, empty, loading, rows, teams }: {
  action?: ContactRowAction | undefined
  empty: ReactNode
  loading: boolean
  rows: Row[]
  teams: CommsTeam[]
}) => {
  const { t } = useTranslation('commsCrm')
  const teamName = (teamId: string) => teams.length > 1 ? teams.find((team) => team.id === teamId)?.name : undefined
  const nameOf = (row: Row): string => row.kind === 'contact' ? row.label
    : row.kind === 'record' ? row.record.displayName : t(`lists.missing.${row.status}`)

  const lifecycle = (row: Row): string => {
    if (row.kind === 'missing') return DASH
    if (row.kind === 'record') return row.record.lifecycle ?? DASH
    if (row.lifecycle) return row.lifecycle
    return row.recordLink && row.recordLink.status !== 'ready' ? t('contacts.unavailable') : DASH
  }
  const email = (row: Row) =>
    (row.kind === 'record' ? row.record.emails[0] : row.kind === 'contact' ? row.email : null) ?? DASH
  const phone = (row: Row) =>
    (row.kind === 'record' ? row.record.phones[0] : row.kind === 'contact' ? row.phone : null) ?? DASH
  const crmLabel = (row: Row): string => row.kind !== 'contact' ? t('contacts.crm.recordOnly')
    : row.recordLink ? t('contacts.crm.linked')
      : row.hasOpenSuggestion ? t('contacts.crm.suggested') : t('contacts.crm.notLinked')
  const crm = (row: Row): ReactNode => row.kind === 'contact' && !row.recordLink ? (
    <Link className="text-[color:var(--lnk)] hover:underline" to={contactPath(row.id, true)}>{crmLabel(row)}</Link>
  ) : crmLabel(row)
  const channels = (row: Row): ReactNode => row.kind === 'contact'
    ? <ProviderMarks channels={row.channels} />
    : <span className="text-[color:var(--tx3)]">{t('contacts.noChannels')}</span>
  const actionButton = (row: Row, className: string): ReactNode => action?.applies(row) ? (
    <button
      aria-label={t('lists.rowAction', { action: action.label, name: nameOf(row) })}
      className={className}
      onClick={() => action.onPress(row, nameOf(row))}
      type="button"
    >
      {action.label}
    </button>
  ) : null

  const nameCell = (row: Row) => {
    const label = nameOf(row)
    const team = teamName(row.kind === 'contact' ? row.teamId : row.kind === 'record' ? row.record.key.teamId : row.key.teamId)
    const folded = [lifecycle(row), row.kind === 'contact' ? row.email ?? row.phone
      : row.kind === 'record' ? row.record.emails[0] : null].filter((value) => value && value !== DASH)
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <CustomerIdentityTile
          name={row.kind === 'missing' ? '' : label}
          pictureUrl={row.kind === 'contact' ? row.pictureUrl : null}
          seed={row.seed}
          size={30}
        />
        <div className="min-w-0">
          {row.kind === 'missing' ? (
            <span className="block truncate text-[color:var(--tx3)]">{label}</span>
          ) : (
            <Link
              className="block truncate font-medium text-[color:var(--tx)] hover:underline"
              to={row.kind === 'contact' ? contactPath(row.id) : recordPath(row)}
            >
              {label}
            </Link>
          )}
          {team ? <div className="truncate text-xs text-[color:var(--tx3)]">{team}</div> : null}
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[color:var(--tx3)] sm:hidden">
            {row.kind === 'missing' ? null : (
              <>
                {channels(row)}
                <span>{crm(row)}</span>
                {folded.map((value) => <span className="min-w-0 max-w-full truncate" key={value}>{value}</span>)}
              </>
            )}
            {actionButton(row, 'text-[color:var(--lnk)] hover:underline')}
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
    {
      header: t('contacts.columns.channels'), key: 'channels', secondary: true, width: '6rem',
      render: (row) => row.kind === 'missing' ? null : channels(row),
    },
    {
      header: t('contacts.columns.lifecycle'), key: 'lifecycle', secondary: true, width: '7.5rem',
      render: (row) => truncated(lifecycle(row)),
    },
    { header: t('contacts.columns.email'), key: 'email', secondary: true, render: (row) => truncated(email(row)) },
    {
      header: t('contacts.columns.phone'), key: 'phone', secondary: true, width: '9.5rem',
      render: (row) => truncated(phone(row)),
    },
    {
      header: t('contacts.columns.crm'), key: 'crm', secondary: true, width: '7rem',
      render: (row) => row.kind === 'missing' ? null : crm(row),
    },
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
    ...(action ? [{
      align: 'right' as const, compact: true, header: action.label, headerSrOnly: true, key: 'action', secondary: true,
      width: '7.5rem',
      render: (row: Row) => actionButton(row, 'admin-button admin-button-secondary admin-button-compact'),
    }] : []),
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
