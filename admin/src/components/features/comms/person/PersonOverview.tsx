import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CrmObject, CrmRecord } from '@nessie/schemas'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { useCrmJournal, useCrmRelationshipContext } from '../../../../facades/comms-crm/journal'
import { clientTaskPath, useClientTaskPreview } from '../../../../facades/comms/client-tasks'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'
import { clientTaskCreatePath } from '../tasks/ClientTaskList'
import { PersonTimelineEntry } from './PersonTimeline'

/** Facts stay facts: no generated biography, inferred relationship or hidden-field fallback. */
export const PersonOverview = ({ schema, record, onSection }: {
  schema: CrmObject; record: CrmRecord; onSection: (section: string) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const reference = { provider: schema.provider, teamId: schema.teamId, objectId: schema.objectId, recordId: record.id }
  const tasks = useClientTaskPreview(reference)
  const timeline = useCrmJournal(schema, record.id)
  const relationships = useCrmRelationshipContext(schema, record.id)
  const latest = timeline.data?.pages[0]?.items[0]
  const links = relationships.data?.pages.flatMap(page => page.items) ?? []
  const facts = schema.fields.flatMap(field => {
    if (record.redactedKeys.includes(field.key) || field.key === schema.nameField
      || !(['email', 'phone'].includes(field.type) || ['title', 'lifecycle_stage'].includes(field.key))) return []
    const raw = record.values[field.key]
    const values = (Array.isArray(raw) ? raw : [raw]).filter((value): value is string => typeof value === 'string')
    const value = values.map(value => field.options.find(option => option.value === value)?.label ?? value).join(', ')
    return value ? [{ key: field.key, label: field.label, value }] : []
  })
  return <div className="grid min-w-0 gap-6 lg:grid-cols-2">
    <div className="grid content-start gap-6">
      {facts.length ? <section aria-label={t('personJournal.about')} className="grid gap-3">
        <h2 className="font-semibold">{t('personJournal.about')}</h2>
        <dl className="grid gap-3">{facts.map(fact => <div key={fact.key} className="grid gap-1">
          <dt className="text-xs text-[color:var(--tx3)]">{fact.label}</dt>
          <dd className="break-words text-sm">{fact.value}</dd>
        </div>)}</dl>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('details')}>{t('personJournal.editDetails')}</button>
      </section> : null}
      <section aria-label={t('personJournal.followUps')} className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t('personJournal.followUps')}</h2>
          <Link className="admin-button admin-button-primary admin-button-compact" to={clientTaskCreatePath(reference)}>
            {t('personJournal.addFollowUp')}</Link>
        </div>
        <QueryState query={tasks} errorLabel={t('tasks.loadFailed')} loadingLabel={t('tasks.loading')}>
          {() => tasks.data?.items.length ? <RowList label={t('personJournal.followUps')}>
            {tasks.data.items.map(({ task }) => <Row key={task.id} href={clientTaskPath(task.id)}
              title={task.title} wrapTitle subtitle={task.assigneeName}>
              <span className={`mt-1 block text-sm ${task.dueDate && new Date(task.dueDate) < new Date()
                ? 'text-[color:var(--danger)]' : 'text-[color:var(--tx2)]'}`}>
                {t('tasks.due')}: {task.dueDate ? new Date(task.dueDate).toLocaleString() : t('tasks.none')}
              </span>
              <span className="mt-1 block text-xs text-[color:var(--tx3)]">{t('tasks.reminder')}: {
                task.remindAt ? new Date(task.remindAt).toLocaleString() : t('tasks.none')}</span>
            </Row>)}
          </RowList> : <p className="text-sm text-[color:var(--tx3)]">{t('personJournal.noFollowUps')}</p>}
        </QueryState>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('tasks')}>{t('personJournal.allFollowUps')}</button>
      </section>
    </div>
    <div className="grid content-start gap-6">
      <section aria-label={t('personJournal.latest')} className="grid gap-3">
        <h2 className="font-semibold">{t('personJournal.latest')}</h2>
        <QueryState query={timeline} errorLabel={t('personJournal.loadFailed')} loadingLabel={t('loading')}>
          {() => latest ? <PersonTimelineEntry entry={latest} compact />
            : <p className="text-sm text-[color:var(--tx3)]">{t('personJournal.empty')}</p>}
        </QueryState>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('timeline')}>{t('personJournal.openTimeline')}</button>
      </section>
      <section aria-label={t('personJournal.relationships')} className="grid gap-3">
        <h2 className="font-semibold">{t('personJournal.relationships')}</h2>
        <QueryState query={relationships} errorLabel={t('personJournal.relationshipsFailed')} loadingLabel={t('loading')}>
          {() => links.length ? <RowList label={t('personJournal.relationships')}>{links.map(link =>
            <Row key={link.linkId} wrapTitle title={link.displayName} subtitle={link.relationship}
              href={crmRecordPath({ ...schema, kind: 'objects', objectId: link.objectId }, link.recordId)} />)}
          </RowList> : <p className="text-sm text-[color:var(--tx3)]">{t('personJournal.noRelationships')}</p>}
        </QueryState>
        {relationships.hasNextPage ? <button className="admin-button admin-button-secondary justify-self-start"
          disabled={relationships.isFetchingNextPage} onClick={() => void relationships.fetchNextPage()}>
          {t('profiles.showMore')}</button> : null}
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('relationships')}>{t('personJournal.manageRelationships')}</button>
      </section>
    </div>
  </div>
}
