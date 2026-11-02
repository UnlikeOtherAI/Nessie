import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ClientRecordReferenceSchema,
  clientFieldValueValid,
  type CrmField,
  type CrmObject,
} from '@nessie/schemas'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'
import { useCrmIdentity, useCrmAction } from '../../../../facades/comms-crm/records'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { CrmRecordFields } from './CrmRecordFields'
import { fieldRequired, recordFormLayout, recordFormShape } from './record-form-layout'

/**
 * A new contact, business, location or any other record, in the CRM's own
 * fields (`CrmRecordFields`). Nothing exists until the person presses the
 * button that creates it, so what they typed is kept as a draft until then;
 * every required field is checked first, and a refusal lands on its field.
 */
export const CreateCrmRecordForm = ({
  schema,
  beforeActions,
  formId,
  onCancel,
  onCreated,
  onPendingChange,
  initialValues,
  draftContext,
  submitLabel,
}: {
  schema: CrmObject
  /** What the host asks after the record's own fields and before the buttons: which list a new contact joins. */
  beforeActions?: ReactNode
  /** The host draws the buttons (in a dialog's footer) and submits by this id; the form then draws none. */
  formId?: string
  initialValues?: Record<string, unknown>
  draftContext?: string
  onCancel?: () => void
  onCreated?: (id: string, name: string) => void
  onPendingChange?: (pending: boolean) => void
  /** The button, in the words of the host that asked for the record: "Create person" for a contact's. */
  submitLabel?: string | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const identity = useCrmIdentity()
  const draft = useDraft<Record<string, unknown>>(
    draftKey(
      'client-record',
      `${identity}:${schema.teamId}:${schema.authorityId}:${schema.authorityVersion}:${schema.objectId}:${schema.schemaVersion}:new:${draftContext ?? 'global'}:`,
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
          schema.fields.some((field) => field.key === key && !field.readOnly))
          ? values
          : null
      },
    },
  )
  const changed = draft.draft
  const setChanged = draft.setDraft
  const affiliation = recordFormShape(schema) === 'affiliation'
  const person = ClientRecordReferenceSchema.safeParse(changed.person)
  const suggestedName = person.success
    ? person.data.displayName?.trim() || person.data.recordId : ''
  const nameValue = Object.hasOwn(changed, schema.nameField) ? changed[schema.nameField] : suggestedName
  const [invalidKeys, setInvalidKeys] = useState<string[]>([])
  const action = useCrmAction(schema, (result) => {
    draft.clear({})
    if (result.recordId) onCreated?.(result.recordId,
      typeof nameValue === 'string' ? nameValue : '')
  })
  const frozen = action.pending || action.result?.state === 'confirmation'
  useEffect(() => {
    onPendingChange?.(frozen)
  }, [frozen, onPendingChange])
  const valueOf = (field: CrmField): unknown =>
    field.key === schema.nameField && affiliation ? nameValue : changed[field.key]
  const editable = (field: CrmField): boolean => !field.readOnly

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (frozen || Object.keys(changed).length === 0) return
    // Every required field is checked, not only the ones touched: a record
    // without its name would otherwise travel to the CRM to be refused there.
    const layout = recordFormLayout(schema, undefined, initialValues)
    const fields = [...layout.primary, ...layout.more.flatMap((group) => group.fields)]
    const invalid = fields
      .filter((field) => editable(field) && (Object.hasOwn(changed, field.key) || fieldRequired(field)))
      .filter((field) => !clientFieldValueValid({ ...field, required: fieldRequired(field) }, valueOf(field)))
      .map((field) => field.key)
    setInvalidKeys(invalid)
    if (invalid.length > 0) return
    void action.run({
      method: 'post',
      path: '/records',
      body: {
        authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion,
        values: affiliation ? { ...changed, [schema.nameField]: nameValue } : changed,
      },
    })
  }

  return (
    <form className="grid gap-5" id={formId} noValidate onSubmit={submit}>
      <CrmMutationFeedback action={action} />
      {invalidKeys.length > 0 ? (
        <Notice role="alert" tone="danger">{t('profiles.invalidValues')}</Notice>
      ) : null}
      <CrmRecordFields
        disabled={frozen}
        editable={editable}
        errorOf={(field) => invalidKeys.includes(field.key)
          ? t(fieldRequired(field) && valueOf(field) == null ? 'fields.requiredValue' : 'fields.invalidValue')
          : undefined}
        initialValues={initialValues}
        onChange={(field, value) => {
          setInvalidKeys((keys) => keys.filter((key) => key !== field.key))
          setChanged((previous) => ({ ...previous, [field.key]: value }))
        }}
        schema={schema}
        valueOf={valueOf}
      />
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
          {!action.pending && submitLabel ? submitLabel : t(
            action.pending
              ? 'fields.saving'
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
