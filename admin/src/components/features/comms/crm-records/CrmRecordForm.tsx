import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  clientFieldValueEditable,
  clientFieldValueValid,
  type CrmObject,
  type CrmRecord,
} from '@nessie/schemas'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'
import { useCrmIdentity, useCrmAction } from '../../../../facades/comms-crm/records'
import { Input } from '../../../shared/FormControls'
import { CrmFieldControl } from './CrmFieldControl'
import { CrmMutationFeedback } from './CrmMutationFeedback'

/** The same typed form creates and patches contacts and businesses. */
export const CrmRecordForm = ({
  schema,
  record,
  onCreated,
  onPendingChange,
  initialValues,
  onSaved,
  onDirty,
  draftContext,
}: {
  schema: CrmObject
  record?: CrmRecord
  initialValues?: Record<string, unknown>
  draftContext?: string
  onSaved?: () => void
  onDirty?: () => void
  onCreated?: (id: string) => void
  onPendingChange?: (pending: boolean) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const identity = useCrmIdentity()
  const draft = useDraft<Record<string, unknown>>(
    draftKey(
      'client-record',
      `${identity}:${schema.teamId}:${schema.authorityId}:${schema.authorityVersion}:${schema.objectId}:${schema.schemaVersion}:${record?.id ?? `new:${draftContext ?? 'global'}`}:${record?.version ?? ''}`,
    ),
    {
      initial: initialValues ?? {},
      revive: (stored) => {
        if (
          !stored ||
          typeof stored !== 'object' ||
          Array.isArray(stored) ||
          JSON.stringify(stored).length > 65536
        )
          return null
        const values = stored as Record<string, unknown>
        return Object.keys(values).every((key) =>
          schema.fields.some(
            (field) =>
              field.key === key &&
              !field.readOnly &&
              !record?.redactedKeys.includes(key) &&
              !(record && field.immutableOnUpdate),
          ),
        )
          ? values
          : null
      },
    },
  )
  const changed = draft.draft
  const setChanged = draft.setDraft
  const [openPicker, setOpenPicker] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const action = useCrmAction(schema, (result) => {
    draft.clear({})
    onSaved?.()
    if (result.recordId) onCreated?.(result.recordId)
  })
  const frozen = action.pending || action.result?.state === 'confirmation'
  useEffect(() => {
    onPendingChange?.(frozen)
  }, [frozen, onPendingChange])
  const visible = schema.fields.filter(
    (field) =>
      (all ||
        field.custom ||
        field.key === schema.nameField ||
        ['firstname', 'lastname', 'email', 'domain'].includes(field.key) ||
        ((field.required || field.profileRequired) && !field.hasDefault) ||
        record?.values[field.key] != null ||
        initialValues?.[field.key] != null) &&
      field.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  )
  const groups = new Map<string, typeof visible>()
  for (const field of visible) {
    const primary =
      field.key === schema.nameField ||
      ['firstname', 'lastname', 'email', 'domain'].includes(field.key) ||
      ((field.required || field.profileRequired) && !field.hasDefault) ||
      record?.values[field.key] != null ||
      initialValues?.[field.key] != null
    const group = primary ? 'primary' : (field.group ?? 'additional')
    groups.set(group, [...(groups.get(group) ?? []), field])
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen || Object.keys(changed).length === 0) return
    if (
      Object.entries(changed).some(([key, value]) => {
        const field = schema.fields.find((item) => item.key === key)
        return (
          !field ||
          !clientFieldValueValid(
            { ...field, required: field.required || field.profileRequired === true },
            value,
          )
        )
      })
    ) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    void action.run({
      method: record ? 'patch' : 'post',
      path: `/records${record ? `/${encodeURIComponent(record.id)}` : ''}`,
      body: {
        authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion,
        values: changed,
        ...(record ? { version: record.version } : {}),
      },
    })
  }
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <CrmMutationFeedback action={action} showSaved={!onSaved} />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          aria-label={t('fields.search')}
          className="max-w-sm"
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('fields.search')}
          type="search"
          value={search}
        />
        <button
          aria-pressed={all}
          className="admin-button admin-button-secondary"
          onClick={() => setAll(!all)}
          type="button"
        >
          {t(all ? 'fields.showLess' : 'fields.showAll')}
        </button>
      </div>
      {invalid ? (
        <Notice role="alert" tone="danger">
          {t('profiles.invalidValues')}
        </Notice>
      ) : null}
      {Array.from(groups.entries()).map(([group, fields]) => (
        <details
          key={group}
          open={
            Boolean(search) ||
            fields.some(
              (field) =>
                field.key === schema.nameField ||
                ((field.required || field.profileRequired) && !field.hasDefault),
            )
          }
        >
          <summary className="cursor-pointer py-2 text-sm font-semibold text-[color:var(--tx)]">
            {group === 'primary'
              ? t('profiles.details')
              : (fields[0]?.groupLabel ?? t('profiles.moreFields'))}
          </summary>
          <div className="grid gap-4 py-3 sm:grid-cols-2">
            {fields.map((field) => (
              <div
                className={
                  ['personal_name', 'location', 'currency', 'hours', 'json', 'reference'].includes(
                    field.type,
                  )
                    ? 'sm:col-span-2'
                    : undefined
                }
                key={field.key}
              >
                <CrmFieldControl
                  disabled={frozen}
                  field={{
                    ...field,
                    required: field.required || field.profileRequired === true,
                    readOnly:
                      field.readOnly ||
                      Boolean(
                        record &&
                        (field.immutableOnUpdate ||
                          !clientFieldValueEditable(field, record.values[field.key])),
                      ),
                  }}
                  scope={schema}
                  openPicker={openPicker}
                  onOpenPicker={setOpenPicker}
                  onChange={(value) => {
                    onDirty?.()
                    setChanged((previous) => ({ ...previous, [field.key]: value }))
                  }}
                  redacted={record?.redactedKeys.includes(field.key)}
                  value={
                    Object.hasOwn(changed, field.key)
                      ? changed[field.key]
                      : record?.values[field.key]
                  }
                />
              </div>
            ))}
          </div>
        </details>
      ))}
      <div className="flex justify-end">
        <button
          className="admin-button admin-button-primary"
          disabled={frozen || Object.keys(changed).length === 0}
          type="submit"
        >
          {t(
            action.pending
              ? 'fields.saving'
              : record
                ? 'fields.save'
                : schema.kind === 'contacts'
                  ? 'create.submit'
                  : schema.kind === 'businesses'
                    ? 'businesses.create'
                    : 'profiles.createRecord',
          )}
        </button>
      </div>
    </form>
  )
}
