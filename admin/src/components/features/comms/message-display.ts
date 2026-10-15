import type { CommsMessage } from '@nessie/schemas'

/** Presentation only: a loaded canonical null fences older human labels in this collection. */
export const projectCommsHumanDisplay = <T extends CommsMessage>(messages: readonly T[]): T[] => {
  const unavailable = new Set(messages.filter((message) => message.authorKind === 'person'
    && message.authorUserId !== null && message.authorLabel === null).map((message) => message.authorUserId))
  return messages.map((message) => message.authorKind === 'person' && message.authorUserId !== null
    && unavailable.has(message.authorUserId) && message.authorLabel !== null
    ? { ...message, authorLabel: null } : message)
}
