import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  CrmRecordDetailSchema,
  clientFieldValueEditable,
  clientFieldValueValid,
  type CrmField,
  type CrmObject,
  type CrmRecord,
} from '@nessie/schemas'
import { crmScopeBase, useCrmAction } from '../../../../facades/comms-crm/records'
import { useAutosave } from '../../../../hooks/useAutosave'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { SaveStatus } from '../../../shared/SaveStatus'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { CrmRecordFields } from './CrmRecordFields'
import { fieldRequired } from './record-form-layout'
import { keptOnRefusal, sameValue, savesWhenPicked, withoutKeys } from './record-autosave'

type Values = Record<string, unknown>
/** What the form takes the CRM to hold: the record's values and the versions a write is judged against. */
type Stored = { authorityVersion: string; schemaVersion: string; values: Values; version: string | null }
type Answer = 'confirm' | 'cancel'

/** Somebody else changed the record, its CRM or its fields after this form read them. */
const CHANGED_ELSEWHERE = new Set(['CRM_AUTHORITY_CHANGED', 'CRM_SCHEMA_CHANGED', 'CRM_RECORD_CHANGED'])

/** The person pressed Cancel on the CRM's confirmation: nothing is sent and the field goes back. */
class Declined extends Error {}

const storedOf = (versions: Pick<CrmObject, 'authorityVersion' | 'schemaVersion'>, record: CrmRecord): Stored => ({
  authorityVersion: versions.authorityVersion,
  schemaVersion: versions.schemaVersion,
  values: record.values,
  version: record.version,
})

/**
 * An existing record, saved as it changes (docs/standards/design-system.md →
 * "Settings save as they change"). A pick saves when it is made; a typed or
 * multi-part field once the person rests, leaves it or presses Enter. Each
 * write sends only what changed with the record, authority and schema
 * versions last read, and the versions are read again after the form's own
 * write moves them on. A value that breaks its field's rule is held with the
 * rule shown under it. The CRM's confirmation, an approval it needs or a
 * half-done replacement shows above the fields; a write refused because
 * somebody else changed the record shows the live values and says so on the
 * one status line, keeping a long text's typed words for Retry. Fields the
 * person is not editing follow the live record.
 */
export const CrmRecordForm = ({ schema, record }: { schema: CrmObject; record: CrmRecord }) => {
  const { t } = useTranslation('commsCrm')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  // The revision is left out: this form's own writes move it on, and a write
  // that lands after the next revision was read still belongs to this form.
  const scope = { authorityId: schema.authorityId, kind: schema.kind, objectId: schema.objectId,
    provider: schema.provider, teamId: schema.teamId }
  const action = useCrmAction(scope, () => undefined)
  const actionRef = useRef(action)
  actionRef.current = action
  const latest = useRef({ record, schema })
  latest.current = { record, schema }

  const [stored, setStoredState] = useState<Stored>(() => storedOf(schema, record))
  const storedRef = useRef(stored)
  const setStored = useCallback((next: Stored) => {
    storedRef.current = next
    setStoredState(next)
  }, [])
  // What the person changed and the CRM does not hold yet.
  const [edits, setEditsState] = useState<Values>({})
  const editsRef = useRef(edits)
  const setEdits = (next: Values) => {
    editsRef.current = next
    setEditsState(next)
  }
  // Fields whose rule has been shown: a held value says why until it holds.
  const [held, setHeld] = useState<string[]>([])
  const [refusal, setRefusal] = useState<{ declined: boolean; kept: string[] } | null>(null)
  // After this form's own write the versions have moved on to ones it has not read.
  const unread = useRef(false)
  // Record versions this form wrote over: a read that still carries one is older than what it knows.
  const superseded = useRef(new Set<string>())
  const answer = useRef<((answer: Answer) => void) | null>(null)

  useEffect(() => {
    if (record.version !== null && superseded.current.has(record.version)) return
    setStored(storedOf({ authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion }, record))
    unread.current = false
  }, [record, schema.authorityVersion, schema.schemaVersion, setStored])
  useEffect(() => () => answer.current?.('cancel'), [])

  const fieldOf = (key: string) => latest.current.schema.fields.find((field) => field.key === key)
  const valid = (field: CrmField, value: unknown) =>
    clientFieldValueValid({ ...field, required: fieldRequired(field) }, value)
  const readLive = async () => {
    const live = CrmRecordDetailSchema.parse(await api.get(
      `${crmScopeBase(scope)}/records/${encodeURIComponent(latest.current.record.id)}`))
    setStored(storedOf(live.schema, live.record))
    unread.current = false
  }

  /** Writes the changed fields named in the patch, as the person has them now; `false` when none is ready. */
  const send = async (patch: Values): Promise<boolean> => {
    const ready: Values = {}
    const waiting: string[] = []
    const unchanged: string[] = []
    for (const key of Object.keys(patch)) {
      const field = fieldOf(key)
      if (!field || !Object.hasOwn(editsRef.current, key)) continue
      const value = editsRef.current[key]
      if (!valid(field, value)) waiting.push(key)
      else if (sameValue(value, storedRef.current.values[key])) unchanged.push(key)
      else ready[key] = value
    }
    if (unchanged.length) setEdits(withoutKeys(editsRef.current, unchanged))
    if (waiting.length) setHeld((keys) => [...keys.filter((key) => !waiting.includes(key)), ...waiting])
    if (Object.keys(ready).length === 0) return false
    if (unread.current) await readLive()
    const from = storedRef.current
    let outcome = await action.run({
      method: 'patch',
      path: `/records/${encodeURIComponent(latest.current.record.id)}`,
      body: { authorityVersion: from.authorityVersion, schemaVersion: from.schemaVersion, values: ready,
        version: from.version },
    })
    while (outcome?.state === 'confirmation' || outcome?.state === 'partial') {
      const decision = await new Promise<Answer>((resolve) => { answer.current = resolve })
      answer.current = null
      if (decision === 'cancel') {
        actionRef.current.dismiss()
        throw new Declined()
      }
      outcome = (await actionRef.current.confirm()) ?? null
    }
    // Read the versions again before the next write: a landed write moved them
    // on, and a refused one was judged against versions somebody else moved.
    unread.current = true
    if (outcome?.state !== 'done') throw new Error(outcome?.state ?? 'refused')
    if (from.version !== null) superseded.current.add(from.version)
    setStored({ ...storedRef.current, values: { ...storedRef.current.values, ...ready } })
    const settled = Object.keys(ready).filter((key) => sameValue(editsRef.current[key], ready[key]))
    setEdits(withoutKeys(editsRef.current, settled))
    setHeld((keys) => keys.filter((key) => !settled.includes(key)))
    return true
  }
  const autosave = useAutosave<Values>(send, (patch, error) => {
    const declined = error instanceof Declined
    const keys = Object.keys(patch)
    const kept = declined ? [] : keys.filter((key) => {
      const field = fieldOf(key)
      return Boolean(field && keptOnRefusal(field) && Object.hasOwn(editsRef.current, key))
    })
    setEdits(withoutKeys(editsRef.current, keys.filter((key) => !kept.includes(key))))
    setHeld((current) => current.filter((key) => !keys.includes(key) || kept.includes(key)))
    setRefusal({ declined, kept })
  })

  const change = (field: CrmField, value: unknown) => {
    setEdits({ ...editsRef.current, [field.key]: value })
    setRefusal(null)
    if (savesWhenPicked(field)) autosave.save({ [field.key]: value })
    else autosave.saveAfterRest({ [field.key]: value })
  }
  const valueOf = (field: CrmField): unknown =>
    Object.hasOwn(edits, field.key) ? edits[field.key] : stored.values[field.key]
  const editable = (field: CrmField): boolean =>
    !field.readOnly && !field.immutableOnUpdate && !record.redactedKeys.includes(field.key)
    && clientFieldValueEditable(field, stored.values[field.key])
  const errorOf = (field: CrmField): string | undefined =>
    held.includes(field.key) && Object.hasOwn(edits, field.key) && !valid(field, edits[field.key])
      ? t(fieldRequired(field) && edits[field.key] == null ? 'fields.requiredValue' : 'fields.invalidValue')
      : undefined

  const answering = action.result?.state === 'confirmation' || action.result?.state === 'partial'
  const notice = action.result && action.result.state !== 'done' ? action.result.state : null
  const noticeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [notice])
  const failure = CHANGED_ELSEWHERE.has(action.error) ? common('autosave.conflict')
    : action.error ? t(`fields.errors.${action.error}`, { defaultValue: t('fields.failed') }) : null
  const kept = refusal?.kept.filter((key) => Object.hasOwn(edits, key)) ?? []
  // A field holding a value back says so itself; "Saved" beside it would read as if that value went too.
  const holding = schema.fields.some((field) => errorOf(field))
  const state = notice || refusal?.declined || (holding && autosave.state === 'saved') ? 'idle' : autosave.state

  return (
    <div className="grid gap-5">
      {notice ? (
        <div className="grid gap-3" ref={noticeRef}>
          <CrmMutationFeedback action={action} onConfirm={() => answer.current?.('confirm')}
            onDismiss={() => answer.current?.('cancel')} showSaved={false} />
        </div>
      ) : null}
      <CrmRecordFields
        disabled={answering}
        editable={editable}
        errorOf={errorOf}
        onChange={change}
        onEnter={autosave.flush}
        onLeave={autosave.flush}
        placedBy={record}
        redactedKeys={record.redactedKeys}
        schema={schema}
        valueOf={valueOf}
      />
      <div className="flex flex-wrap items-baseline gap-x-2">
        <SaveStatus error={failure} onRetry={kept.length ? () => autosave.save(
          Object.fromEntries(kept.map((key) => [key, editsRef.current[key]]))) : undefined} state={state} />
        {state === 'failed' && action.error === 'CRM_UNAUTHORIZED' ? (
          <Link className="text-xs text-[color:var(--lnk)] underline" to="/admin/apps/deep-crm">{t('fields.reconnect')}</Link>
        ) : null}
      </div>
    </div>
  )
}
