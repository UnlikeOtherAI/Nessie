import { CommsConversationSortSchema, type CommsConversationSort } from '@nessie/schemas'

import { getStoredJson, setStoredJson } from '../../../lib/storage'

/**
 * The Inbox order is a per-browser preference, not URL state
 * (docs/plans/2026-09-28-comms/inbox.md §1): the last choice becomes this
 * person's default here, and a first visit starts on Waiting longest.
 */
export const COMMS_INBOX_SORT_KEY = 'nessie.admin.comms.inbox-sort'
export const COMMS_INBOX_SORTS = CommsConversationSortSchema.options

/** A missing, unreadable or unknown stored value is the default, `waiting`. */
export const readInboxSort = (stored: unknown): CommsConversationSort => {
  const parsed = CommsConversationSortSchema.safeParse(stored)
  return parsed.success ? parsed.data : 'waiting'
}

export const loadInboxSort = (): CommsConversationSort => readInboxSort(getStoredJson(COMMS_INBOX_SORT_KEY))

export const storeInboxSort = (sort: CommsConversationSort): void => setStoredJson(COMMS_INBOX_SORT_KEY, sort)
