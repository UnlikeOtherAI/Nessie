import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ClientRecordReferenceSchema,
  clientFieldValueEditable,
  clientFieldValueValid,
  type CrmField,
  type CrmObject,
  type CrmRecord,
} from '@nessie/schemas'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'
import { useCrmIdentity, useCrmAction } from '../../../../facades/comms-crm/records'
import { CrmFieldControl } from './CrmFieldControl'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { fieldRequired, recordFormLayout, recordFormShape, WIDE_TYPES } from './record-form-layout'

/**
 * The same typed form creates and patches contacts, businesses, locations and
 * any other record. It asks for what a person fills in first — the name, the
 * ways to reach them, where they are in the pipeline — and keeps the rest of
 * the CRM's fields behind "More fields", open when one already holds a value.
 * What was typed is a draft until it is saved. A refusal lands on its field.
 */
export const CrmRecordForm = ({
  schema,
  record,
  beforeActions,
  formId,
  onCancel,
  onCreated,
  onPendingChange,
  initialValues,
  onSaved,
  onDirty,
  draftContext,
  submitLabel,
}: {
  schema: CrmObject
  record?: CrmRecord
  /** What the host asks after the record's own fields and before the buttons: which list a new contact joins. */
  beforeActions?: ReactNode
  /** The host draws the buttons (in a dialog's footer) and submits by this id; the form then draws none. */
  formId?: string
  initialValues?: Record<string, unknown>
  draftContext?: string
  onCancel?: () => void
  onSaved?: () => void
  onDirty?: () => void
  onCreated?: (id: string, name: string) => void
  onPendingChange?: (pending: boolean) => void
  /** A new record's button, in the words of the host that asked for it. */
  submitLabel?: string | undefined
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
  const affiliation = recordFormShape(schema) === 'affiliation'
  const person = ClientRecordReferenceSchema.safeParse(changed.person ?? record?.values.person)
  const suggestedName = person.success
    ? person.data.displayName?.trim() || person.data.recordId : ''
  const nameValue = Object.hasOwn(changed, schema.nameField)
    ? changed[schema.nameField] : record?.values[schema.nameField] ?? suggestedName
  const [openPicker, setOpenPicker] = useState<string | null>(null)
  const [invalidKeys, setInvalidKeys] = useState<string[]>([])
  const action = useCrmAction(schema, (result) => {
    draft.clear({})
    onSaved?.()
    if (result.recordId) onCreated?.(result.recordId,
      typeof nameValue === 'string' ? nameValue : '')
  })
  const frozen = action.pending || action.result?.state === 'confirmation'
  useEffect(() => {
    onPendingChange?.(frozen)
  }, [frozen, onPendingChange])
  const layout = recordFormLayout(schema, record, initialValues)
  const valueOf = (field: CrmField): unknown =>
    field.key === schema.nameField && affiliation ? nameValue
      : Object.hasOwn(changed, field.key) ? changed[field.key] : record?.values[field.key]
  const editable = (field: CrmField): boolean =>
    !field.readOnly &&
    !record?.redactedKeys.includes(field.key) &&
    !(record && (field.immutableOnUpdate || !clientFieldValueEditable(field, record.values[field.key])))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen || Object.keys(changed).length === 0) return
    // Every required field is checked, not only the ones touched: a record
    // without its name would otherwise travel to the CRM to be refused there.
    const fields = [...layout.primary, ...layout.more.flatMap((group) => group.fields)]
    const invalid = fields
      .filter((field) => editable(field) && (Object.hasOwn(changed, field.key) || (!record && fieldRequired(field))))
      .filter((field) => !clientFieldValueValid({ ...field, required: fieldRequired(field) }, valueOf(field)))
      .map((field) => field.key)
    setInvalidKeys(invalid)
    if (invalid.length > 0) return
    void action.run({
      method: record ? 'patch' : 'post',
      path: `/records${record ? `/${encodeURIComponent(record.id)}` : ''}`,
      body: {
        authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion,
        values: affiliation && !record ? { ...changed, [schema.nameField]: nameValue } : changed,
        ...(record ? { version: record.version } : {}),
      },
    })
  }

  const control = (field: CrmField) => (
    <div className={WIDE_TYPES.has(field.type) || field.type === 'personal_name' ? 'sm:col-span-2' : undefined} key={field.key}>
      <CrmFieldControl
        disabled={frozen}
        error={invalidKeys.includes(field.key)
          ? t(fieldRequired(field) && valueOf(field) == null ? 'fields.requiredValue' : 'fields.invalidValue')
          : undefined}
        field={{ ...field, readOnly: !editable(field), required: fieldRequired(field) }}
        scope={schema}
        openPicker={openPicker}
        onOpenPicker={setOpenPicker}
        onChange={(value) => {
          onDirty?.()
          setInvalidKeys((keys) => keys.filter((key) => key !== field.key))
          setChanged((previous) => ({ ...previous, [field.key]: value }))
        }}
        redacted={record?.redactedKeys.includes(field.key)}
        value={valueOf(field)}
      />
    </div>
  )
  const moreCount = layout.more.reduce((sum, group) => sum + group.fields.length, 0)
  const moreOpen = layout.more.some((group) =>
    group.fields.some((field) => valueOf(field) != null || invalidKeys.includes(field.key)))

  return (
    <form className="grid gap-5" id={formId} onSubmit={submit}>
      <CrmMutationFeedback action={action} showSaved={!onSaved} />
      {invalidKeys.length > 0 ? (
        <Notice role="alert" tone="danger">{t('profiles.invalidValues')}</Notice>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">{layout.primary.map(control)}</div>
      {moreCount > 0 ? (
        <details className="grid gap-4" open={moreOpen || undefined}>
          <summary className="cursor-pointer text-sm font-medium text-[color:var(--lnk)] hover:underline">
            {t('profiles.moreFieldsCount', { count: moreCount })}
          </summary>
          {layout.more.map((group) => (
            <div className="grid gap-4" key={group.key}>
              {group.label ? <p className="text-sm font-semibold text-[color:var(--tx)]">{group.label}</p> : null}
              <div className="grid gap-4 sm:grid-cols-2">{group.fields.map(control)}</div>
            </div>
          ))}
        </details>
      ) : null}
      {beforeActions}
      {formId ? null : <div className="flex justify-end gap-2">
        {onCancel ? (
          <button className="admin-button admin-button-secondary" disabled={action.pending} onClick={onCancel} type="button">
            {t('create.cancel')}
          </button>
        ) : null}
        <button
          className="admin-button admin-button-primary"
          disabled={frozen || Object.keys(changed).length === 0}
          type="submit"
        >
          {!action.pending && !record && submitLabel ? submitLabel : t(
            action.pending
              ? 'fields.saving'
              : record
                ? 'fields.save'
                : schema.kind === 'contacts'
                  ? 'create.submit'
                  : schema.kind === 'businesses'
                    ? 'businesses.create'
                  : affiliation ? 'profiles.add.affiliation' : 'profiles.createRecord',
          )}
        </button>
      </div>}
    </form>
  )
}
