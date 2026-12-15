import { OUTBOX_LIMITS, outboxBodyLimit, type OutboxChannel } from '@nessie/schemas'

import { OutboxError } from './errors.js'

/**
 * The words as they will leave, checked the way the channel's own sender
 * checks them: an email needs a subject, a text has no subject and at most
 * 1,600 characters. One rule for the agent's version and a person's edit.
 */
export const outboxMessageFor = (
  channel: OutboxChannel, message: { body: string; subject?: string | null },
): { body: string; subject: string | null } => {
  const body = message.body.replace(/\r\n/gu, '\n')
  if (body.trim() === '') throw new OutboxError('OUTBOX_BODY_REQUIRED', 'The message has no text')
  const max = outboxBodyLimit(channel)
  if (body.length > max) {
    throw new OutboxError('OUTBOX_BODY_TOO_LONG', `The message is longer than ${max} characters`, { max })
  }
  if (channel !== 'email') return { body, subject: null }
  const subject = (message.subject ?? '').replace(/[\r\n]+/gu, ' ').trim()
  if (subject === '') throw new OutboxError('OUTBOX_SUBJECT_REQUIRED', 'An email needs a subject')
  if (subject.length > OUTBOX_LIMITS.subjectCharacters) {
    throw new OutboxError('OUTBOX_BODY_TOO_LONG', `The subject is longer than ${OUTBOX_LIMITS.subjectCharacters} characters`,
      { max: OUTBOX_LIMITS.subjectCharacters })
  }
  return { body, subject }
}
