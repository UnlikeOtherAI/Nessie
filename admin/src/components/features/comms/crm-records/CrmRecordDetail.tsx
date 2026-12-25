import { ClientFinanceContext } from '../../finance/live/ClientFinanceContext'
import { useClientFinanceSection } from '../../finance/live/useClientFinanceSection'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { RelatedPanel } from '../../../shared/RelatedPanel'
import { PlannedEvents } from '../../calendar/PlannedEvents'
import { ClientTaskList, useClientTaskRows } from '../tasks/ClientTaskList'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { calendarRecordKey, encodeCompositeEntityId, type ClientRelationRole, type CrmRecordKind } from '@nessie/schemas'
import { useCustomer, useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import {
  crmFieldsPath,
  resolveCrmRecordDetailScope,
  useCrmIdentity,
  useCrmRecordDetail,
} from '../../../../facades/comms-crm/records'
import {
  crmObjectsPath,
  useCrmCatalog,
} from '../../../../facades/comms-crm/profiles'
import { TabBar } from '../../../primitives/TabBar'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CrmRecordLifecycle } from './CrmRecordLifecycle'
import { CrmRecordFields } from './CrmRecordFields'
import { Notice } from '../../../primitives/Notice'
import { CrmRecordForm } from './CrmRecordForm'
import { CrmRelatedRecords } from './CrmRelatedRecords'
import { CrmAffiliationEnd } from './CrmAffiliationEnd'
import { CrmAssignedChannels } from './CrmAssignedChannels'
import { CrmPersonAffiliations } from './CrmPersonAffiliations'
import { usePersonRecord } from '../person/usePersonRecord'
import { PersonOverview } from '../person/PersonOverview'
import { PersonTimeline } from '../person/PersonTimeline'
import { useTabParam } from '../../../../navigation/useTabParam'
import { isValidWatchTarget, useCrmRecordWatch } from '../../../../facades/comms-crm/watch'
import { CrmRecordWatchDialog } from './CrmRecordWatchDialog'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'

export const CrmRecordDetail = ({ below, kind }: {
  /** What another part of Clients knows about this record, drawn under its own details. */
  below?: (recordId: string) => ReactNode
  kind: CrmRecordKind
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: common } = useTranslation('common')
  const { t: finance } = useTranslation('finance')
  const financeSection = useClientFinanceSection()
  const navigate = useOpenRoute()
  const identity = useCrmIdentity()
  const { provider, teamId, objectId, recordId } = useParams()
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
  const { scope, waitingForCatalog } = resolveCrmRecordDetailScope({
    authority,
    kind,
    objectId,
    catalog,
  })
  const query = useCrmRecordDetail(scope, recordId ?? '', true)
  const detail = query.isSuccess ? query.data : null
  const fallbackWatchScope = provider === 'deepcrm' && teamId
    ? { provider: 'deepcrm' as const, teamId }
    : null
  const watchScope = authorityScope
    ?? (isValidWatchTarget(fallbackWatchScope, recordId ?? '') ? fallbackWatchScope : null)
  const watchSource = useCrmRecordWatch(watchScope, recordId ?? '', detail?.schema ?? null)
  const [lifecycleOpen, setLifecycleOpen] = useState(false)
  const [watchOpen, setWatchOpen] = useState(false)
  const watch = watchSource.query.data?.watch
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
  )?.[0] ?? (detail?.schema.objectType === 'person' ? 'person'
    : detail?.schema.objectType === 'company' ? 'business' : undefined)
  // A person's record is the one page about them: who they are in Clients
  // sits beside what the CRM holds (docs/plans/2026-10-16-clients-people-list.md §2).
  const person = usePersonRecord({
    authority: authority && detail && !detail.record.deletedAt && (kind === 'contacts' || role === 'person') ? authority : null,
    record: detail ? { displayName: detail.record.displayName, id: detail.record.id,
      objectId: detail.schema.objectId } : null,
  })
  const isPerson = Boolean(detail && !detail.record.deletedAt && (kind === 'contacts' || role === 'person'))
  const personObjectId = catalog.data?.mapping?.objects.person
    ?? catalog.data?.objects.find(object => object.key === 'person' || object.key === 'contacts')?.id
  const panels: { value: string; label?: string; roles?: ClientRelationRole[]; targetObjectIds?: string[] }[] = [
    ...(isPerson ? [{ value: 'overview', label: t('personJournal.overview') },
      { value: 'timeline', label: t('personJournal.timeline') }] : []),
    { value: 'details' }, { value: 'tasks', label: t(isPerson ? 'personJournal.followUps' : 'tasks.nextSteps') }]
  if (person?.sections) panels.push({ value: 'conversations', label: t('contact.sections.conversations') })
  if (role === 'business')
    panels.push(
      { value: 'structure', roles: ['legal_parent'] },
      { value: 'locations', roles: ['owned_by', 'operated_by'] },
      { value: 'people', roles: ['affiliation_business'], ...(personObjectId ? { targetObjectIds: [personObjectId] } : {}) },
    )
  if (role === 'location')
    panels.push(
      { value: 'structure', roles: ['physical_parent', 'owned_by', 'operated_by'] },
      { value: 'people', roles: ['affiliation_location'], ...(personObjectId ? { targetObjectIds: [personObjectId] } : {}) },
    )
  if (role === 'person' && catalog.data?.mapping?.objects.affiliation) panels.push({ value: 'affiliations', roles: ['affiliation_person'] })
  if (financeSection.enabled && scope && scope.teamId === financeSection.teamId && scope.provider === 'deepcrm'
    && (isPerson || kind === 'businesses' || role === 'business'))
    panels.push({ value: 'finance', label: finance('title') })
  panels.push({ value: 'relationships' })
  if (person?.sections) panels.push({ value: 'history', label: t('contact.sections.history') })
  const [selected, selectSection] = useTabParam('section', panels.map(panel => panel.value), panels[0]!.value,
    { clears: ['relationship', 'related_cursor', 'related_page', 'related_trail', 'cursor', 'page', 'trail'] })
  const section = panels.find(panel => panel.value === selected) ?? panels[0]!
  const taskReference = detail && scope ? { provider: scope.provider, teamId: scope.teamId,
    objectId: detail.schema.objectId, recordId: detail.record.id } : undefined
  const taskRows = useClientTaskRows(taskReference, section.value === 'tasks' && Boolean(taskReference))
  const actions: PageHeaderAction[] = scope && !isPerson
    ? [
        {
          id: 'record-fields',
          kind: 'link' as const,
          href: crmFieldsPath(kind, scope.teamId, detail?.schema.objectId),
          label: t('fields.title'),
          priority: 60,
        },
      ]
    : []
  if (!detail?.record.deletedAt && watchScope?.provider === 'deepcrm' && recordId) actions.push({ id: 'record-watch', icon: 'eye',
    compact: !watch || (watch.enabled && watch.health === 'ok'), collapse: 'never', priority: 100,
    selected: Boolean(watch?.enabled && watch.health === 'ok'),
    label: t(!watch ? 'watch.open' : !watch.enabled ? 'watch.pausedLabel' : watch.health === 'ok'
      ? 'watch.watching' : watch.health === 'unavailable' ? 'watch.retrying' : 'watch.stopped'),
    title: t(!watch ? 'watch.open' : !watch.enabled ? 'watch.pausedLabel' : watch.health === 'ok'
      ? 'watch.watching' : watch.health === 'unavailable' ? 'watch.retrying' : 'watch.needsAttention'),
    onSelect: () => { watchSource.update.reset(); setWatchOpen(true) } })
  if (detail && scope?.provider === 'deepcrm') actions.push(detail.record.deletedAt
    ? { id: 'record-restore', label: t('recordLifecycle.restore'), primary: true,
      priority: 100, onSelect: () => setLifecycleOpen(true) }
    : { id: 'record-actions', kind: 'menu', label: common('header.moreActions'), compact: true, icon: 'ellipsis',
      priority: 10, items: [{ id: 'record-delete', label: t('recordLifecycle.delete'),
        onSelect: () => setLifecycleOpen(true) }] })
  return (
    <div className="flex h-full min-h-0 flex-col" data-nessie-private={section.value === 'finance' || undefined}>
      <ScreenHeader
        onBack={() => void navigate(objectId && provider && teamId
          ? `/comms/objects/${provider}/${teamId}/${objectId}` : '/comms/customers')}
        actions={section.value === 'finance' ? [] : actions}
        leading={section.value === 'finance' ? undefined : person?.leading}
        title={section.value === 'finance' ? finance('live.clientFinance')
          : detail?.record.displayName ?? summary?.displayName ?? t('detail.title')}
      />
      {watchOpen && watchScope ? <CrmRecordWatchDialog key={`${identity}:${watchScope.teamId}:${recordId}`}
        recordLoading={authorities.isLoading || waitingForCatalog || query.isLoading}
        source={watchSource} onClose={() => setWatchOpen(false)} /> : null}
      <PageBody>
        {financeSection.notice ? <p role="status">{finance('live.unavailable')}</p> : null}
        <QueryState loadingVariant="detail"
          errorLabel={t('fields.loadFailed')}
          loadingLabel={t('loading')}
          query={authorities}
        >
          {() =>
            scope || waitingForCatalog ? (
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
                  loadingVariant="detail"
                  query={waitingForCatalog
                    ? { isError: false, isLoading: true, refetch: catalog.refetch }
                    : {
                        isError: query.isError,
                        isLoading: query.isLoading,
                        refetch: () => {
                          if (catalog.isError) void catalog.refetch()
                          return query.refetch()
                        },
                      }}
                >
                  {() =>
                    detail && scope ? (
                      <>
                        <CrmRecordLifecycle key={`${identity}:${detail.schema.authorityId}:${detail.schema.authorityBinding}:${detail.schema.objectId}:${detail.record.id}`}
                          schema={detail.schema} record={detail.record} open={lifecycleOpen}
                          onClose={() => setLifecycleOpen(false)} />
                        {detail.record.deletedAt ? <>
                          <Notice tone="warning">{t('recordLifecycle.deletedHelp')}</Notice>
                          <CrmRecordFields schema={detail.schema} placedBy={detail.record} disabled
                            editable={() => false} errorOf={() => undefined} onChange={() => {}}
                            redactedKeys={detail.record.redactedKeys}
                            valueOf={field => detail.record.values[field.key]} />
                        </> : <>
                        {section.value !== 'finance' ? person?.intro : null}
                        <TabBar
                          ariaLabel={t('profiles.sections')}
                          idPrefix="client-record"
                          touchTarget
                          value={section.value}
                          items={panels.map((panel) => ({
                            value: panel.value,
                            label: panel.label ?? t(`profiles.sectionsLabels.${panel.value}`),
                          }))}
                          onChange={selectSection}
                        />
                        <div
                          aria-labelledby={`client-record-tab-${section.value}`}
                          id={`client-record-tabpanel-${section.value}`}
                          role="tabpanel"
                        >
                          {section.value === 'finance' && financeSection.enabled && scope ? (
                            <ClientFinanceContext key={financeSection.identity} crm={{ provider: scope.provider,
                              teamId: scope.teamId, authorityId: detail.schema.authorityId, role: isPerson ? 'person' : 'business',
                              objectId: detail.schema.objectId, recordId: detail.record.id }} />
                          ) : section.value === 'overview' && isPerson ? (
                            <PersonOverview schema={detail.schema} record={detail.record} onSection={selectSection} />
                          ) : section.value === 'timeline' && isPerson ? (
                            <PersonTimeline key={`${identity}:${detail.schema.authorityId}:${detail.schema.objectId}:${detail.record.id}`}
                              schema={detail.schema} recordId={detail.record.id} />
                          ) : section.value === 'tasks' && detail && scope ? (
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
                              {!isPerson && taskReference ? (
                                <PlannedEvents start={{ client: taskReference }}
                                  thing={{ record: calendarRecordKey(taskReference) }} />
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
                              targetObjectIds={section.targetObjectIds}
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
                        {catalog.data && !isPerson && section.value !== 'relationships' ? (
                          <Link
                            className="admin-button admin-button-secondary justify-self-start"
                            to={crmObjectsPath(scope, detail.schema.objectId)}
                          >
                            {t('profiles.openDirectory')}
                          </Link>
                        ) : null}
                        {section.value !== 'finance' ? (
                          <RelatedPanel
                            groups={['crm_record.tickets']}
                            seed={{ kind: 'crm_record', id: encodeCompositeEntityId('crm_record',
                              [scope.provider, detail.schema.objectId, detail.record.id]) }}
                          />
                        ) : null}
                        </>}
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
      {!detail?.record.deletedAt && section.value === 'tasks' ? <PageFooter><PaginationFooter {...taskRows} /></PageFooter> : null}
      {person?.dialogs}
    </div>
  )
}
