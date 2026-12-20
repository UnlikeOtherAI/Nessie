import type { CommsContactListRow, CommsCustomerKey } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsTeam } from '../../../../facades/comms/teams'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { commsInboxPath } from '../../../../facades/comms/inbox-criteria'
import { contactPath } from './contact-presentation'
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

const personPath = ({ provider, recordId, teamId }: CommsCustomerKey, teams: ContactsTableTeam[] = []) => {
  const resolvedTeamId = teams.find((team) => team.id === teamId || team.externalTeamId === teamId)?.id ?? teamId
  return `/comms/customers/${provider}/${encodeURIComponent(resolvedTeamId)}/${encodeURIComponent(recordId)}`
}

/**
 * Where a row's name opens: the person's page whenever there is a person to
 * open (plan §4), the contact's own page for a contact with none.
 */
const rowPath = (row: Exclude<Row, { kind: 'missing' }>, teams: ContactsTableTeam[] = []): string =>
  row.kind === 'record' ? personPath(row.record.key, teams)
    : row.recordLink?.status === 'ready' ? personPath({ ...row.recordLink.key, teamId: row.teamId }, teams)
      : contactPath(row.id)

/** One thing a row offers beyond opening it: joining a list, or leaving the one on screen. */
export type ContactRowAction = {
  /** Which rows it is offered on. */
  applies: (row: Row) => boolean
  /** The button's words; the row's name is added for assistive technology. */
  label: string
  onPress: (row: Row, name: string) => void
}

/** A team as the table names it; a CRM record's key carries the team's id in the CRM. */
export type ContactsTableTeam = CommsTeam & { externalTeamId?: string | null }

/**
 * The People table (docs/plans/2026-10-16-clients-people-list.md §1): one row
 * per CRM person, joined to the contact whose record link names it — a person
 * nobody has written as yet says so in Channels — or, without a CRM and in
 * Not in your CRM yet, one per contact. The column set is the same for all;
 * the row's kind decides each cell. A list member the reader's CRM access
 * hides, or the CRM cannot give right now, keeps its row and says which, so a
 * list never looks shorter than it is. While the table is narrower than
 * 48rem — on a phone, or beside the sidebar on a tablet — every column but
 * Open folds into the name cell, and the row's actions with it.
 */
export const ContactsTable = ({ actions = [], empty, label, lifecycleColumn = true, loading, note, rows, teams }: {
  /** What a row offers beyond opening it, each where it applies. */
  actions?: ContactRowAction[]
  empty: ReactNode
  /** The table's name for assistive technology. */
  label: string
  /** False where no row can have a stage: contacts not in the CRM yet. */
  lifecycleColumn?: boolean
  loading: boolean
  /** A line under a row's name, where the row has one to say. */
  note?: (row: Row) => ReactNode
  rows: Row[]
  teams: ContactsTableTeam[]
}) => {
  const { t } = useTranslation('commsCrm')
  const teamName = (teamId: string) => teams.length > 1
    ? teams.find((team) => team.id === teamId || team.externalTeamId === teamId)?.name : undefined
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
  const channels = (row: Row): ReactNode => row.kind === 'contact'
    ? <ProviderMarks channels={row.channels} />
    : <span className="block truncate text-xs text-[color:var(--tx3)]" title={t('contacts.noChannels')}>
      {t('contacts.noChannels')}
    </span>
  const actionButtons = (row: Row, className: string): ReactNode => actions
    .filter((action) => action.applies(row))
    .map((action) => (
      <button
        aria-label={t('lists.rowAction', { action: action.label, name: nameOf(row) })}
        className={className}
        key={action.label}
        onClick={() => action.onPress(row, nameOf(row))}
        type="button"
      >
        {action.label}
      </button>
    ))

  const nameCell = (row: Row) => {
    const label = nameOf(row)
    const team = teamName(row.kind === 'contact' ? row.teamId : row.kind === 'record' ? row.record.key.teamId : row.key.teamId)
    const folded = [lifecycle(row), row.kind === 'contact' ? row.email ?? row.phone
      : row.kind === 'record' ? row.record.emails[0] ?? row.record.phones[0] : null].filter((value) => value && value !== DASH)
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
              to={rowPath(row, teams)}
            >
              {label}
            </Link>
          )}
          {team ? <div className="truncate text-xs text-[color:var(--tx3)]">{team}</div> : null}
          {note?.(row) ?? null}
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[color:var(--tx3)] @3xl:hidden">
            {row.kind === 'missing' ? null : (
              <>
                {channels(row)}
                {folded.map((value) => <span className="min-w-0 max-w-full truncate" key={value}>{value}</span>)}
              </>
            )}
          </div>
          {/* The row's actions get a line of their own, so they never read as part of an address. */}
          {actions.some((action) => action.applies(row)) ? (
            <div className="mt-1 flex flex-wrap gap-x-3 text-xs @3xl:hidden">
              {actionButtons(row, 'text-[color:var(--lnk)] hover:underline')}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  const truncated = (value: string) => <span className="block truncate" title={value}>{value}</span>
  // A fixed layout: Name and Email share what the fixed columns leave, and a
  // long address truncates rather than pushing Phone and Open off the table.
  const columns: Array<DataTableColumn<Row>> = [
    { header: t('contacts.columns.name'), key: 'name', render: nameCell },
    {
      header: t('contacts.columns.channels'), key: 'channels', hideWhenNarrow: true, width: '7.5rem',
      render: (row) => row.kind === 'missing' ? null : channels(row),
    },
    ...(lifecycleColumn ? [{
      header: t('contacts.columns.lifecycle'), key: 'lifecycle', hideWhenNarrow: true, width: '7.5rem',
      render: (row: Row) => truncated(lifecycle(row)),
    }] : []),
    { header: t('contacts.columns.email'), key: 'email', hideWhenNarrow: true, render: (row) => truncated(email(row)) },
    {
      header: t('contacts.columns.phone'), key: 'phone', hideWhenNarrow: true, width: '9rem',
      render: (row) => truncated(phone(row)),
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
    ...(actions.length > 0 ? [{
      align: 'right' as const, compact: true, header: actions.map((action) => action.label).join(', '),
      headerSrOnly: true, key: 'action', hideWhenNarrow: true, width: actions.length > 1 ? '12rem' : '7.5rem',
      render: (row: Row) => (
        <span className="inline-flex justify-end gap-1.5">
          {actionButtons(row, 'admin-button admin-button-secondary admin-button-compact')}
        </span>
      ),
    }] : []),
  ]

  return (
    <DataTable
      columns={columns}
      empty={empty}
      expandable={false}
      label={label}
      layout="fixed"
      loading={loading}
      rowKey={rowKey}
      rows={rows}
    />
  )
}
