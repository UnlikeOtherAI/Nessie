import { useEffect, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsKeys } from '../../../facades/sms/keys'
import { DirectorySchema, type SmsApplication } from '../../../facades/sms/contracts'

const Edits = z.object({ fields: z.record(z.string().max(2000)), documentIds: z.array(z.string().uuid()).nullable(),
  contactEmail: z.string().max(320).nullable(),
  registeredCountry: z.string().regex(/^[A-Z]{2}$/).nullable().default(null) })
type Edits = z.infer<typeof Edits>
const empty: Edits = { fields: {}, documentIds: null, contactEmail: null, registeredCountry: null }
const signature = (edits: Edits) => JSON.stringify(edits)
// A reopened form must wait for the previous mount's accepted revision too.
// Query-client and scoped draft keys keep accounts/teams out of each other's lanes.
const lanes = new WeakMap<QueryClient, Map<string | null, Promise<unknown>>>()

/** One local recovery buffer and serial server-save lane for an application. */
export const useSmsApplicationDraft = (application: SmsApplication) => {
  const cache = useQueryClient()
  const action = useSmsAction()
  const key = draftKey('sms-application', application.id)
  const mounted = useRef(true)
  const currentKey = useRef(key)
  currentKey.current = key
  const isCurrent = () => mounted.current && currentKey.current === key
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const buffer = useDraft(key, {
    initial: empty, revive: (value) => {
      const parsed = Edits.safeParse(value); return parsed.success ? parsed.data : null
    },
  })
  const current = useRef(application)
  current.current = application
  const edits = useRef(buffer.draft)
  edits.current = buffer.draft
  const lane = lanes.get(cache) ?? new Map<string | null, Promise<unknown>>()
  lanes.set(cache, lane)
  const latestTask = useRef<Promise<unknown> | null>(null)
  const rejected = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const read = () => cache.getQueryData<z.infer<typeof DirectorySchema>>(smsKeys.directory())
    ?.applications.find((row) => row.id === application.id) ?? current.current
  const update = (change: (value: Edits) => Edits) => {
    if (!isCurrent()) return
    buffer.setDraft((value) => { const next = change(value); edits.current = next; return next })
    // Persist before a reload/close can interrupt the debounce. This never
    // claims that a server accepted the edits while the connection is down.
    void buffer.flush()
  }
  const save = async () => {
    const sent = edits.current
    const row = read()
    if (!['draft', 'rejected'].includes(row.status)
      || ['pending', 'dispatching', 'uncertain'].includes(row.operation?.state ?? '')) return row
    if (signature(sent) === signature(empty)) return row
    const email = sent.contactEmail === null ? undefined : z.string().email().safeParse(sent.contactEmail.trim())
    if (!Object.keys(sent.fields).length && sent.documentIds === null && !email?.success
      && sent.registeredCountry === null) {
      rejected.current = signature(sent)
      return row
    }
    await action.mutateAsync({ path: 'applications/' + row.id + '/draft', body: {
      fields: { ...row.fields, ...sent.fields }, documentIds: sent.documentIds ?? row.documentIds,
      revision: row.revision, ...(email?.success ? { contactEmail: email.data } : {}),
      ...(sent.registeredCountry ? { registeredCountry: sent.registeredCountry } : {}),
    } })
    update((pending) => ({
      fields: Object.fromEntries(Object.entries(pending.fields).filter(([key, value]) => sent.fields[key] !== value)),
      documentIds: JSON.stringify(pending.documentIds) === JSON.stringify(sent.documentIds)
        ? null : pending.documentIds,
      contactEmail: email?.success && pending.contactEmail === sent.contactEmail ? null : pending.contactEmail,
      registeredCountry: pending.registeredCountry === sent.registeredCountry ? null : pending.registeredCountry,
    }))
    rejected.current = null
    setError(undefined)
    return read()
  }
  const run = <T,>(operation: (row: SmsApplication) => Promise<T>): Promise<T> => {
    setSaving(true)
    const requireOpen = () => {
      if (!isCurrent()) throw new DOMException('Application form closed', 'AbortError')
    }
    const next = (lane.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      requireOpen()
      try {
        const row = await save()
        requireOpen()
        const result = await operation(row)
        setError(undefined)
        return result
      } catch (cause) {
        if (!isCurrent()) throw cause
        rejected.current = signature(edits.current)
        setError(formErrorMessage(cause, cause instanceof Error ? cause.message : ''))
        throw cause
      }
    })
    lane.set(key, next)
    latestTask.current = next
    void next.finally(() => {
      if (lane.get(key) === next) lane.delete(key)
      if (isCurrent() && latestTask.current === next) setSaving(false)
    }).catch(() => undefined)
    return next
  }
  const editable = ['draft', 'rejected'].includes(application.status)
    && !['pending', 'dispatching', 'uncertain'].includes(application.operation?.state ?? '')
  const dirty = signature(buffer.draft) !== signature(empty)
  useEffect(() => {
    if (!editable || !dirty || saving || signature(buffer.draft) === rejected.current) return
    const timer = window.setTimeout(() => { void run(async (row) => row).catch(() => undefined) }, 800)
    return () => window.clearTimeout(timer)
    // The lane reads current edits and the latest authoritative revision at
    // dispatch, including revisions advanced by a document upload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer.draft, dirty, editable, saving])
  return {
    fields: { ...application.fields, ...buffer.draft.fields },
    documentIds: buffer.draft.documentIds ?? application.documentIds,
    contactEmail: buffer.draft.contactEmail ?? application.contactEmail,
    /** Only an unsaved change; the saved value is the business's own country. */
    registeredCountry: buffer.draft.registeredCountry,
    setField: (key: string, value: string) => update((pending) => ({
      ...pending, fields: { ...pending.fields, [key]: value },
    })),
    setDocumentIds: (change: (ids: string[]) => string[]) => update((pending) => ({
      ...pending, documentIds: change(pending.documentIds ?? read().documentIds),
    })),
    setContactEmail: (contactEmail: string) => update((pending) => ({ ...pending, contactEmail })),
    setRegisteredCountry: (registeredCountry: string) => update((pending) => ({ ...pending, registeredCountry })),
    run, saving, dirty, error,
  }
}
export type SmsApplicationDraft = ReturnType<typeof useSmsApplicationDraft>
