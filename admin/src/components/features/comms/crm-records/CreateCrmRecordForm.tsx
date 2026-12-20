import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import {
  ClientRecordReferenceSchema,
  CrmMutationResultSchema,
  CrmRecordWriteSchema,
  clientFieldValueValid,
  type CrmField,
  type CrmObject,
} from '@nessie/schemas'
import { draftKey, useDraft } from '../../../../hooks/useDraft'
import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { useCrmIdentity, useCrmAction } from '../../../../facades/comms-crm/records'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { CrmRecordFields } from './CrmRecordFields'
import { fieldRequired, recordFormLayout, recordFormShape } from './record-form-layout'

// The attempt is persisted before dispatch, so a remount can only replay its exact body.
const CreateBody = CrmRecordWriteSchema.extend({ idempotencyKey: z.string().uuid() })
const CreateDraft = z.object({
  values: z.record(z.unknown()),
  attempt: z.object({
    body: CreateBody, result: CrmMutationResultSchema.nullable(), reconcile: z.boolean().default(true),
  }).strict().nullable(),
}).strict()
type CrmCreateDraft = z.infer<typeof CreateDraft>

const useCrmCreateDraft = (identity: string, schema: CrmObject,
  initialValues: Record<string, unknown> = {}, context = 'global') => useDraft<CrmCreateDraft>(
  draftKey('client-record',
    `${identity}:${schema.provider}:${schema.teamId}:${schema.kind}:${schema.authorityId}:${schema.objectId}:new:${context}`),
  {
    initial: { values: initialValues, attempt: null },
    isEmpty: (value) => value.attempt === null && Object.keys(value.values).length === 0,
    revive: (stored) => {
      const parsed = CreateDraft.safeParse(stored)
      if (!parsed.success) return null
      // Pending attempts retain their original schema/body even if the live schema changes.
      if (parsed.data.attempt) return { ...parsed.data, values: parsed.data.attempt.body.values }
      return Object.keys(parsed.data.values).every((key) =>
        schema.fields.some((field) => field.key === key && !field.readOnly)) ? parsed.data : null
    },
  },
)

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
  onRecoveryChange,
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
  onRecoveryChange?: (recovering: boolean) => void
  /** The button, in the words of the host that asked for the record: "Create person" for a contact's. */
  submitLabel?: string | undefined
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const { t: common } = useTranslation('common')
  const identity = useCrmIdentity()
  const draft = useCrmCreateDraft(identity, schema, initialValues, draftContext)
  const { readDraft, setDraft, flush } = draft
  const changed = draft.draft.values
  const attempt = draft.draft.attempt
  const [storageError, setStorageError] = useState(false)
  const [showChallenge, setShowChallenge] = useState(true)
  const preparing = useRef(false)
  const [persisting, setPersisting] = useState(false)
  const affiliation = recordFormShape(schema) === 'affiliation'
  const person = ClientRecordReferenceSchema.safeParse(changed.person)
  const suggestedName = person.success
    ? person.data.displayName?.trim() || person.data.recordId : ''
  const nameValue = Object.hasOwn(changed, schema.nameField) ? changed[schema.nameField] : suggestedName
  const [invalidKeys, setInvalidKeys] = useState<string[]>([])
  const actionScope = attempt ? { ...schema, authorityVersion: attempt.body.authorityVersion } : schema
  const action = useCrmAction(actionScope, (result) => {
    draft.clear({ values: {}, attempt: null })
    if (result.recordId) onCreated?.(result.recordId,
      typeof nameValue === 'string' ? nameValue : '')
  }, { recovered: showChallenge && !attempt?.reconcile ? attempt?.result : null,
    onRefused: (failure) => {
      const notApplied =
        (failure.details && typeof failure.details === 'object'
          && 'createAttemptState' in failure.details
          && failure.details.createAttemptState === 'not_applied')
        || failure.status === 400
        || failure.status === 422
      if (notApplied) {
        setDraft((current) => ({ ...current, attempt: null }))
        void flush()
      }
    } })
  const continuationReady = action.result?.state === 'confirmation' || (showChallenge && !attempt?.reconcile
    && action.result?.state === 'approval_required' && attempt?.result?.state === 'confirmation')
  const frozen = persisting || action.pending || continuationReady
  useEffect(() => {
    const result = action.result
    if (result && result.state !== 'done' && readDraft().attempt?.result !== result) {
      setDraft((current) => current.attempt ? { ...current, attempt: { ...current.attempt,
        result: result.state === 'approval_required' && current.attempt.result?.state === 'confirmation'
          ? current.attempt.result : result, reconcile: false } } : current)
      setShowChallenge(true)
      void flush()
    }
  }, [action.result, readDraft, setDraft, flush])
  useEffect(() => {
    onPendingChange?.(frozen)
  }, [frozen, onPendingChange])
  const recovering = Boolean(attempt) && !frozen
  useEffect(() => { onRecoveryChange?.(recovering) }, [recovering, onRecoveryChange])
  const valueOf = (field: CrmField): unknown =>
    field.key === schema.nameField && affiliation ? nameValue : changed[field.key]
  const editable = (field: CrmField): boolean => !field.readOnly

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (preparing.current || frozen || Object.keys(changed).length === 0) return
    const savedAttempt = draft.readDraft().attempt
    if (savedAttempt) {
      await action.run({ method: 'post', path: '/records', body: savedAttempt.body })
      return
    }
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
    const body = {
      authorityVersion: schema.authorityVersion,
      schemaVersion: schema.schemaVersion,
      values: structuredClone(affiliation ? { ...changed, [schema.nameField]: nameValue } : changed),
      idempotencyKey: crypto.randomUUID(),
    }
    preparing.current = true
    setPersisting(true)
    draft.setDraft({ values: changed, attempt: { body, result: null, reconcile: true } })
    try {
      await draft.flush({ requireLocal: true })
      setStorageError(false)
    } catch {
      draft.setDraft({ values: changed, attempt: null })
      setStorageError(true)
      return
    } finally {
      preparing.current = false
      setPersisting(false)
    }
    await action.run({ method: 'post', path: '/records', body })
  }

  const feedback = { ...action,
    // The held-attempt notice supplies the action for an unclassified transport failure.
    error: attempt && !i18n.exists(`fields.errors.${action.error}`, { ns: 'commsCrm' }) ? '' : action.error,
    result: showChallenge && !attempt?.reconcile
    && action.result?.state === 'approval_required' && attempt?.result?.state === 'confirmation'
    ? attempt.result : action.result }
  const confirm = async () => {
    const result = feedback.result
    if (!result || !('continuation' in result) || preparing.current) return
    preparing.current = true
    setPersisting(true)
    setDraft((current) => current.attempt
      ? { ...current, attempt: { ...current.attempt, reconcile: true } } : current)
    try {
      await flush({ requireLocal: true })
      await action.run({ method: 'post', path: '/continue',
        body: { continuation: result.continuation, confirmed: true } })
    } catch {
      setStorageError(true)
    } finally {
      preparing.current = false
      setPersisting(false)
    }
  }

  const discardDraft = () => {
    if (frozen) return
    action.dismiss()
    setStorageError(false)
    setShowChallenge(true)
    setInvalidKeys([])
    draft.clear({ values: initialValues ?? {}, attempt: null })
  }

  return (
    <form className="grid gap-5" id={formId} noValidate onSubmit={submit}>
      <CrmMutationFeedback action={feedback} onConfirm={() => void confirm()} onDismiss={() => {
        action.dismiss()
        setShowChallenge(false)
      }} />
      {storageError ? <Notice role="alert" tone="danger">{t('create.keepOpen')}</Notice> : null}
      {attempt && !frozen ? (
        <Notice role="status" tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('create.recovery')}</span>
            {formId ? (
              <Button compact disabled={frozen} onClick={discardDraft}>{t('create.discardDraft')}</Button>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {invalidKeys.length > 0 ? (
        <Notice role="alert" tone="danger">{t('profiles.invalidValues')}</Notice>
      ) : null}
      <CrmRecordFields
        disabled={frozen || Boolean(attempt)}
        editable={editable}
        errorOf={(field) => invalidKeys.includes(field.key)
          ? t(fieldRequired(field) && valueOf(field) == null ? 'fields.requiredValue' : 'fields.invalidValue')
          : undefined}
        initialValues={initialValues}
        onChange={(field, value) => {
          setInvalidKeys((keys) => keys.filter((key) => key !== field.key))
          draft.setDraft((previous) => previous.attempt ? previous
            : { ...previous, values: { ...previous.values, [field.key]: value } })
        }}
        schema={schema}
        valueOf={valueOf}
      />
      {beforeActions}
      {formId ? null : <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? <Button disabled={action.pending} onClick={onCancel}>{t('create.cancel')}</Button> : null}
        {attempt && !frozen ? (
          <Button disabled={frozen} onClick={discardDraft}>{t('create.discardDraft')}</Button>
        ) : null}
        <Button disabled={frozen || Object.keys(changed).length === 0} type="submit" variant="primary">
          {attempt && !frozen ? common('retry') : !action.pending && submitLabel ? submitLabel : t(
            action.pending
              ? 'fields.saving'
              : schema.kind === 'contacts'
                ? 'create.submit'
                : schema.kind === 'businesses'
                  ? 'businesses.create'
                  : affiliation ? 'profiles.add.affiliation' : 'profiles.createRecord',
          )}
        </Button>
      </div>}
    </form>
  )
}
