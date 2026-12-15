import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  ClientRecordReferenceSchema, CrmRecordDetailSchema, CrmRelationsPageSchema,
  type CrmCatalog, type CrmObject, type CrmRecord,
} from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { crmProfilesBase } from '../../../../facades/comms-crm/profiles'
import { commsCrmKeys } from '../../../../facades/comms-crm/keys'
import { crmRecordPath, crmScopeBase, useCrmIdentity } from '../../../../facades/comms-crm/records'
import { Row, RowList } from '../../../shared/RowList'
import { QueryState } from '../../../shared/QueryState'
import { EmptyState } from '../../../shared/EmptyState'
import { Notice } from '../../../primitives/Notice'
import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'

type Affiliation = { id: string; name: string; values: Record<string, unknown>; redactedKeys: string[] }

const visibleText = (record: Affiliation, key: string) =>
  !record.redactedKeys.includes(key) && typeof record.values[key] === 'string'
    ? record.values[key] as string : ''

const visiblePlace = (record: Affiliation, key: string, objectId?: string) => {
  if (record.redactedKeys.includes(key)) return null
  const parsed = ClientRecordReferenceSchema.safeParse(record.values[key])
  return parsed.success && parsed.data.objectId === objectId ? parsed.data : null
}

const localToday = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    + `-${String(now.getDate()).padStart(2, '0')}`
}

const useAffiliations = (catalog: CrmCatalog, schema: CrmObject, personId: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  const objectId = catalog.mapping?.objects.affiliation
  const relationIds = catalog.mapping?.relations.affiliation_person ?? []
  return useQuery({
    queryKey: commsCrmKeys.personAffiliations(identity, catalog.authorityId,
      catalog.authorityVersion, catalog.schemaVersion, schema.objectId, personId, relationIds),
    enabled: Boolean(objectId && relationIds.length),
    placeholderData: undefined,
    queryFn: async (): Promise<{ records: Affiliation[]; incomplete: boolean }> => {
      if (!objectId) return { records: [], incomplete: false }
      const ids = new Set<string>()
      for (const relationId of relationIds) {
        const relation = catalog.relations.find((item) => item.id === relationId)
        if (!relation) throw new Error('Affiliation relation is unavailable')
        const direction = relation.fromObjectId === schema.objectId ? 'from' : 'to'
        let cursor: string | null = null
        for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
          const params = new URLSearchParams({ relationId, relationDirection: direction, limit: '100' })
          if (cursor) params.set('cursor', cursor)
          const page = CrmRelationsPageSchema.parse(await api.get(
            `${crmProfilesBase(catalog)}/objects/${encodeURIComponent(schema.objectId)}`
              + `/records/${encodeURIComponent(personId)}/relations?${params}`,
          ))
          for (const item of page.records) {
            if (item.objectId !== objectId) throw new Error('Affiliation relation has another record type')
            ids.add(item.recordId)
          }
          if (ids.size > 500) throw new Error('Affiliation list exceeds its safe read limit')
          cursor = page.nextCursor
          if (!cursor) break
          if (pageNumber === 19) throw new Error('Affiliation list is incomplete')
        }
      }
      const found: Affiliation[] = []
      let incomplete = false
      const recordIds = [...ids]
      const recordBase = crmScopeBase({ kind: 'objects', provider: schema.provider,
        teamId: schema.teamId, objectId })
      for (let start = 0; start < recordIds.length; start += 8) {
        const batch = await Promise.allSettled(recordIds.slice(start, start + 8).map(async (id) =>
          CrmRecordDetailSchema.parse(await api.get(`${recordBase}/records/${encodeURIComponent(id)}`))))
        for (const entry of batch) {
          if (entry.status === 'rejected') { incomplete = true; continue }
          const record = entry.value.record
          if (record.redactedKeys.includes('person')) continue
          const person = ClientRecordReferenceSchema.safeParse(record.values.person)
          if (!person.success || person.data.objectId !== schema.objectId
            || person.data.recordId !== personId) continue
          found.push({ id: record.id, name: record.displayName,
            values: record.values, redactedKeys: record.redactedKeys })
        }
      }
      return { records: found, incomplete }
    },
  })
}

export const CrmPersonAffiliations = ({ catalog, schema, record }: {
  catalog: CrmCatalog; schema: CrmObject; record: CrmRecord
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const [creating, setCreating] = useState(false)
  const list = useAffiliations(catalog, schema, record.id)
  const mapping = catalog.mapping
  const today = localToday()
  const date = (value: string) => value
    ? new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric',
      timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`)) : ''
  const status = (item: Affiliation) => {
    if (item.redactedKeys.includes('start_date') || item.redactedKeys.includes('end_date')) return 'unknown'
    const start = visibleText(item, 'start_date')
    const end = visibleText(item, 'end_date')
    return end && end < today ? 'past' : start && start > today ? 'upcoming' : 'current'
  }
  const rows = [...(list.data?.records ?? [])].sort((a, b) =>
    visibleText(b, 'start_date').localeCompare(visibleText(a, 'start_date'))
    || a.name.localeCompare(b.name))
  const groups = (['current', 'upcoming', 'past', 'unknown'] as const).map((key) => ({
    key, records: rows.filter((item) => status(item) === key),
  })).filter((group) => group.records.length)
  const details = (item: Affiliation) => {
    const title = visibleText(item, 'title')
    const role = visibleText(item, 'role')
    const start = visibleText(item, 'start_date')
    const end = visibleText(item, 'end_date')
    return [title && t('profiles.affiliationHistory.title', { value: title }),
      role && t('profiles.affiliationHistory.role', { value: role }),
      !item.redactedKeys.includes('start_date') && !item.redactedKeys.includes('end_date')
      && (start || end) && t('profiles.affiliationHistory.period', {
        start: start ? date(start) : t('profiles.affiliationHistory.unknown'),
        end: end ? date(end) : t('profiles.affiliationHistory.present'),
      })].filter(Boolean).join(' · ')
  }
  return (
    <div className="grid gap-4">
      {mapping?.objects.affiliation ? (
        <div>
          <button className="admin-button admin-button-secondary" onClick={() => setCreating(true)} type="button">
            {t('profiles.add.affiliation')}
          </button>
        </div>
      ) : null}
      {creating && mapping?.objects.affiliation ? (
        <CreateCrmRecordDialog
          kind="objects"
          role="affiliation"
          initialValues={{ person: { objectId: schema.objectId, recordId: record.id,
            displayName: record.displayName } }}
          context={{ key: JSON.stringify([schema.objectId, record.id, 'affiliation', 'person']),
            label: record.displayName }}
          scope={{ ...schema, kind: 'objects', objectId: mapping.objects.affiliation }}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {mapping?.objects.affiliation && (mapping.relations.affiliation_person?.length ?? 0) ? (
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={list}>
          {() => <>
            {list.data?.incomplete ? <Notice tone="warning">
              {t('profiles.affiliationHistory.incomplete')}{' '}
              <button className="underline" onClick={() => void list.refetch()} type="button">
                {i18n.t('retry', { ns: 'common' })}
              </button>
            </Notice> : null}
            {groups.length ? groups.map((group) => (
              <section aria-labelledby={`person-affiliations-${group.key}`} className="grid gap-2" key={group.key}>
                <h2 className="text-sm font-semibold text-[color:var(--tx)]"
                  id={`person-affiliations-${group.key}`}>
                  {t(`profiles.affiliationHistory.${group.key}`)}
                </h2>
                <RowList label={t(`profiles.affiliationHistory.${group.key}`)}>
                  {group.records.map((item) => {
                    const business = visiblePlace(item, 'business', mapping.objects.business)
                    const location = visiblePlace(item, 'location', mapping.objects.location)
                    const place = [business?.displayName, location?.displayName].filter(Boolean).join(' · ')
                    return <Row key={item.id} title={place || item.name} subtitle={details(item)}
                      className={[
                        '[&_.finder-row-title]:whitespace-normal [&_.finder-row-title]:overflow-visible',
                        '[&_.finder-row-sub]:whitespace-normal [&_.finder-row-sub]:overflow-visible',
                      ].join(' ')}
                      ariaLabel={[item.name, place].filter(Boolean).join(' · ')}
                      href={crmRecordPath({ kind: 'objects', provider: schema.provider,
                        teamId: schema.teamId, objectId: mapping.objects.affiliation }, item.id)} />
                  })}
                </RowList>
              </section>
            )) : <EmptyState>{t('profiles.affiliationHistory.empty')}</EmptyState>}
          </>}
        </QueryState>
      ) : <EmptyState action={<Link className="admin-button admin-button-secondary"
        to={`${crmRecordPath(schema, record.id)}?section=relationships`}>{t('personJournal.manageRelationships')}</Link>}>
        {t('profiles.affiliationHistory.unconfigured')}
      </EmptyState>}
    </div>
  )
}
