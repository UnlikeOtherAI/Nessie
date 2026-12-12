import { useRef, useState } from 'react'
import type { OutreachBatch, OutreachBatchUpdate, OutreachPurpose } from '@nessie/schemas'

import { useUpdateOutreachBatch } from '../../../../facades/comms/outreach'
import { useAutosave } from '../../../../hooks/useAutosave'
import type { MessageValue } from './MessageFields'

type Patch = Omit<OutreachBatchUpdate, 'expectedRevision'>

/** The fields of a batch a person edits on its page, as the page holds them. */
export type BatchDraft = {
  fields: Record<string, string>
  listId: string | null
  message: MessageValue
  name: string
  purpose: OutreachPurpose
  scheduledFor: string | null
  sourceLanguage: string
  translate: boolean
}

export const draftOf = (batch: OutreachBatch): BatchDraft => ({
  fields: { ...batch.fields },
  listId: batch.audience.kind === 'list' ? batch.audience.listId : null,
  message: { body: batch.templateId ? '' : batch.body, subject: batch.subject ?? '', templateId: batch.templateId },
  name: batch.name,
  purpose: batch.purpose,
  scheduledFor: batch.scheduledFor,
  sourceLanguage: batch.sourceLanguage,
  translate: batch.translate,
})

const sameMessage = (left: MessageValue, right: MessageValue) => left.templateId === right.templateId
  && (left.templateId !== null || (left.body === right.body && left.subject.trim() === right.subject.trim()))

/** Whether what the page holds is what the server holds: Review waits until it is. */
export const draftMatches = (draft: BatchDraft, batch: OutreachBatch): boolean => {
  const stored = draftOf(batch)
  const fieldsMatch = Object.keys(draft.fields).length === Object.keys(stored.fields).length
    && Object.entries(draft.fields).every(([key, value]) => stored.fields[key] === value)
  return draft.name.trim() === stored.name && draft.purpose === stored.purpose && draft.listId === stored.listId
    && draft.translate === stored.translate && draft.sourceLanguage === stored.sourceLanguage
    && draft.scheduledFor === stored.scheduledFor && fieldsMatch && sameMessage(draft.message, stored.message)
}

/** The wording as a patch: a template, or the batch's own words (and a subject only for an email). */
export const messagePatch = (message: MessageValue, email: boolean): Patch => (message.templateId
  ? { templateId: message.templateId }
  : { body: message.body, subject: email && message.subject.trim() ? message.subject.trim() : null, templateId: null })

/**
 * A draft batch that saves by itself as it is edited (docs/standards/design-system.md
 * → "Settings save as they change"). One write is in flight at a time, each
 * at the revision the last answer gave, so two quick edits never refuse each
 * other; a refusal puts the page back to what the server holds.
 */
export const useBatchDraft = (batch: OutreachBatch) => {
  const update = useUpdateOutreachBatch()
  const [draft, setDraft] = useState(() => draftOf(batch))
  const revision = useRef(batch.revision)
  if (batch.revision > revision.current) revision.current = batch.revision
  const autosave = useAutosave<Patch>(async (patch) => {
    const saved = await update.mutateAsync({ id: batch.id, patch: { ...patch, expectedRevision: revision.current } })
    revision.current = saved.revision
  }, () => setDraft(draftOf(batch)))
  const change = (next: Partial<BatchDraft>, patch: Patch, rest = false) => {
    setDraft((previous) => ({ ...previous, ...next }))
    if (rest) autosave.saveAfterRest(patch)
    else autosave.save(patch)
  }
  return { autosave, change, draft, dirty: !draftMatches(draft, batch) }
}
