import { LoadMoreButton } from '../../../shared/LoadMoreButton'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { calendarRecordKey, type CrmObject, type CrmRecord } from '@nessie/schemas'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { useCrmJournal, useCrmRelationshipContext } from '../../../../facades/comms-crm/journal'
import { clientTaskPath, useClientTaskPreview } from '../../../../facades/comms/client-tasks'
import { formatDateTime } from '../../../../i18n/formatters'
import { Icon } from '../../../primitives/icons'
import { QueryState } from '../../../shared/QueryState'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { PlannedEvents } from '../../calendar/PlannedEvents'
import { clientTaskCreatePath } from '../tasks/ClientTaskList'
import { PersonTimelineEntry } from './PersonTimeline'

/** Facts stay facts: no generated biography, inferred relationship or hidden-field fallback. */
export const PersonOverview = ({ schema, record, onSection }: {
  schema: CrmObject; record: CrmRecord; onSection: (section: string) => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const reference = { provider: schema.provider, teamId: schema.teamId, objectId: schema.objectId, recordId: record.id }
  const isActive = !record.deletedAt
  const tasks = useClientTaskPreview(reference)
  const timeline = useCrmJournal(schema, record.id, isActive)
  const relationships = useCrmRelationshipContext(schema, record.id, isActive)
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
      {facts.length ? <Section title={t('personJournal.about')} actions={
        <button className="admin-button admin-button-secondary admin-button-compact"
          onClick={() => onSection('details')}>{t('personJournal.editDetails')}</button>}>
        <dl className="grid gap-3">{facts.map(fact => <div key={fact.key} className="grid gap-1">
          <dt className="text-xs text-[color:var(--tx3)]">{fact.label}</dt>
          <dd className="break-words text-sm">{fact.value}</dd>
        </div>)}</dl>
      </Section> : null}
      <Section title={t('personJournal.followUps')} actions={
        <Link className="admin-button admin-button-primary admin-button-compact" to={clientTaskCreatePath(reference)}>
          {t('personJournal.addFollowUp')}</Link>}>
        <QueryState query={tasks} errorLabel={t('tasks.loadFailed')} loadingLabel={t('tasks.loading')}>
          {() => tasks.data?.items.length ? <RowList label={t('personJournal.followUps')}>
            {tasks.data.items.map(({ task }) => <Row key={task.id} href={clientTaskPath(task.id)}
              title={task.title} wrapTitle subtitle={`${t('tasks.assignee')}: ${task.assigneeName}`}
              trailing={<Icon name="chevronRight" size="sm" />}>
              <span className={`mt-1 block text-sm ${task.dueDate && new Date(task.dueDate) < new Date()
                ? 'text-[color:var(--danger)]' : 'text-[color:var(--tx2)]'}`}>
                {t('tasks.due')}: {task.dueDate ? formatDateTime(task.dueDate, i18n.language) : t('tasks.none')}
                {task.dueDate && new Date(task.dueDate) < new Date() ? ` · ${t('tasks.overdue')}` : ''}
              </span>
              <span className="mt-1 block text-xs text-[color:var(--tx3)]">{t('tasks.reminder')}: {
                task.remindAt ? task.remindAt === task.dueDate ? t('personJournal.atDueTime')
                  : formatDateTime(task.remindAt, i18n.language) : t('tasks.none')}</span>
            </Row>)}
          </RowList> : <p className="text-sm text-[color:var(--tx3)]">{t(tasks.data?.meta.hasMore ? 'personJournal.moreFollowUps' : 'personJournal.noFollowUps')}</p>}
        </QueryState>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('tasks')}>{t('personJournal.allFollowUps')}</button>
      </Section>
      <PlannedEvents start={{ client: reference }} thing={{ record: calendarRecordKey(reference) }} />
    </div>
    <div className="grid content-start gap-6">
      <Section title={t('personJournal.latest')} actions={
        <Link className="admin-button admin-button-secondary admin-button-compact"
          to={`${crmRecordPath(schema, record.id)}?section=timeline&entry=note`}>{t('personJournal.addNote')}</Link>}>
        <QueryState className="py-2" query={timeline} errorLabel={t('personJournal.loadFailed')} loadingLabel={t('loading')}>
          {() => latest ? <PersonTimelineEntry entry={latest} compact schema={schema} />
            : <p className="text-sm text-[color:var(--tx3)]">{t('personJournal.empty')}</p>}
        </QueryState>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('timeline')}>{t('personJournal.openTimeline')}</button>
      </Section>
      <Section title={t('personJournal.relationships')}>
        <QueryState className="py-2" query={relationships} errorLabel={t('personJournal.relationshipsFailed')} loadingLabel={t('loading')}>
          {() => links.length ? <RowList label={t('personJournal.relationships')}>{links.map(link =>
            <Row key={link.linkId} wrapTitle ariaLabel={`${link.relationship} ${link.displayName}`} title={<><span className="block text-xs text-[color:var(--tx3)]">{link.relationship}</span>
              {link.displayName}</>} trailing={<Icon name="chevronRight" size="sm" />}
              href={crmRecordPath({ ...schema, kind: 'objects', objectId: link.objectId }, link.recordId)} />)}
          </RowList> : <p className="text-sm text-[color:var(--tx3)]">{t(relationships.hasNextPage ? 'personJournal.moreRelationships' : 'personJournal.noRelationships')}</p>}
        </QueryState>
        <LoadMoreButton className="admin-button admin-button-secondary justify-self-start" query={relationships}>
          {t('profiles.showMore')}
        </LoadMoreButton>
        <button className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onSection('relationships')}>{t(links.length || relationships.isError
            ? 'personJournal.manageRelationships' : 'personJournal.addRelationship')}</button>
      </Section>
    </div>
  </div>
}
