import type { TFunction } from 'i18next'
import { Link } from 'react-router-dom'
import { ClientRecordReferenceSchema, type CrmObject } from '@nessie/schemas'

import { crmRecordPath, type useCrmDirectory } from '../../../../facades/comms-crm/records'
import { formatRelativeTime } from '../../../../i18n/formatters'
import type { DataTableColumn } from '../../../shared/DataTable'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import type { RecordFormShape } from './record-form-layout'

export type DirectoryRecord = ReturnType<typeof useCrmDirectory>['items'][number]

/** The scope a row's schema is read for; rows of one object type share it. */
export const directoryScopeKey = (record: Pick<DirectoryRecord, 'objectId' | 'provider' | 'teamId'>): string =>
  `${record.provider}:${record.teamId}:${record.objectId}`

const DASH = '—'

const first = (value: unknown): string | null =>
  typeof value === 'string' ? value : Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null

const place = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null
  const address = value as Record<string, unknown>
  return [address.city, address.country].filter((part) => typeof part === 'string' && part).join(', ') || null
}

const reference = (value: unknown): string | null => {
  const parsed = ClientRecordReferenceSchema.safeParse(value)
  return parsed.success ? (parsed.data.displayName ?? null) : null
}

/** An option's label from the row's schema; the stored key when the schema is not here yet. */
const option = (schema: CrmObject | undefined, key: string, value: unknown): string | null => {
  const stored = first(value)
  if (!stored) return null
  const field = schema?.fields.find((item) => item.key === key)
  return field?.options.find((item) => item.value === stored)?.label ?? stored
}

const cell = (value: string | null) => <span className="block truncate" title={value ?? undefined}>{value ?? DASH}</span>

/**
 * What a directory table says about each record beside its name: for a
 * business its website, industry, stage and last activity; for a location its
 * type, where it is, its phone and whose it is. The values are the record's
 * own, read by the keys DeepCRM's template and Nessie's profile model use.
 */
export const directoryColumns = ({ locale, schemas, shape, t, teamName }: {
  locale: string
  schemas: ReadonlyMap<string, CrmObject | undefined>
  shape: RecordFormShape
  t: TFunction<'commsCrm'>
  teamName: (teamId: string) => string | undefined
}): Array<DataTableColumn<DirectoryRecord>> => {
  const schemaOf = (record: DirectoryRecord) => schemas.get(directoryScopeKey(record))
  const name: DataTableColumn<DirectoryRecord> = {
    header: t('directory.columns.name'),
    key: 'name',
    render: (record) => {
      const team = teamName(record.teamId)
      return (
        <div className="flex min-w-0 items-center gap-2.5">
          <CustomerIdentityTile
            name={record.displayName}
            seed={`${record.provider}:${record.teamId}:${record.id}`}
            size={30}
          />
          <div className="min-w-0">
            <Link
              className="block truncate font-medium text-[color:var(--tx)] hover:underline"
              to={crmRecordPath(
                { kind: 'objects', objectId: record.objectId, provider: record.provider, teamId: record.teamId },
                record.id,
              )}
            >
              {record.displayName}
            </Link>
            {team ? <div className="truncate text-xs text-[color:var(--tx3)]">{team}</div> : null}
          </div>
        </div>
      )
    },
  }
  if (shape === 'business') {
    return [
      name,
      {
        header: t('directory.columns.website'), key: 'website', secondary: true,
        render: (record) =>
          cell(first(record.values.website) ?? first(record.values.domains) ?? first(record.values.domain)),
      },
      {
        header: t('directory.columns.industry'), key: 'industry', secondary: true, width: '9rem',
        render: (record) => cell(option(schemaOf(record), 'industry', record.values.industry)),
      },
      {
        header: t('directory.columns.lifecycle'), key: 'lifecycle', secondary: true, width: '8rem',
        render: (record) => cell(option(schemaOf(record), 'lifecycle_stage', record.values.lifecycle_stage)),
      },
      {
        header: t('directory.columns.lastActivity'), key: 'lastActivity', secondary: true, width: '8rem',
        render: (record) => {
          const at = first(record.values.last_activity_at)
          return cell(at && Number.isFinite(new Date(at).getTime()) ? formatRelativeTime(at, locale) : null)
        },
      },
    ]
  }
  if (shape === 'location') {
    return [
      name,
      {
        header: t('directory.columns.type'), key: 'type', secondary: true, width: '7rem',
        render: (record) => cell(option(schemaOf(record), 'kind', record.values.kind)),
      },
      {
        header: t('directory.columns.address'), key: 'address', secondary: true,
        render: (record) => cell(place(record.values.address)),
      },
      {
        header: t('directory.columns.phone'), key: 'phone', secondary: true, width: '9.5rem',
        render: (record) => cell(first(record.values.phones)),
      },
      {
        header: t('directory.columns.ownedBy'), key: 'ownedBy', secondary: true,
        render: (record) => cell(reference(record.values.nessie_owned_by)),
      },
    ]
  }
  return [name]
}
