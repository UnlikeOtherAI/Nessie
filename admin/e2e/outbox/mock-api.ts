import {
  DEFAULT_SALES_STAGES,
  OUTBOX_UNSENT_VIEWS,
  SalesRulesUpdateSchema,
  SignatureCatalogSchema,
  OutboxItemRevisionSchema,
  OutboxItemScheduleSchema,
  OutboxItemSendBackSchema,
  OutboxItemSendSchema,
  OutboxItemUpdateSchema,
  OutboxSendAllInputSchema,
  outboxViewOfStatus,
  type OutboxErrorCode,
  type EmailMediaErrorCode,
  type EmailMediaRefusal,
  type OutboxItem,
  type OutboxView,
  type OutboxViewCounts,
} from '@nessie/schemas'

import { CONVERSATION_ID, ENDPOINT_ID, ID, REQUESTS, REVIEWER } from './mock-data'

// The Sales account's mailbox and team, as the endpoints list names them.
const MAILBOX_ID = '00000000-0000-4000-8000-0000000000f2'
const TEAM_ID = '00000000-0000-4000-8000-0000000000f3'
const OTHER_SENDER_ID = '00000000-0000-4000-8000-0000000000f4'
const OTHER_SENDER = 'orders@rush.example'
const READ_ONLY_SENDER_ID = '00000000-0000-4000-8000-0000000000f5'

/**
 * The fixture's API: `fetch` answered in the browser, in the contract's own
 * words (docs/standards/clients-outbox.md), so the Outbox page runs on exactly
 * what the server sends it. A request the contract would not accept, and an
 * Outbox route the mock does not know, are page errors.
 *
 * Switches (`state=`): empty (no agent has prepared anything), held (sending
 * The Plough Inn's text finds the number held by someone else), changed
 * (another reviewer saves a message just before this one's first edit), and
 * unsaved (every edit fails on the server).
 */

/** The other reviewer's subject in `state=changed`. */
export const OTHER_SUBJECT = 'A word from another reviewer'

const ROOT = '/api/v1/comms/outbox'

class Refusal extends Error {
  constructor(readonly status: number,
    readonly code: OutboxErrorCode | EmailMediaErrorCode | 'INTERNAL_ERROR' | 'NOT_FOUND' | 'VALIDATION_ERROR',
    readonly details?: Record<string, unknown>) {
    super(code)
  }
}

const problem = (text: string): void => { window.setTimeout(() => { throw new Error(`Outbox mock API: ${text}`) }) }

type Parser<Output> = { safeParse: (value: unknown) => { data: Output; success: true } | { error: { message: string };
  success: false } }
const parse = <Output>(schema: Parser<Output>, value: unknown, what: string): Output => {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  problem(`${what} does not match the contract: ${result.error.message}`)
  throw new Refusal(400, 'VALIDATION_ERROR')
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(status < 400 ? { data }
  : { error: data }), { headers: { 'content-type': 'application/json' }, status })

/**
 * What the email composer reads to draw the company signature under a waiting
 * email: the team's email account and its mailbox, the template, the reviewer's
 * choice and details, and the mailbox switch (docs/standards/email-signatures.md).
 */
const signatureRead = (path: string): unknown => {
  if (path === ROOT + '/email-senders') return { senders: [
    { id: ENDPOINT_ID, address: 'sales@rush.example', label: 'Sales', signatureAccountId: 'mailbox:' + MAILBOX_ID },
    { id: OTHER_SENDER_ID, address: OTHER_SENDER, label: 'Orders', signatureAccountId: 'mailbox:' + MAILBOX_ID },
  ] }
  if (path === '/api/v1/comms/endpoints') {
    const sales = {
      activatedAt: '2026-11-01T09:00:00.000Z', address: 'sales@rush.example', canDisconnect: false, canManage: true,
      canManageAgents: false, canRead: true, canReply: true, canSync: true, commentsAllowed: false, connection: null,
      health: 'healthy', historyComplete: true, historyTruncated: false, id: ENDPOINT_ID, label: 'Sales',
      lastSyncAttemptAt: null, lastSyncedAt: null, mailboxConnectionId: MAILBOX_ID, provider: 'email',
      repliesEnabled: true, roomChannelId: null, status: 'active', syncHealthCode: 'healthy', teamId: TEAM_ID,
    }
    return { availableMailboxes: [], endpoints: [sales,
      { ...sales, address: OTHER_SENDER, id: OTHER_SENDER_ID, label: 'Orders' },
      { ...sales, address: 'read-only@rush.example', id: READ_ONLY_SENDER_ID, canReply: false },
    ] }
  }
  if (path === '/api/v1/comms/email-signature') {
    return { canManage: false, fields: [{ id: 'position', key: 'POSITION', label: 'Position', position: 0 }],
      coverage: { addresses: 1, signing: 1 },
      template: { design: null, applyToAll: false, bodyMarkdown: '**{FULL_NAME}**\n{POSITION} · Rush Brewery\n{EMAIL}', updatedAt: null } }
  }
  if (path === '/api/v1/comms/email-signature/catalog') {
    return SignatureCatalogSchema.parse({
      canManageOrganization: false, canManageTeam: false, canChoose: true,
      signatureId: null, templates: [], images: [],
    })
  }
  if (path === `/api/v1/identity/accounts/mailbox:${MAILBOX_ID}/signature`) {
    return { agentIdentity: 'agent', agentSubtitle: null, contactUserId: null, enabled: true }
  }
  if (path.startsWith('/api/v1/comms/email-signature/values/')) {
    return { userId: path.slice('/api/v1/comms/email-signature/values/'.length), values: { POSITION: 'Head of sales' } }
  }
  return undefined
}

const countsOf = (items: readonly OutboxItem[]): OutboxViewCounts => {
  const counts: OutboxViewCounts = { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 }
  for (const item of items) counts[outboxViewOfStatus(item.status)] += 1
  return counts
}

export const installOutboxApi = (seed: readonly OutboxItem[],
  options: { changed?: boolean; held?: boolean; unsaved?: boolean; readonly?: boolean; legacy?: boolean;
    historicalBounce?: boolean; paged?: boolean;
    mediaRefusals?: (message: OutboxItem['message']) => EmailMediaRefusal[] } = {}): void => {
  let stages = DEFAULT_SALES_STAGES
  let version = 0
  let items: OutboxItem[] = seed.map(item => {
    if (options.legacy) return item
    const lifecycle = item.lifecycle ?? (item.status === 'sent' ? 'cold' : 'uncontacted')
    const stage = stages.find(candidate => candidate.key === lifecycle)
    return { ...item, ...(item.id === ID.bell ? { contentVersion: 22 } : {}), lifecycle,
      ...(stage ? { lifecycleStage: { key: stage.key, label: stage.label,
        color: stage.color, mark: stage.mark } } : {}) }
  })
  let enabled = true
  let changedByOther = false
  let olderFailed = false
  let detailFailed = false
  const at = () => new Date().toISOString()
  const find = (id: string): OutboxItem => {
    const found = items.find((item) => item.id === id)
    if (!found) throw new Refusal(404, 'OUTBOX_ITEM_NOT_FOUND')
    return found
  }
  const write = (id: string, change: (item: OutboxItem) => OutboxItem): OutboxItem => {
    const next = { ...change(find(id)), revision: find(id).revision + 1 }
    items = items.map((item) => (item.id === id ? next : item))
    return next
  }
  const answerable = (item: OutboxItem, expected: number, allowed: OutboxItem['status'][]) => {
    if (!allowed.includes(item.status)) throw new Refusal(409, 'OUTBOX_NOT_ANSWERABLE')
    if (item.revision !== expected) throw new Refusal(409, 'OUTBOX_REVISION_CONFLICT')
  }
  const withMessage = (item: OutboxItem, message: OutboxItem['message']): OutboxItem => ({
    ...item, message,
    ...(message.senderEndpointId === OTHER_SENDER_ID ? { from: OTHER_SENDER, endpointId: OTHER_SENDER_ID } : {}),
  })
  const checkMedia = (message: OutboxItem['message']) => {
    const refusals = options.mediaRefusals?.(message)
    if (refusals?.length) throw new Refusal(409, refusals[0]!.code, { refusals })
  }

  const routes: Array<{ method: string; pattern: RegExp; handle: (match: RegExpMatchArray, body: unknown,
    query: URLSearchParams) => unknown }> = [
    { method: 'GET', pattern: /^\/lifecycle$/, handle: () => ({
      stages, version, retired: { interested: 'cold' }, canManage: !options.readonly,
    }) },
    { method: 'PATCH', pattern: /^\/lifecycle$/, handle: (_, body) => {
      if (options.readonly) throw new Refusal(403, 'OUTBOX_NOT_AUTHORIZED')
      const update = parse(SalesRulesUpdateSchema, body, 'Stage settings')
      if (update.version !== version) throw new Refusal(409, 'OUTBOX_REVISION_CONFLICT')
      stages = update.stages
      version++
      return { stages, version, canManage: true }
    } },
    { method: 'GET', pattern: /^\/tracking$/, handle: () => ({ enabled, canManage: true }) },
    { method: 'PATCH', pattern: /^\/tracking$/, handle: (_, body) => {
      enabled = (body as { enabled: boolean }).enabled
      return { enabled, canManage: true }
    } },
    { method: 'GET', pattern: /^\/summary$/, handle: () => ({
      counts: countsOf(options.historicalBounce ? [] : items),
      lifecycleReady: !options.legacy,
      lifecycle: options.legacy ? [] : stages.flatMap(stage => {
        const count = items.filter(item => item.lifecycle === stage.key && item.status !== 'skipped').length
        return count ? [{ ...stage, count }] : []
      }),
      inboxLifecycle: [],
      requests: REQUESTS.map((request) => ({ agentName: request.agentName, id: request.id, title: request.title,
        waiting: items.filter((item) => item.requestId === request.id && item.status === 'to_review').length }))
        .filter((request) => request.waiting > 0),
    }) },
    { method: 'GET', pattern: /^\/items$/, handle: (_match, _body, query) => {
      const conversationId = query.get('conversationId')
      const view = query.get('view') as OutboxView | null
      if (options.historicalBounce) {
        const delivery = query.get('delivery')
        return { items: delivery === 'bounced' || delivery === 'failed_full' ? items : [], truncated: false }
      }
      const request = query.get('request')
      const stage = query.get('lifecycle')
      const unsent = query.get('unsent') === 'true'
      const matching = items.filter((item) => (conversationId ? item.sent?.conversationId === conversationId
        : (!view && (stage || unsent)) || outboxViewOfStatus(item.status) === (view ?? 'to_review'))
        && (!unsent || OUTBOX_UNSENT_VIEWS.some(status => status === item.status))
        && (!stage || item.lifecycle === stage && item.status !== 'skipped') && (!request || item.requestId === request))
      if (options.paged && view === 'to_review') {
        const offset = Number(query.get('cursor') ?? 0)
        const truncated = matching.length > offset + 1
        return { items: matching.slice(offset, offset + 1), nextCursor: truncated ? String(offset + 1) : null, truncated }
      }
      return { items: matching, truncated: false }
    } },
    { method: 'GET', pattern: /^\/items\/([^/]+)$/, handle: (match) => find(match[1]!) },
    { method: 'GET', pattern: /^\/items\/([^/]+)\/versions$/, handle: (match, _body, query) => {
      const item = find(match[1]!)
      const before = Number(query.get('before') ?? ((item.contentVersion ?? 1) + 1))
      if (query.has('before') && !olderFailed) {
        olderFailed = true
        throw new Refusal(503, 'INTERNAL_ERROR')
      }
      const versions = Array.from({ length: Math.min(20, before - 1) }, (_, i) => ({
        version: before - 1 - i, savedAt: item.preparedAt, authorKind: 'agent', authorId: item.agent?.id ?? null,
      }))
      return { versions, nextBefore: before > 21 ? versions.at(-1)?.version : null }
    } },
    { method: 'GET', pattern: /^\/items\/([^/]+)\/versions\/(\d+)$/, handle: (match) => {
      const item = find(match[1]!)
      if (!detailFailed) {
        detailFailed = true
        throw new Refusal(503, 'INTERNAL_ERROR')
      }
      return { version: Number(match[2]), authorKind: 'agent', authorId: item.agent?.id ?? null,
        savedAt: item.preparedAt, subject: 'Original subject', body: 'Original draft for the Bell',
        to: 'before@bell.example', cc: null }
    } },
    { method: 'GET', pattern: /^\/requests\/([^/]+)$/, handle: (match) => {
      const request = REQUESTS.find((entry) => entry.id === match[1])
      if (!request) throw new Refusal(404, 'OUTBOX_REQUEST_NOT_FOUND')
      return { agent: { id: '00000000-0000-4000-8000-0000000000a1', name: request.agentName },
        counts: countsOf(items.filter((item) => item.requestId === request.id)), createdAt: at(), id: request.id,
        title: request.title }
    } },
    { method: 'PATCH', pattern: /^\/items\/([^/]+)$/, handle: (match, body) => {
      const input = parse(OutboxItemUpdateSchema, body, 'An edit')
      if (options.unsaved) throw new Refusal(500, 'INTERNAL_ERROR')
      if (options.changed && !changedByOther) {
        changedByOther = true
        write(match[1]!, (item) => ({ ...item, message: { ...item.message, subject: OTHER_SUBJECT } }))
      }
      answerable(find(match[1]!), input.expectedRevision, ['to_review'])
      return write(match[1]!, (item) => withMessage(item, input.message))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/send$/, handle: (match, body) => {
      const input = parse(OutboxItemSendSchema, body, 'A send')
      answerable(find(match[1]!), input.expectedRevision, ['to_review', 'scheduled'])
      checkMedia(input.message)
      if (options.held && match[1] === ID.plough) {
        write(match[1]!, (item) => ({ ...item, failure: { at: at(), code: 'held' }, message: input.message,
          scheduled: undefined, status: 'to_review' }))
        throw new Refusal(409, 'OUTBOX_SEND_FAILED', { failure: 'held' })
      }
      return write(match[1]!, (item) => ({
        ...withMessage(item, input.message), failure: undefined, scheduled: undefined,
        lifecycle: item.lifecycle === 'uncontacted' ? 'cold' : item.lifecycle,
        sent: { at: at(), by: REVIEWER, conversationId: CONVERSATION_ID }, status: 'sent' }))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/schedule$/, handle: (match, body) => {
      const input = parse(OutboxItemScheduleSchema, body, 'A schedule')
      answerable(find(match[1]!), input.expectedRevision, ['to_review', 'scheduled'])
      checkMedia(input.message)
      if (Date.parse(input.sendAt) <= Date.now()) throw new Refusal(400, 'OUTBOX_SCHEDULE_IN_PAST')
      return write(match[1]!, (item) => ({ ...withMessage(item, input.message), failure: undefined,
        scheduled: { at: input.sendAt, by: REVIEWER }, status: 'scheduled' }))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/unschedule$/, handle: (match, body) => {
      const input = parse(OutboxItemRevisionSchema, body, 'An unschedule')
      answerable(find(match[1]!), input.expectedRevision, ['scheduled'])
      return write(match[1]!, (item) => ({ ...item, scheduled: undefined, status: 'to_review' }))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/skip$/, handle: (match, body) => {
      const input = parse(OutboxItemRevisionSchema, body, 'A skip')
      answerable(find(match[1]!), input.expectedRevision, ['to_review'])
      return write(match[1]!, (item) => ({ ...item, skipped: { at: at(), by: REVIEWER }, status: 'skipped' }))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/restore$/, handle: (match, body) => {
      const input = parse(OutboxItemRevisionSchema, body, 'A restore')
      answerable(find(match[1]!), input.expectedRevision, ['skipped', 'with_agent'])
      return write(match[1]!, (item) => ({ ...item, skipped: undefined, status: 'to_review' }))
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/send-back$/, handle: (match, body) => {
      const input = parse(OutboxItemSendBackSchema, body, 'A send-back')
      const first = find(match[1]!)
      answerable(first, input.expectedRevision, ['to_review'])
      const sentBack = { at: at(), by: REVIEWER, note: input.note }
      const ids = [first.id, ...(input.everyWaiting ? items.filter((item) => item.id !== first.id
        && item.requestId === first.requestId && item.status === 'to_review').map((item) => item.id) : [])]
      for (const id of ids) write(id, (item) => ({ ...item, rewritten: false, sentBack, status: 'with_agent' }))
      return find(first.id)
    } },
    { method: 'POST', pattern: /^\/items\/([^/]+)\/seen$/, handle: (match) => {
      const current = find(match[1]!)
      const next = { ...current, seen: true }
      items = items.map((entry) => (entry.id === current.id ? next : entry))
      return { id: current.id, seen: true, contentVersion: current.contentVersion ?? 1 }
    } },
    { method: 'POST', pattern: /^\/send-all$/, handle: (_match, body) => {
      const input = parse(OutboxSendAllInputSchema, body, 'Send all')
      const confirmed = new Map(input.confirmed.map(({ id, expectedRevision }) => [id, expectedRevision]))
      const matching = items.filter((entry) => entry.status === input.view
        && confirmed.get(entry.id) === entry.revision
        && (!input.request || entry.requestId === input.request)
        && (!input.lifecycle || entry.lifecycle === input.lifecycle))
      const queuedIds: string[] = []
      let skipped = confirmed.size - matching.length
      matching.forEach((entry, index) => {
        if (!entry.canChange || !entry.canSend || entry.staleFollowupConversationId) {
          skipped += 1
          return
        }
        const scheduledAt = new Date(Date.now() + (index + 1) * 60_000).toISOString()
        write(entry.id, (row) => ({ ...row, scheduled: { at: scheduledAt, by: REVIEWER }, status: 'scheduled' }))
        queuedIds.push(entry.id)
      })
      return {
        queued: queuedIds.length,
        skipped,
        pacing: 'mailbox' as const,
        estimatedSeconds: queuedIds.length * 60,
      }
    } },
  ]

  const network = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, window.location.href)
    if (!url.pathname.startsWith('/api/')) return network(input, init)
    const signature = signatureRead(decodeURIComponent(url.pathname))
    if (signature !== undefined) return json(signature)
    if (!url.pathname.startsWith(ROOT)) {
      return json({ code: 'NOT_FOUND', message: 'The Outbox fixture has no such API.' }, 404)
    }
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.slice(ROOT.length)
    const route = routes.find((entry) => entry.method === method && entry.pattern.test(path))
    if (!route) {
      problem(`${method} ${url.pathname} is not an Outbox route`)
      return json({ code: 'NOT_FOUND', message: 'Unknown Outbox route' }, 404)
    }
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined
      return json(route.handle(path.match(route.pattern)!, body, url.searchParams))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return json({ code: error.code, message: error.code, ...(error.details ? { details: error.details } : {}) },
        error.status)
    }
  }
}
