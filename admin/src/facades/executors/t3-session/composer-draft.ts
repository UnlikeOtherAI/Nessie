import { detectSecrets, ExecutorSessionActionBodySchema, type ExecutorSessionActionBody } from '@nessie/schemas'

/** Existing native action identity. T3 commands use their original codecs and must never enter this DTO. */
export type NativeComposerAttempt = {
  body: ExecutorSessionActionBody
  received: boolean
}

export type SessionComposerDraft = { text: string; attempt?: NativeComposerAttempt }
export const emptySessionComposerDraft: SessionComposerDraft = { text: '' }

/** The index identity is computer-scoped; provider names and folder/title matches are not identities. */
export const sessionComposerIdentity = (executorId: string, sessionId: string): string =>
  JSON.stringify([executorId, sessionId])

export const sessionComposerDraftIsEmpty = (draft: SessionComposerDraft): boolean =>
  (!draft.text && !draft.attempt) || detectSecrets(draft.text).length > 0
  || Boolean(draft.attempt?.body.message && detectSecrets(draft.attempt.body.message).length)

/** No request answers, masked fields or secret references belong in composer storage. */
export const reviveSessionComposerDraft = (stored: unknown): SessionComposerDraft | null => {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const value = stored as Record<string, unknown>
  if (typeof value.text !== 'string' || value.text.length > 32_000) return null
  const result: SessionComposerDraft = { text: value.text }
  if (value.attempt !== undefined) {
    if (!value.attempt || typeof value.attempt !== 'object' || Array.isArray(value.attempt)) return null
    const attempt = value.attempt as Record<string, unknown>
    const parsed = ExecutorSessionActionBodySchema.safeParse(attempt.body)
    if (!parsed.success || parsed.data.kind === 'answer' || typeof attempt.received !== 'boolean') return null
    result.attempt = { body: parsed.data, received: attempt.received }
  }
  return sessionComposerDraftIsEmpty(result) ? null : result
}
