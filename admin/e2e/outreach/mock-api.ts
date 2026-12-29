import {
  ApprovalRequestRecordSchema,
  MessageTemplateCreateSchema,
  MessageTemplateUpdateSchema,
  MessageTemplateVariantTranslateSchema,
  MessageTemplateVariantWriteSchema,
  OutreachWhatsAppSubmitSchema,
  OutreachBatchCreateSchema,
  OutreachBatchReviewSchema,
  OutreachBatchSendSchema,
  OutreachBatchSummarySchema,
  OutreachBatchUpdateSchema,
  outreachMergeKeys,
  type OutreachBatch,
  type OutreachBatchPreview,
  type OutreachErrorCode,
} from '@nessie/schemas'

import { createPeopleReadGate } from '../comms/people-read'
import { BATCH, CONVERSATION_ID, ENDPOINTS, LISTS, NOW_ISO, RECORD_ID, TEAM, TEMPLATES, id, recipientsOf, seedBatches }
  from './mock-data'

/**
 * The fixture's API: `fetch` answered in the browser, in the contract's own
 * words (docs/standards/outreach.md), so the screens run on exactly what the
 * server will send them. A request the contract would not accept, and an
 * outreach route the mock does not know, are page errors: the suite fails on
 * what the real API would refuse.
 *
 * Switches (`state=`): empty (no batch yet), reading (Review stays on its first
 * slice), list-moved (the first Send finds the audience moved), loading, failing.
 */

export const SCENARIOS = ['empty', 'reading', 'list-moved', 'review-replaced', 'recipient-progress', 'batch-fields',
  'save-conflict', 'retry-options', 'hold-email-templates', 'late-people', 'loading', 'failing'] as const
export type Scenario = (typeof SCENARIOS)[number]

const ROOT = '/api/v1/comms/outreach'

class Refusal extends Error {
  constructor(readonly status: number, readonly code: OutreachErrorCode | 'NOT_FOUND' | 'VALIDATION_ERROR') {
    super(code)
  }
}

const problem = (text: string): void => { window.setTimeout(() => { throw new Error(`Outreach mock API: ${text}`) }) }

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

const page = <Row>(rows: Row[]) => ({
  meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length }, rows,
})

/** A list row is the summary's own fields, and no more: the contract's schemas are strict. */
const summaryOf = (batch: OutreachBatch) => Object.fromEntries(Object.keys(OutreachBatchSummarySchema.shape)
  .map((key) => [key, batch[key as keyof OutreachBatch]]))

const previewOf = (batch: OutreachBatch): OutreachBatchPreview => {
  const languages = batch.translate ? ['cs', 'de', 'en'] : [batch.sourceLanguage]
  const per = batch.translate ? [28, 9, 3] : [40]
  const samples: Record<string, string> = {
    cs: 'Dobrý den Jano, v sobotu 8. 11. máme kvůli inventuře zavřeno. Děkujeme za pochopení!',
    de: 'Guten Tag Jonas, am Samstag, 8. 11., haben wir wegen Inventur geschlossen. Danke für Ihr Verständnis!',
    en: 'Hello Emma, we are closed on Saturday 8 November for stocktaking. Thank you for understanding!',
  }
  const sample = (language: string) => batch.translate && samples[language]
    ? samples[language] : batch.body.replace(/\{\{\s*first_name\s*\}\}/gu, 'Jana')
  const recipients = languages.reduce((sum, _language, index) => sum + (per[index] ?? 1), 0)
  return {
    batchId: batch.id, channel: batch.channel, endpoint: { address: batch.endpoint?.address ?? '', label:
      batch.endpoint?.label ?? '' },
    estimate: batch.channel === 'sms' ? { byCountry: [{ country: 'CZ', credits: 31.2, recipients, segments: 78 }],
      credits: 31.2, currency: 'CZK', recipients, segments: 78, translations: languages.length - 1 } : null,
    languages: languages.map((language, index) => ({ language, recipients: per[index] ?? 1,
      sample: { body: sample(language), subject: batch.subject } })),
    name: batch.name, purpose: batch.purpose, recipients, scheduledFor: batch.scheduledFor,
    skipped: { declined: 0, duplicate: 1, missingField: 0, noAddress: 0, noApprovedTemplate: 0, notConfirmed: 0,
      optedOut: 1, restricted: 0, suppressed: 0, tooRecent: 0 },
  }
}

type MockRequest = { body: unknown; params: string[]; query: URLSearchParams }
type Route = { handle: (request: MockRequest) => unknown; method: string; pattern: RegExp }
const route = (method: string, pattern: RegExp, handle: Route['handle']): Route => ({ handle, method, pattern })

const never = new Promise<Response>(() => undefined)

export const installOutreachApi = (scenario: ReadonlySet<Scenario>): void => {
  let batches = scenario.has('empty') ? [] : seedBatches()
  const templates = structuredClone(TEMPLATES)
  const refused = new Set(scenario.has('retry-options') ? [
    '/api/v1/comms/contact-lists', '/api/v1/comms/endpoints', `${ROOT}/templates`,
  ] : [])
  if (scenario.has('retry-options')) {
    batches = batches.map(batch => batch.id === BATCH.draft
      ? { ...batch, body: '', templateId: templates[0]!.id } : batch)
  }
  if (scenario.has('batch-fields')) {
    templates[0]!.mergeFields = [{ key: 'opening_time', label: 'opening_time', source: 'custom' }]
    templates[0]!.variants[0]!.body = 'Hi {{first_name}}, open at {{opening_time}}!'
  }
  const whatsapp = templates[1]!
  whatsapp.variants.unshift({ ...whatsapp.variants[0]!, id: id('8', 50), revision: 2, approvalState: 'draft',
    body: 'Hi {{first_name}}, your table is ready. Come to reception.' })
  const template = (templateId: string | undefined) => {
    const found = templates.find((row) => row.id === templateId)
    if (!found) throw new Refusal(404, 'OUTREACH_TEMPLATE_NOT_FOUND')
    return found
  }
  let approval = ApprovalRequestRecordSchema.parse({ id: id('a', 1), organizationId: id('1', 1), teamId: TEAM.id,
    projectId: null, channelId: null, taskId: null, runId: null, agentId: id('3', 1), agentAccessCredentialId: null,
    requesterId: id('3', 1), action: 'clients.batch.send', reason: 'Review the winter menu before sending.',
    context: { batchId: BATCH.proposed, teamId: TEAM.id, preview: null }, status: 'pending', resolverId: null,
    resolvedAt: null, resolution: null, resolutionNote: null, requiredApproverRole: null, toolName: null,
    expiresAt: '2026-12-01T10:00:00.000Z', createdAt: NOW_ISO, updatedAt: NOW_ISO })
  const reviews = new Map<string, number>()
  let progressReads = 0
  let moved = scenario.has('list-moved')
  let replaced = scenario.has('review-replaced')
  let concurrentEdit = scenario.has('save-conflict')
  const find = (batchId: string | undefined) => {
    const found = batches.find((row) => row.id === batchId)
    if (!found) throw new Refusal(404, 'OUTREACH_BATCH_NOT_FOUND')
    return found
  }
  const put = (next: OutreachBatch) => {
    batches = batches.map((row) => (row.id === next.id ? next : row))
    return next
  }
  const replaceReview = (batch: OutreachBatch) => {
    if (!replaced) return batch
    replaced = false
    return put({ ...batch, revision: batch.revision + 1, sourceLanguage: 'en', translate: false,
      body: 'Hi {{first_name}}, these are the newly reviewed words.' })
  }
  const routes: Route[] = [
    route('GET', new RegExp(`^${ROOT}/batches$`), ({ query }) => {
      // The doorways: one conversation's batches, one CRM record's.
      if (query.get('conversationId')) {
        return page(query.get('conversationId') === CONVERSATION_ID ? [summaryOf(find(BATCH.sent))] : [])
      }
      if (query.get('recordId')) return page(query.get('recordId') === RECORD_ID
        ? [summaryOf(find(BATCH.sent)), summaryOf(find(BATCH.paused))] : [])
      return page([...batches].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summaryOf))
    }),
    route('POST', new RegExp(`^${ROOT}/batches$`), ({ body }) => {
      const input = parse(OutreachBatchCreateSchema, body, 'Batch create')
      const ep = ENDPOINTS.find((row) => row.id === input.endpointId)
      if (!ep) throw new Refusal(404, 'OUTREACH_SENDER_UNAVAILABLE')
      const batch: OutreachBatch = { ...seedBatches()[0]!, audience: input.audience, body: input.body ?? '',
        channel: ep.provider as OutreachBatch['channel'], createdAt: NOW_ISO,
        endpoint: { address: ep.address, id: ep.id, label: ep.label }, id: id('4', 100 + batches.length),
        name: input.name, purpose: input.purpose, subject: input.subject ?? null, templateId: input.templateId ?? null,
        translate: false, updatedAt: NOW_ISO }
      batches = [batch, ...batches]
      return json(batch, 201)
    }),
    route('GET', new RegExp(`^${ROOT}/batches/([^/]+)$`), ({ params }) => {
      const batch = find(params[0])
      if (!scenario.has('recipient-progress') || batch.id !== BATCH.sending) return batch
      progressReads += 1
      return put({ ...batch, status: progressReads > 1 ? 'sent' : 'sending', counts: { ...batch.counts,
        failed: 0, pending: progressReads > 1 ? 0 : 2, recipients: 2, sent: progressReads > 1 ? 2 : 0,
        skipped: 0, unknown: 0 } })
    }),
    route('PATCH', new RegExp(`^${ROOT}/batches/([^/]+)$`), ({ body, params }) => {
      const { expectedRevision, ...changes } = parse(OutreachBatchUpdateSchema, body, 'Batch update')
      let batch = find(params[0])
      if (concurrentEdit) {
        concurrentEdit = false
        batch = put({ ...batch, body: 'New opening hours from another editor.', revision: batch.revision + 1 })
      }
      if (expectedRevision !== batch.revision) throw new Refusal(409, 'OUTREACH_REVISION_CONFLICT')
      const onlyName = Object.keys(changes).every((key) => key === 'name')
      const { scheduledFor, subject, templateId, ...rest } = changes
      return put({ ...batch, ...rest,
        ...(scheduledFor === undefined ? {} : { scheduledFor }), ...(subject === undefined ? {} : { subject }),
        ...(templateId === undefined ? {} : { templateId }),
        revision: onlyName ? batch.revision : batch.revision + 1, updatedAt: NOW_ISO })
    }),
    route('POST', new RegExp(`^${ROOT}/batches/([^/]+)/review$`), ({ body, params }) => {
      const input = parse(OutreachBatchReviewSchema, body, 'Review')
      let batch = find(params[0])
      if (input.restart) batch = put({ ...batch, revision: batch.revision + 1 })
      const step = input.restart ? 1 : (reviews.get(batch.id) ?? 0) + 1
      reviews.set(batch.id, step)
      const malformed = outreachMergeKeys(batch.body).some((key) => key !== 'first_name')
      if (malformed) throw new Refusal(400, 'OUTREACH_MERGE_FIELD_INVALID')
      const ready = step >= 2 && !scenario.has('reading')
      const skipped = { declined: 0, duplicate: 1, missingField: 0, noAddress: 0, noApprovedTemplate: 0,
        notConfirmed: 0, optedOut: 1, restricted: 0, suppressed: 0, tooRecent: 0 }
      const audienceProgress = { looked: ready ? 42 : 20, recipients: ready ? 40 : 0, skipped,
        state: ready ? 'ready' as const : 'resolving' as const, total: 42 }
      return { batch: put({ ...batch, audienceProgress }), preview: ready ? previewOf(batch) : null }
    }),
    route('POST', new RegExp(`^${ROOT}/batches/([^/]+)/send$`), ({ body, params }) => {
      const input = parse(OutreachBatchSendSchema, body, 'Send')
      const batch = replaceReview(find(params[0]))
      if (input.expectedRevision !== batch.revision) throw new Refusal(409, 'OUTREACH_RENDERING_STALE')
      if (moved) { moved = false; throw new Refusal(409, 'OUTREACH_AUDIENCE_NOT_READY') }
      const later = batch.scheduledFor !== null
      return put({ ...batch, counts: { ...batch.counts, pending: 40, recipients: 40 }, sentAt: later ? null : NOW_ISO,
        status: later ? 'approved' : 'sending', updatedAt: NOW_ISO })
    }),
    route('POST', new RegExp(`^${ROOT}/batches/([^/]+)/cancel$`), ({ params }) => {
      const batch = find(params[0])
      const going = batch.status === 'sending' || batch.status === 'paused'
      return put({ ...batch, cancelRequested: going, status: going ? batch.status : 'cancelled', updatedAt: NOW_ISO })
    }),
    route('POST', new RegExp(`^${ROOT}/batches/([^/]+)/resume$`), ({ params }) => {
      const batch = find(params[0])
      if (batch.status !== 'paused') throw new Refusal(409, 'OUTREACH_NOT_RESUMABLE')
      return put({ ...batch, paused: null, status: 'sending', updatedAt: NOW_ISO })
    }),
    route('GET', new RegExp(`^${ROOT}/batches/([^/]+)/recipients$`), ({ params, query }) => {
      const state = query.get('state')
      const q = (query.get('q') ?? '').toLocaleLowerCase()
      const selected = recipientsOf(find(params[0])).filter((row) => (!state || row.state === state)
        && (!q || `${row.name} ${row.address}`.toLocaleLowerCase().includes(q)))
      const offset = query.get('cursor') ? selected.findIndex((row) => row.id === query.get('cursor')) + 1 : 0
      const rows = selected.slice(offset, offset + 50)
      return { rows, meta: { total: selected.length, prevCursor: null, hasMore: offset + 50 < selected.length,
        nextCursor: offset + 50 < selected.length ? rows.at(-1)?.id : null } }
    }),
    route('GET', new RegExp(`^${ROOT}/templates$`), ({ query }) => ({
      templates: templates.filter((row) => !query.get('channel')
        || row.variants.some((variant) => variant.channel === query.get('channel'))),
    })),
    route('POST', new RegExp(`^${ROOT}/templates$`), ({ body }) => {
      const input = parse(MessageTemplateCreateSchema, body, 'Create template')
      const row = { ...templates[0]!, ...input, variants: [], id: id('7', 100 + templates.length) }
      templates.push(row)
      return { template: row }
    }),
    route('GET', new RegExp(`^${ROOT}/templates/([^/]+)$`), ({ params }) => ({ template: template(params[0]) })),
    route('PATCH', new RegExp(`^${ROOT}/templates/([^/]+)$`), ({ body, params }) => {
      Object.assign(template(params[0]), parse(MessageTemplateUpdateSchema, body, 'Update template'))
      return { template: template(params[0]) }
    }),
    route('PUT', new RegExp(`^${ROOT}/templates/([^/]+)/variants$`), ({ body, params }) => {
      const input = parse(MessageTemplateVariantWriteSchema, body, 'Write variant')
      const row = template(params[0])
      const previous = row.variants.find((variant) => variant.channel === input.channel
        && variant.language === input.language)
      row.variants.unshift({ ...TEMPLATES[0]!.variants[0]!, ...input, id: id('8', 100 + row.variants.length),
        revision: (previous?.revision ?? 0) + 1, subject: input.subject ?? null, providerTemplateId: null,
        approvalState: input.channel === 'whatsapp' ? 'draft' : 'not_required', submittedAt: null, decidedAt: null })
      return { template: row }
    }),
    route('POST', new RegExp(`^${ROOT}/templates/([^/]+)/variants/translate$`), ({ body, params }) => {
      const input = parse(MessageTemplateVariantTranslateSchema, body, 'Translate variant')
      const row = template(params[0])
      const source = row.variants.find((variant) => variant.channel === input.channel)!
      row.variants.push({ ...source, language: input.language, id: id('8', 200 + row.variants.length), revision: 1,
        body: 'Ahoj {{first_name}}, váš stůl je připravený.', providerTemplateId: null,
        approvalState: input.channel === 'whatsapp' ? 'draft' : 'not_required' })
      return { template: row }
    }),
    route('POST', new RegExp(`^${ROOT}/templates/([^/]+)/variants/([^/]+)/submit$`), ({ body, params }) => {
      parse(OutreachWhatsAppSubmitSchema, body, 'Submit variant')
      const row = template(params[0]).variants.find((variant) => variant.id === params[1])!
      row.approvalState = 'submitted'
      row.submittedAt = NOW_ISO
      return { variant: row }
    }),
    route('GET', /^\/api\/v1\/workflows\/approvals\/[^/]+$/, () => approval),
    route('POST', /^\/api\/v1\/workflows\/approvals\/[^/]+\/resolve$/, ({ body }) => {
      const input = body as { resolution: string; outreachReview?: { expectedRevision: number } }
      const batch = replaceReview(find(BATCH.proposed))
      if (input.resolution === 'approved') {
        if (!input.outreachReview || input.outreachReview.expectedRevision !== batch.revision) {
          throw new Refusal(409, 'OUTREACH_REVISION_CONFLICT')
        }
        if ((reviews.get(batch.id) ?? 0) < 2) throw new Refusal(409, 'OUTREACH_RENDERING_STALE')
        approval = { ...approval, context: { ...approval.context, preview: previewOf(batch),
          reviewedRevision: batch.revision } }
      }
      approval = { ...approval, status: input.resolution, resolution: input.resolution }
      return approval
    }),
    route('GET', /^\/api\/v1\/comms\/endpoints$/, () => ({ availableMailboxes: [], endpoints: ENDPOINTS
      .filter((row) => new URLSearchParams(window.location.search).get('channels') !== 'none' || row.provider !== 'whatsapp')
      .map((row) => ({
      ...row, canManage: new URLSearchParams(window.location.search).get('role') !== 'reader',
      // As the server answers it: the fixture's WhatsApp number is a connected template sender.
      canSubmitWhatsAppTemplate: row.provider === 'whatsapp'
        && new URLSearchParams(window.location.search).get('role') !== 'reader',
    })) })),
    route('GET', /^\/api\/v1\/comms\/contact-lists$/, () => ({ lists: LISTS })),
    route('GET', /^\/api\/v1\/comms\/newsletter\/records\/([^/]+)$/, () => ({
      consent: { at: NOW_ISO, source: 'manual', state: 'confirmed' }, recent: [], skipped: [] })),
  ]
  const network = window.fetch.bind(window)
  const holdPeople = scenario.has('late-people') ? createPeopleReadGate() : null
  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, window.location.href)
    if (!url.pathname.startsWith('/api/')) return network(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const ours = url.pathname.startsWith(ROOT)
    if (holdPeople && method === 'GET' && ours) await holdPeople(url)
    if (scenario.has('hold-email-templates') && url.pathname === `${ROOT}/templates`
      && url.searchParams.get('channel') === 'email') return never
    if (method === 'GET' && refused.delete(url.pathname)) {
      return json({ code: 'INTERNAL_ERROR', message: 'The first read failed.' }, 503)
    }
    if (scenario.has('loading') && ours) return never
    if (scenario.has('failing') && ours && method === 'GET') {
      return json({ code: 'INTERNAL_ERROR', message: 'Asked to fail.' }, 500)
    }
    const found = routes.find((entry) => entry.method === method && entry.pattern.test(url.pathname))
    if (!found) {
      if (ours) problem(`no route for ${method} ${url.pathname}`)
      return json({ code: 'NOT_FOUND', message: `The fixture has no ${method} ${url.pathname}.` }, 404)
    }
    try {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      const params = found.pattern.exec(url.pathname)?.slice(1) ?? []
      const answer = found.handle({ body, params, query: url.searchParams })
      return answer instanceof Response ? answer : json(answer)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return json({ code: error.code, message: `Refused: ${error.code}.` }, error.status)
    }
  }
}
