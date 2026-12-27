import {
  OUTBOX_LIMITS,
  OUTBOX_PATH,
  OUTBOX_UNSENT_VIEWS,
  OUTBOX_VIEWS,
  OutboxDeliveryFilterSchema, type OutboxDeliveryFilter,
  outboxViewOfStatus,
  parseOutboxEmailAddresses,
  type CommsEndpoint,
  type OutboxItem,
  type OutboxSendAllInput,
  type OutboxView,
  type OutboxViewCounts,
} from '@nessie/schemas'

/**
 * The Outbox screen's few pure decisions (docs/standards/clients-outbox.md).
 * An Outbox item is one message an agent prepared for one person and did
 * not send, because it was asked to prepare rather than send. It waits until
 * a person sends it — now or at a time they choose — sends it back to the
 * agent with a note, or skips it. The shapes are the API's
 * (`@nessie/schemas` `OutboxItem`).
 */

export {
  OUTBOX_PATH, OUTBOX_VIEWS,
  type OutboxChannel, type OutboxEvidence, type OutboxEvidenceKind, type OutboxFinding, type OutboxItem,
  type OutboxMessage, type OutboxView,
} from '@nessie/schemas'

/** What a person asked an agent for, as the list's request chip and row pill name it. */
export type OutboxRequest = { agentName: string; id: string; title: string; waiting?: number }
export type OutboxEmailSender = Pick<CommsEndpoint, 'id' | 'address'>
  & { signatureAccountId?: string; privateMailbox?: boolean }

export const outboxSelectedSender = (item: OutboxItem, senders?: readonly OutboxEmailSender[]) =>
  senders?.find(({ id }) => id === (item.message.senderEndpointId ?? item.endpointId))

export const outboxAddressFields = (item: OutboxItem) => {
  const to = item.message.to ?? item.recipient.address
  const cc = item.message.cc ?? ''
  return {
    to, cc,
    invalidTo: !parseOutboxEmailAddresses(to, 'to').success,
    invalidCc: !parseOutboxEmailAddresses(cc, 'cc').success,
  }
}

const comparableName = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

/**
 * The person an item is addressed to, or null when the name only repeats the
 * business: an agent with no contact saves the business, sometimes with its
 * town, as the name too.
 */
export const outboxRecipientPerson = ({ business, name }: OutboxItem['recipient']): string | null =>
  business && comparableName(name).includes(comparableName(business)) ? null : name

export const outboxDeliveryName = (item: OutboxItem): string =>
  (item.channel === 'email' && item.message.to && item.message.to !== item.recipient.address ? item.message.to : null)
    ?? item.recipient.business ?? item.recipient.name

/** The Outbox's narrowing, all of it in the address. */
export type OutboxCriteria = {
  delivery?: OutboxDeliveryFilter | undefined
  mine?: boolean
  request?: string
  lifecycle?: string
  unsent?: boolean
  allStatuses?: boolean
  view: OutboxView
}

const isView = (value: string | null): value is OutboxView =>
  OUTBOX_VIEWS.some((view) => view === value)

export const outboxCriteria = (search: string): OutboxCriteria => {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  const request = params.get('request')
  const unsent = params.get('unsent') === 'true'
  const lifecycle = unsent ? null : params.get('lifecycle')
  const validView = isView(view) && !(lifecycle && view === 'skipped') && (!unsent || isOutboxUnsent(view))
  const delivery = OutboxDeliveryFilterSchema.safeParse(params.get('delivery'))
  return { view: validView ? view : 'to_review', ...(request ? { request } : {}),
    ...(validView && view === 'sent' && delivery.success ? { delivery: delivery.data } : {}),
    ...(params.get('mine') === 'true' ? { mine: true } : {}),
    ...(unsent ? { unsent: true, allStatuses: !validView } : {}),
    ...(lifecycle ? { lifecycle, allStatuses: !validView } : {}) }
}

const criteriaQuery = (criteria: OutboxCriteria): string => {
  const params = new URLSearchParams()
  if (!criteria.allStatuses && (criteria.lifecycle || criteria.unsent || criteria.view !== 'to_review')) params.set('view', criteria.view)
  if (!criteria.unsent && criteria.view === 'sent' && criteria.delivery) params.set('delivery', criteria.delivery)
  if (criteria.lifecycle) params.set('lifecycle', criteria.lifecycle)
  if (criteria.unsent) params.set('unsent', 'true')
  if (criteria.mine) params.set('mine', 'true')
  if (criteria.request) params.set('request', criteria.request)
  return params.size > 0 ? `?${params.toString()}` : ''
}

export const outboxPath = (criteria: OutboxCriteria): string => `${OUTBOX_PATH}${criteriaQuery(criteria)}`

export const outboxItemPath = (id: string, criteria: OutboxCriteria): string =>
  `${OUTBOX_PATH}/${encodeURIComponent(id)}${criteriaQuery(criteria)}`

/** The list an item is shown in: one being sent sits with the sent ones. */
export const outboxViewOf = (item: Pick<OutboxItem, 'status'>): OutboxView => outboxViewOfStatus(item.status)

const isOutboxUnsent = (status: OutboxItem['status']): boolean => OUTBOX_UNSENT_VIEWS.some(view => view === status)

export const outboxUnsentCount = (counts: OutboxViewCounts): number =>
  OUTBOX_UNSENT_VIEWS.reduce((total, view) => total + counts[view], 0)

export const outboxItemsIn = (items: readonly OutboxItem[], criteria: OutboxCriteria): OutboxItem[] =>
  items.filter((item) => (criteria.allStatuses || outboxViewOf(item) === criteria.view)
    && (!criteria.unsent || isOutboxUnsent(item.status))
    && (!criteria.lifecycle || item.lifecycle === criteria.lifecycle && item.status !== 'skipped')
    && (!criteria.request || item.requestId === criteria.request))

export const outboxCount = (items: readonly OutboxItem[], criteria: OutboxCriteria): number =>
  outboxItemsIn(items, criteria).length

/**
 * How many other messages from the same request still wait in To review,
 * combining the loaded list with the server summary so multi-page or filtered
 * views never undercount the batch.
 */
export const outboxOthersWaiting = (
  selected: Pick<OutboxItem, 'id' | 'requestId' | 'status'> | undefined,
  items: readonly OutboxItem[],
  requests: readonly OutboxRequest[] = [],
): number => {
  if (!selected?.requestId) return 0
  const listedOthers = outboxItemsIn(items, { view: 'to_review', request: selected.requestId })
    .filter((item) => item.id !== selected.id).length
  const summaryWaiting = requests.find((request) => request.id === selected.requestId)?.waiting
  const summaryOthers = summaryWaiting === undefined
    ? 0
    : Math.max(0, summaryWaiting - (selected.status === 'to_review' ? 1 : 0))
  return Math.max(listedOthers, summaryOthers)
}

/**
 * After a person answers one item, the next one to read: the one below it in
 * the same list, else the one above, else nothing.
 */
export const nextOutboxItem = (
  items: readonly OutboxItem[], criteria: OutboxCriteria, answeredId: string,
): OutboxItem | null => {
  const list = outboxItemsIn(items, criteria)
  const index = list.findIndex((item) => item.id === answeredId)
  if (index < 0) return list[0] ?? null
  return list[index + 1] ?? list[index - 1] ?? null
}

export const messageEdited = (item: Pick<OutboxItem, 'agentMessage' | 'message'>): boolean =>
  item.agentMessage != null && (item.message.body !== item.agentMessage.body
    || (item.message.subject ?? '') !== (item.agentMessage.subject ?? ''))

/** The conversation a sent item opened, where the reply will come. */
export const outboxConversationPath = (conversationId: string): string =>
  `/comms/conversations/${encodeURIComponent(conversationId)}`

/** A suggested time is only worth offering while it is still ahead. */
export const outboxSuggestedTime = (item: Pick<OutboxItem, 'suggestedSendAt'>, now: number): string | null =>
  item.suggestedSendAt && Date.parse(item.suggestedSendAt) > now ? item.suggestedSendAt : null

/** A text message is counted in characters, so a person sees when it splits into parts. */
export const SMS_SEGMENT = 160

/** Whether open tracking is enabled (for unsent drafts) or was issued (for sent emails). */
export const outboxItemHasTracking = (item: Pick<OutboxItem, 'channel' | 'status' | 'trackingAllowed' | 'pixelIssued' | 'message'>): boolean => {
  if (item.channel !== 'email') return false
  if (item.status === 'sent' || item.status === 'sending') return item.pixelIssued === true
  return item.trackingAllowed !== false && item.message.trackOpens !== false
}

/** Whether an agent is currently tasked with rewriting this item. */
export const outboxItemIsRewriting = (item: Pick<OutboxItem, 'status'>): boolean =>
  item.status === 'with_agent'

/** Whether a row can be quick-sent via swipe or Send All (never while with an agent). */
export const outboxItemCanQuickSend = (item: Pick<OutboxItem, 'status' | 'canChange' | 'canSend' | 'staleFollowupConversationId' | 'channel' | 'message'>): boolean => {
  if (item.status !== 'to_review' && item.status !== 'scheduled') return false
  if (!item.canChange || !item.canSend || item.staleFollowupConversationId) return false
  if (!item.message.body.trim()) return false
  if (item.channel === 'email' && !item.message.subject?.trim()) return false
  return true
}

/** Capture the same loaded, sendable drafts that the dialog counts, even if the queue refreshes while it is open. */
export const outboxSendAllInput = (
  items: readonly OutboxItem[],
  criteria: OutboxCriteria,
): OutboxSendAllInput | null => {
  const { view, mine, request, lifecycle, unsent } = criteria
  if (criteria.allStatuses || (view !== 'to_review' && view !== 'scheduled')) return null
  const confirmed = outboxItemsIn(items, criteria).filter(outboxItemCanQuickSend).slice(0, OUTBOX_LIMITS.listItems)
    .map(({ id, revision }) => ({ id, expectedRevision: revision }))
  if (!confirmed.length) return null
  return { view, confirmed, ...(mine ? { mine } : {}), ...(request ? { request } : {}),
    ...(lifecycle ? { lifecycle } : {}), ...(unsent ? { unsent } : {}) }
}

/** Whether a row can be skipped via swipe (don't send and don't re-contact in first-contact batches). */
export const outboxItemCanQuickSkip = (item: Pick<OutboxItem, 'status' | 'canChange'>): boolean =>
  item.status === 'to_review' && item.canChange

/** Count of non-default secondary filters shown inside the Outbox filters sheet. */
export const outboxActiveFilterCount = (criteria: OutboxCriteria): number =>
  Number(Boolean(criteria.mine))
  + Number(Boolean(criteria.request))
  + Number(Boolean(criteria.delivery))
  + Number(Boolean(criteria.lifecycle))
