import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsKeys } from '../../../facades/sms/keys'
import { DirectorySchema, type SmsApplication } from '../../../facades/sms/contracts'

const Edits = z.object({ fields: z.record(z.string().max(2000)), documentIds: z.array(z.string().uuid()).nullable(),
  contactEmail: z.string().max(320).nullable() })
type Edits = z.infer<typeof Edits>
const empty: Edits = { fields: {}, documentIds: null, contactEmail: null }
const signature = (edits: Edits) => JSON.stringify(edits)

/** One local recovery buffer and serial server-save lane for an application. */
export const useSmsApplicationDraft = (application: SmsApplication) => {
  const cache = useQueryClient()
  const action = useSmsAction()
  const buffer = useDraft(draftKey('sms-application', application.id), {
    initial: empty, revive: (value) => {
      const parsed = Edits.safeParse(value); return parsed.success ? parsed.data : null
    },
  })
  const current = useRef(application)
  current.current = application
  const edits = useRef(buffer.draft)
  edits.current = buffer.draft
  const queue = useRef<Promise<unknown> | null>(null)
  const rejected = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const read = () => cache.getQueryData<z.infer<typeof DirectorySchema>>(smsKeys.directory())
    ?.applications.find((row) => row.id === application.id) ?? current.current
  const update = (change: (value: Edits) => Edits) => {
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
    if (!Object.keys(sent.fields).length && sent.documentIds === null && !email?.success) {
      rejected.current = signature(sent)
      return row
    }
    await action.mutateAsync({ path: 'applications/' + row.id + '/draft', body: {
      fields: { ...row.fields, ...sent.fields }, documentIds: sent.documentIds ?? row.documentIds,
      revision: row.revision, ...(email?.success ? { contactEmail: email.data } : {}),
    } })
    update((pending) => ({
      fields: Object.fromEntries(Object.entries(pending.fields).filter(([key, value]) => sent.fields[key] !== value)),
      documentIds: JSON.stringify(pending.documentIds) === JSON.stringify(sent.documentIds)
        ? null : pending.documentIds,
      contactEmail: email?.success && pending.contactEmail === sent.contactEmail ? null : pending.contactEmail,
    }))
    rejected.current = null
    setError(undefined)
    return read()
  }
  const run = <T,>(operation: (row: SmsApplication) => Promise<T>): Promise<T> => {
    const next = (queue.current ?? Promise.resolve()).catch(() => undefined).then(async () => {
      setSaving(true)
      try {
        const result = await operation(await save())
        setError(undefined)
        return result
      } catch (cause) {
        rejected.current = signature(edits.current)
        setError(formErrorMessage(cause, cause instanceof Error ? cause.message : ''))
        throw cause
      }
    })
    queue.current = next
    void next.finally(() => {
      if (queue.current === next) { queue.current = null; setSaving(false) }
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
    setField: (key: string, value: string) => update((pending) => ({
      ...pending, fields: { ...pending.fields, [key]: value },
    })),
    setDocumentIds: (documentIds: string[]) => update((pending) => ({ ...pending, documentIds })),
    setContactEmail: (contactEmail: string) => update((pending) => ({ ...pending, contactEmail })),
    run, saving, dirty, error,
  }
}
export type SmsApplicationDraft = ReturnType<typeof useSmsApplicationDraft>
