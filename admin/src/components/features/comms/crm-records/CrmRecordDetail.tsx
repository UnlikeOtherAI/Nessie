import { PaginationFooter } from '../../../shared/PaginationFooter'
import { ClientTaskList, useClientTaskRows } from '../tasks/ClientTaskList'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { ClientRelationRole, CrmRecordKind } from '@nessie/schemas'
import { useCustomer, useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import {
  crmFieldsPath,
  useCrmIdentity,
  useCrmRecordDetail,
} from '../../../../facades/comms-crm/records'
import {
  crmObjectsPath,
  crmProfilePath,
  useCrmCatalog,
} from '../../../../facades/comms-crm/profiles'
import { TabBar } from '../../../primitives/TabBar'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CrmRecordForm } from './CrmRecordForm'
import { CrmRelatedRecords } from './CrmRelatedRecords'
import { CrmAffiliationEnd } from './CrmAffiliationEnd'
import { CrmAssignedChannels } from './CrmAssignedChannels'
import { CrmPersonAffiliations } from './CrmPersonAffiliations'
import { usePersonRecord } from '../person/usePersonRecord'

export const CrmRecordDetail = ({ below, kind }: {
  /** What another part of Clients knows about this record, drawn under its own details. */
  below?: (recordId: string) => ReactNode
  kind: CrmRecordKind
}) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const identity = useCrmIdentity()
  const { provider, teamId, objectId, recordId } = useParams()
  const [params, setParams] = useSearchParams()
  const authorities = useCustomerAuthorities()
  const rows = authorities.data?.authorities ?? []
  const direct = rows.find((row) => row.provider === provider && row.teamId === teamId)
  const legacy =
    kind === 'contacts'
      ? rows.filter((row) => row.provider === provider && row.externalTeamId === teamId)
      : []
  const authority = direct ?? (legacy.length === 1 ? legacy[0] : undefined)
  const authorityScope = authority
    ? { provider: authority.provider, teamId: authority.teamId }
    : null
  const catalog = useCrmCatalog(authorityScope)
  const actualObject =
    objectId ?? catalog.data?.mapping?.objects[kind === 'contacts' ? 'person' : 'business']
  const scope = authority
    ? {
        kind,
        provider: authority.provider,
        teamId: authority.teamId,
        ...(catalog.data
          ? {
              objectId: actualObject,
              authorityId: catalog.data.authorityId,
              authorityVersion: catalog.data.authorityVersion,
            }
          : {}),
      }
    : null
  const query = useCrmRecordDetail(scope, recordId ?? '')
  const detail = query.isSuccess ? query.data : null
  // Basic contact access remains independent when field metadata is refused.
  const base = useCustomer(
    kind === 'contacts' && scope && query.isError
      ? {
          provider: scope.provider,
          teamId: scope.teamId,
          recordId: recordId ?? '',
        }
      : null,
  )
  const summary = query.isError && base.isSuccess ? base.data : null
  const role = Object.entries(catalog.data?.mapping?.objects ?? {}).find(
    ([, id]) => id === detail?.schema.objectId,
  )?.[0]
  // A person's record is the one page about them: who they are in Clients
  // sits beside what the CRM holds (docs/plans/2026-10-16-clients-people-list.md §2).
  const person = usePersonRecord({
    authority: authority && detail && (kind === 'contacts' || role === 'person') ? authority : null,
    record: detail ? { displayName: detail.record.displayName, id: detail.record.id,
      objectId: detail.schema.objectId } : null,
  })
  const panels: { value: string; label?: string; roles?: ClientRelationRole[] }[] = [{ value: 'details' },
    { value: 'tasks', label: t('tasks.nextSteps') }]
  if (person?.sections) panels.push({ value: 'conversations', label: t('contact.sections.conversations') })
  if (role === 'business')
    panels.push(
      { value: 'structure', roles: ['legal_parent'] },
      { value: 'locations', roles: ['owned_by', 'operated_by'] },
      { value: 'people', roles: ['affiliation_business'] },
    )
  if (role === 'location')
    panels.push(
      { value: 'structure', roles: ['physical_parent', 'owned_by', 'operated_by'] },
      { value: 'people', roles: ['affiliation_location'] },
    )
  if (role === 'person') panels.push({ value: 'affiliations', roles: ['affiliation_person'] })
  panels.push({ value: 'relationships' })
  if (person?.sections) panels.push({ value: 'history', label: t('contact.sections.history') })
  const section = panels.find((panel) => panel.value === params.get('section')) ?? panels[0]!
  const taskReference = detail && scope ? { provider: scope.provider, teamId: scope.teamId,
    objectId: detail.schema.objectId, recordId: detail.record.id } : undefined
  const taskRows = useClientTaskRows(taskReference, section.value === 'tasks' && Boolean(taskReference))
  const actions = scope
    ? [
        {
          id: 'record-fields',
          kind: 'link' as const,
          href: crmFieldsPath(kind, scope.teamId, detail?.schema.objectId),
          label: t('fields.title'),
          priority: 60,
        },
        {
          id: 'profile-model',
          kind: 'link' as const,
          href: crmProfilePath(scope),
          label: t('profiles.setup.title'),
          priority: 40,
        },
      ]
    : undefined
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        onBack={() => void navigate(objectId && provider && teamId
          ? `/comms/objects/${provider}/${teamId}/${objectId}` : '/comms/customers')}
        actions={actions}
        leading={person?.leading}
        title={detail?.record.displayName ?? summary?.displayName ?? t('detail.title')}
      />
      <PageBody>
        <QueryState
          errorLabel={t('fields.loadFailed')}
          loadingLabel={t('loading')}
          query={authorities}
        >
          {() =>
            scope ? (
              <div className="grid gap-4">
                {summary ? (
                  <div className="text-sm text-[color:var(--tx3)]">
                    {summary.emails.map((email) => (
                      <p key={email}>{email}</p>
                    ))}
                    {summary.phones.map((phone) => (
                      <p key={phone}>{phone}</p>
                    ))}
                    {summary.companyLabel ? <p>{summary.companyLabel}</p> : null}
                  </div>
                ) : null}
                <QueryState
                  errorLabel={t('fields.loadFailed')}
                  loadingLabel={t('loading')}
                  query={query}
                >
                  {() =>
                    detail ? (
                      <>
                        {person?.intro}
                        <TabBar
                          ariaLabel={t('profiles.sections')}
                          idPrefix="client-record"
                          touchTarget
                          value={section.value}
                          items={panels.map((panel) => ({
                            value: panel.value,
                            label: panel.label ?? t(`profiles.sectionsLabels.${panel.value}`),
                          }))}
                          onChange={(value) =>
                            setParams((previous) => {
                              const next = new URLSearchParams(previous)
                              next.set('section', value)
                              next.delete('relationship')
                              next.delete('related_cursor')
                              next.delete('related_page')
                              next.delete('related_trail')
                              return next
                            })
                          }
                        />
                        <div
                          aria-labelledby={`client-record-tab-${section.value}`}
                          id={`client-record-tabpanel-${section.value}`}
                          role="tabpanel"
                        >
                          {section.value === 'tasks' && detail && scope ? (
                            <ClientTaskList reference={taskReference} rows={taskRows} />
                          ) : section.value === 'details' ? (
                            <div className="grid gap-4">
                              {role === 'affiliation' ? (
                                <CrmAffiliationEnd schema={detail.schema} record={detail.record} />
                              ) : null}
                              <CrmRecordForm
                                key={`${identity}:${detail.schema.authorityId}:${detail.schema.objectId}:${detail.record.id}`}
                                record={detail.record}
                                schema={detail.schema}
                              />
                              {person ? person.channels : (role === 'business' || role === 'location') && scope ? (
                                <CrmAssignedChannels
                                  target={{ kind: role, provider: scope.provider,
                                    objectId: detail.schema.objectId, recordId: detail.record.id }}
                                  teamId={scope.teamId}
                                />
                              ) : null}
                              {below?.(detail.record.id)}
                            </div>
                          ) : section.value === 'conversations' && person?.sections ? (
                            person.sections.conversations
                          ) : section.value === 'history' && person?.sections ? (
                            person.sections.history
                          ) : section.value === 'affiliations' && role === 'person' && catalog.data ? (
                            <CrmPersonAffiliations
                              key={`${identity}:${detail.schema.authorityId}:${detail.schema.authorityVersion}:${detail.record.id}`}
                              catalog={catalog.data}
                              schema={detail.schema}
                              record={detail.record}
                            />
                          ) : catalog.data ? (
                            <CrmRelatedRecords
                              key={`${identity}:${detail.schema.authorityId}:${detail.schema.authorityVersion}:${detail.schema.objectId}:${detail.record.id}:${section.value}`}
                              catalog={catalog.data}
                              schema={detail.schema}
                              record={detail.record}
                              relationRoles={section.roles}
                            />
                          ) : (
                            <QueryState
                              errorLabel={t('fields.loadFailed')}
                              loadingLabel={t('loading')}
                              query={catalog}
                            >
                              {() => null}
                            </QueryState>
                          )}
                        </div>
                        {catalog.data ? (
                          <Link
                            className="admin-button admin-button-secondary justify-self-start"
                            to={crmObjectsPath(scope, detail.schema.objectId)}
                          >
                            {t('profiles.openDirectory')}
                          </Link>
                        ) : null}
                      </>
                    ) : null
                  }
                </QueryState>
              </div>
            ) : (
              <EmptyState>{t('detail.unavailable')}</EmptyState>
            )
          }
        </QueryState>
      </PageBody>
      {section.value === 'tasks' ? <PageFooter><PaginationFooter {...taskRows} /></PageFooter> : null}
      {person?.dialogs}
    </div>
  )
}
