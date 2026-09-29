import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrmObject, CrmRecord } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Input } from '../../../shared/FormControls'
import { CrmFieldControl } from './CrmFieldControl'
import { CrmMutationFeedback } from './CrmMutationFeedback'

/** The same typed form creates and patches contacts and businesses. */
export const CrmRecordForm = ({ schema, record, onCreated, onPendingChange }: {
  schema: CrmObject; record?: CrmRecord; onCreated?: (id: string) => void; onPendingChange?: (pending: boolean) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const [changed, setChanged] = useState<Record<string, unknown>>({})
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const action = useCrmAction(schema, (result) => { setChanged({}); if (result.recordId) onCreated?.(result.recordId) })
  const frozen = action.pending || action.result?.state === 'confirmation'
  useEffect(() => { onPendingChange?.(frozen) }, [frozen, onPendingChange])
  const visible = schema.fields.filter((field) => (all || field.custom || field.key === schema.nameField || ['firstname', 'lastname', 'email', 'domain'].includes(field.key)
    || (field.required && !field.hasDefault) || record?.values[field.key] != null)
    && field.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen || Object.keys(changed).length === 0) return
    void action.run({ method: record ? 'patch' : 'post',
      path: `/records${record ? `/${encodeURIComponent(record.id)}` : ''}`,
      body: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
        values: changed, ...(record ? { version: record.version } : {}) } })
  }
  return <form className="grid gap-4" onSubmit={submit}>
    <CrmMutationFeedback action={action} />
    <div className="flex flex-wrap items-center gap-3">
      <Input aria-label={t('fields.search')} className="max-w-sm" onChange={(event) => setSearch(event.target.value)}
        placeholder={t('fields.search')} type="search" value={search}
      />
      <button aria-pressed={all} className="admin-button admin-button-secondary" onClick={() => setAll(!all)} type="button">
        {t(all ? 'fields.showLess' : 'fields.showAll')}
      </button>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      {visible.map((field) => <CrmFieldControl disabled={frozen} field={field} key={field.key}
        onChange={(value) => setChanged((previous) => ({ ...previous, [field.key]: value }))}
        redacted={record?.redactedKeys.includes(field.key)}
        value={Object.hasOwn(changed, field.key) ? changed[field.key] : record?.values[field.key]}
      />)}
    </div>
    <div className="flex justify-end">
      <button className="admin-button admin-button-primary" disabled={frozen
        || Object.keys(changed).length === 0} type="submit">
        {t(action.pending ? 'fields.saving' : record ? 'fields.save' : 'businesses.create')}
      </button>
    </div>
  </form>
}
