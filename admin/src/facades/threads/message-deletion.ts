import { threadKeys } from './keys'

/**
 * What a message's deletion changes, whoever deleted it and wherever they did:
 * the thread's list and the message's own detail, which an open reply panel
 * reads its root from (`useThreadMessage`), so the panel shows the tombstone
 * and offers no reply. Read by the delete mutation and by `message.deleted`.
 */
export const deletedMessageKeys = (threadId: string | undefined, messageId: string) =>
  [threadKeys.messages(threadId), threadKeys.message(threadId, messageId)] as const
