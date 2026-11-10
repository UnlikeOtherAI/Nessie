import { Link } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrmJournalEntry, CrmJournalInput, CrmObject } from '@nessie/schemas'
import { crmRecordPath, useCrmAction } from '../../../../facades/comms-crm/records'
import { crmJournalBase, useCrmJournal } from '../../../../facades/comms-crm/journal'
import { useConsumedIntent } from '../../../../navigation/intent'
import { formatDateTime } from '../../../../i18n/formatters'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { CrmMutationFeedback } from '../crm-records/CrmMutationFeedback'

const localNow = () => {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
export const PersonTimelineEntry = ({ entry, compact = false, schema }: {
  entry: CrmJournalEntry; compact?: boolean; schema?: CrmObject
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const known = ['call', 'meeting', 'email', 'message', 'custom', 'note'].includes(entry.activityKind ?? '')
  return <article className="grid min-w-0 gap-2 border-b border-[color:var(--sep)] py-3">
    <p className="text-xs text-[color:var(--tx3)]">
      {t(`personJournal.kinds.${entry.kind === 'note' ? 'note' : known ? entry.activityKind : 'custom'}`)}
      {' · '}<time dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt, i18n.language)}</time>
    </p>
    <h3 className="break-words font-medium">{entry.title ?? t('personJournal.untitled')}</h3>
    {entry.body ? <p className={`whitespace-pre-wrap break-words text-sm text-[color:var(--tx2)] ${compact ? 'line-clamp-3' : ''}`}>
      {entry.body}</p> : null}
    {schema && entry.objectId ? <Link className="justify-self-start text-sm underline"
      to={crmRecordPath({ ...schema, kind: 'objects', objectId: entry.objectId }, entry.id)}>
      {t('recordLifecycle.openRecord')}</Link> : null}
    {entry.redacted ? <p className="text-xs text-[color:var(--tx3)]">{t('personJournal.someRestricted')}</p> : null}
  </article>
}

const PersonJournalForm = ({ schema, recordId, initialKind, onClose }: {
  schema: CrmObject; recordId: string; initialKind: 'note' | 'call'; onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const [kind, setKind] = useState<CrmJournalInput['kind']>(initialKind)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [occurredAt, setOccurredAt] = useState(localNow)
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const action = useCrmAction(schema, onClose, { basePath: crmJournalBase(schema, recordId) })
  return <form className="grid gap-4 border-b border-[color:var(--sep)] pb-4"
    onSubmit={event => {
      event.preventDefault()
      void action.run({ method: 'post', path: '', body: { authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion,
        entry: { kind, title, body, occurredAt: kind === 'note' ? new Date().toISOString()
          : new Date(occurredAt).toISOString(), idempotencyKey } } })
    }}>
    <fieldset disabled={action.pending || action.result?.state === 'confirmation'}
      className="grid gap-4 [&_:disabled]:opacity-100 [&_:disabled]:text-[color:var(--tx)]">
      <FormField label={t('personJournal.kind')}><Select value={kind}
        onChange={event => setKind(event.target.value as CrmJournalInput['kind'])}>
        {(['note', 'call', 'meeting', 'email', 'message', 'custom'] as const).map(value =>
          <option key={value} value={value}>{t(`personJournal.kinds.${value}`)}</option>)}
      </Select></FormField>
      <FormField label={t('personJournal.title')}><Input required maxLength={300} value={title}
        onChange={event => setTitle(event.target.value)} /></FormField>
      {kind !== 'note' ? <FormField label={t('personJournal.when')}
        help={`${t('profiles.hours.timeZone')}: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}>
        <Input required type="datetime-local" value={occurredAt}
          onChange={event => setOccurredAt(event.target.value)} /></FormField> : null}
      <FormField label={t('personJournal.body')}><Textarea required={kind === 'note'} maxLength={100000}
        rows={5} value={body} onChange={event => setBody(event.target.value)} /></FormField>
    </fieldset>
    <CrmMutationFeedback errorLabel={['CRM_UNAVAILABLE', 'CRM_UPSTREAM_ERROR', 'failed'].includes(action.error)
      ? t('personJournal.saveFailed', { action: t(kind === 'note' ? 'personJournal.saveNote' : 'personJournal.saveInteraction') })
      : undefined} action={action} onDismiss={onClose} showSaved={false} />
    {action.result?.state !== 'confirmation' ? <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={action.pending
        || !title.trim() || (kind === 'note' && !body.trim())}>
        {t(kind === 'note' ? 'personJournal.saveNote' : 'personJournal.saveInteraction')}</button>
      <button className="admin-button admin-button-secondary" type="button" disabled={action.pending}
        onClick={onClose}>{t('fields.cancel')}</button>
    </div> : null}
  </form>
}

export const PersonTimeline = ({ schema, recordId }: { schema: CrmObject; recordId: string }) => {
  const { t } = useTranslation('commsCrm')
  const query = useCrmJournal(schema, recordId)
  const intent = useConsumedIntent('entry')
  const [entry, setEntry] = useState<'note' | 'call' | null>(null)
  useEffect(() => { if (intent.value === 'note') setEntry('note') }, [intent.serial, intent.value])
  const items = query.data?.pages.flatMap(page => page.items) ?? []
  return <section className="grid min-w-0 max-w-3xl gap-4" aria-label={t('personJournal.timeline')}>
    {entry ? <PersonJournalForm schema={schema} recordId={recordId} initialKind={entry}
      onClose={() => setEntry(null)} />
      : <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-primary" onClick={() => setEntry('note')}>
          {t('personJournal.addNote')}</button>
        <button className="admin-button admin-button-secondary" onClick={() => setEntry('call')}>
          {t('personJournal.logInteraction')}</button>
      </div>}
    <QueryState query={query} errorLabel={t('personJournal.loadFailed')} loadingLabel={t('loading')}>
      {() => items.length ? <div>{items.map(item =>
        <PersonTimelineEntry key={item.id} entry={item} schema={schema} />)}</div>
        : <p className="text-sm text-[color:var(--tx3)]">{t('personJournal.empty')}</p>}
    </QueryState>
    {query.hasNextPage ? <button className="admin-button admin-button-secondary justify-self-start"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {t('profiles.showMore')}</button> : null}
  </section>
}
