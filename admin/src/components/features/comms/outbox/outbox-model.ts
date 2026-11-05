/**
 * The Outbox's shapes and its few pure decisions
 * (docs/plans/2026-11-05-clients-outbox.md). An Outbox item is one message an
 * agent prepared for one person and did not send, because nobody told it to
 * send on its own. It waits until a person sends it, sends it back to the
 * agent with a note, or skips it.
 *
 * These are the screen's shapes, not a wire contract: the API session that
 * stores and sends items maps its records onto them.
 */

export type OutboxChannel = 'email' | 'sms' | 'whatsapp'

/**
 * Where an item is in its life. `to_review` waits for a person; `with_agent`
 * was sent back with a note and is being rewritten; `sent` left through the
 * team's channel; `skipped` was never sent and will not be.
 */
export const OUTBOX_VIEWS = ['to_review', 'with_agent', 'sent', 'skipped'] as const
export type OutboxView = (typeof OUTBOX_VIEWS)[number]

/**
 * What a piece of evidence is. Each lives elsewhere in Nessie or on the web;
 * the Outbox holds a reference and opens it where it lives.
 */
export type OutboxEvidenceKind = 'conversation' | 'dashboard' | 'document' | 'file' | 'link' | 'record' | 'research'

export type OutboxEvidence = {
  id: string
  kind: OutboxEvidenceKind
  title: string
  /** Where it lives or what it shows, in a few words: "Docs › Rush sales › Pubs". */
  detail?: string
  href: string
  /** Opens outside Nessie, in a new tab. */
  external?: boolean
  available?: boolean
  resourceId?: string
}

/** One fact the agent relied on, with the evidence it came from when it has one. */
export type OutboxFinding = { evidenceId?: string; text: string }

export type OutboxMessage = { body: string; subject?: string }
export type OutboxJustSent = { name: string; conversationHref?: string }

export type OutboxItem = {
  revision?: number
  requestWaiting?: number
  permissions?: { canReview: boolean; canSend: boolean }
  delivery?: { state: 'sending' | 'delivery_unknown' | 'failed'; code: string | null; conversationHref?: string }
  rewriteFailed?: boolean
  id: string
  /** The request this item was prepared for. */
  requestId: string
  channel: OutboxChannel
  status: OutboxView
  recipient: {
    /** The email address or phone number the message goes to. */
    address: string
    /** The place they are reached at, when the message is to a business. */
    business?: string
    name: string
    /** Their role at the business: "Landlord". */
    role?: string
    /** Keeps one person's generated face the same everywhere. */
    seed: string
  }
  agent: { id: string; name: string }
  /** The team's account it leaves from: an address, or a number and its name. */
  from: string
  preparedAt: string
  /** The agent's own words on why this person, and why now. */
  reason: string
  findings: OutboxFinding[]
  evidence: OutboxEvidence[]
  /** The message as it will be sent, including a person's edits. */
  message: OutboxMessage
  /** The agent's own version, kept while a person has changed it. */
  agentMessage: OutboxMessage
  /** The last note it was sent back with; present on a rewritten item too. */
  sentBack?: { at: string; by: string; note: string }
  sent?: { at: string; by: string; conversationHref?: string }
  skipped?: { at: string; by: string }
}

/** What a person asked an agent for: "Introduce Rush to pubs within ten miles". */
export type OutboxRequest = { agentName: string; id: string; title: string }

/** The Outbox's narrowing, all of it in the address. */
export type OutboxCriteria = { request?: string; view: OutboxView }

export const OUTBOX_PATH = '/comms/outbox'

const isView = (value: string | null): value is OutboxView =>
  OUTBOX_VIEWS.some((view) => view === value)

export const outboxCriteria = (search: string): OutboxCriteria => {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  const request = params.get('request')
  return { view: isView(view) ? view : 'to_review', ...(request ? { request } : {}) }
}

const criteriaQuery = (criteria: OutboxCriteria): string => {
  const params = new URLSearchParams()
  if (criteria.view !== 'to_review') params.set('view', criteria.view)
  if (criteria.request) params.set('request', criteria.request)
  return params.size > 0 ? `?${params.toString()}` : ''
}

export const outboxPath = (criteria: OutboxCriteria): string => `${OUTBOX_PATH}${criteriaQuery(criteria)}`

export const outboxItemPath = (id: string, criteria: OutboxCriteria): string =>
  `${OUTBOX_PATH}/${encodeURIComponent(id)}${criteriaQuery(criteria)}`

export const outboxItemsIn = (items: readonly OutboxItem[], criteria: OutboxCriteria): OutboxItem[] =>
  items.filter((item) => item.status === criteria.view && (!criteria.request || item.requestId === criteria.request))

export const outboxCount = (items: readonly OutboxItem[], criteria: OutboxCriteria): number =>
  outboxItemsIn(items, criteria).length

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
  item.message.body !== item.agentMessage.body || (item.message.subject ?? '') !== (item.agentMessage.subject ?? '')
