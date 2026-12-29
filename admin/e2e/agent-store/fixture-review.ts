import { ApiClientError } from '@nessie/client-core'
import type {
  AgentStoreFindingDetail,
  AgentStoreReviewDecisionBody,
  AgentStoreReviewListResponse,
  AgentStoreSubmissionDetail,
  AgentStoreSubmissionItemDetail,
  AgentStoreSubmissionRow,
} from '@nessie/schemas'

import { ITEM_TEXT, REFUND_ITEMS, itemId, refundDetail } from './fixture-data'

/**
 * A super-admin's review, played in the page: a queue of public submissions
 * and historical decisions. A decision moves its row from waiting to decided,
 * as the service would, so the queue the reviewer returns to is the new one.
 *
 * `?review=` is the server's mood: `empty` (nothing waiting), `error` (the
 * queue read fails), `forbidden` (the server refuses, whatever the session
 * says), `decided` (the opened submission was decided meanwhile), `refuse`
 * (the decision is refused: somebody else decided first), `missing` (the
 * submission disappeared after the reviewer opened the queue), `retry`
 * (Decided, the submission and its second instruction each fail once),
 * `unnamed` (the sender or organisation name is unavailable).
 */

const params = new URLSearchParams(location.search)
const mood = params.get('review') ?? 'stocked'
const failures = new Set<string>()
const failFirstRead = (part: 'decided' | 'submission' | 'instruction') => {
  if (mood !== 'retry' || failures.has(part)) return
  failures.add(part)
  throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
}

export const SUBMISSION_ID = 'f0000000-0000-4000-8000-000000000001'
const submissionId = (index: number): string => `f0000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const row = (
  index: number,
  name: string,
  overrides: Partial<AgentStoreSubmissionRow> = {},
): AgentStoreSubmissionRow => ({
  avatarBackgroundColor: null,
  avatarUrl: null,
  decidedAt: null,
  decision: null,
  keptFindings: 0,
  name,
  number: 1,
  organizationName: 'Northwind',
  publisherName: 'Dana Whitfield',
  role: 'Support specialist',
  submittedAt: `2026-10-0${index}T09:30:00.000Z`,
  versionId: submissionId(index),
  ...overrides,
})

const state = {
  decisions: [] as AgentStoreReviewDecisionBody[],
  rows: mood === 'empty' ? [] : [
    row(1, 'Refund Desk', {
      keptFindings: 1, number: 4, ...(mood === 'unnamed' ? { publisherName: null, organizationName: null } : {}),
    }),
    row(2, 'Lead Qualifier', {
      organizationName: 'Tailwind Traders', publisherName: 'Omar Haddad', role: 'Sales assistant',
    }),
    row(3, 'Release Notes Writer', { organizationName: 'Contoso', publisherName: 'Li Wei', role: '' }),
    row(4, 'Contract Reader', {
      decidedAt: '2026-10-04T11:00:00.000Z', decision: 'approve', organizationName: 'Contoso', publisherName: 'Li Wei',
    }),
    row(5, 'Price Watcher', {
      decidedAt: '2026-10-03T11:00:00.000Z', decision: 'reject',
      submittedAt: '2026-10-02T08:00:00.000Z',
      organizationName: mood === 'unnamed' ? null : 'Fabrikam', publisherName: 'Ana Souza',
    }),
  ],
}
Object.assign(window, { __agentStoreReview: state })

const KEPT_PASSAGE = 'Name the next step in every message.'

const keptFindings = (): AgentStoreFindingDetail[] => {
  const text = ITEM_TEXT[itemId(2)] ?? ''
  const start = text.indexOf(KEPT_PASSAGE)
  return [{
    decision: { byViewer: false, keptAt: '2026-10-01T09:00:00.000Z' },
    detector: 'intent.override',
    end: start + KEPT_PASSAGE.length,
    id: 'kept-1',
    line: text.slice(0, start).split('\n').length,
    match: null,
    rationale: 'The text tells the agent what to do in every message, whatever it is asked.',
    requirement: 'decide',
    start,
  }]
}

const queue = (status: string): AgentStoreReviewListResponse => {
  if (status === 'decided') failFirstRead('decided')
  if (mood === 'error') throw new ApiClientError('Internal error', 'INTERNAL', 500)
  if (mood === 'forbidden') throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
  const waiting = state.rows.filter((entry) => entry.decision === null)
  const decided = state.rows.filter((entry) => entry.decision !== null)
  const submissions = status === 'decided' ? decided : waiting
  return { submissions, total: submissions.length, waiting: waiting.length }
}

const decidedDetails = new Map([
  [submissionId(4), {
    slug: 'contract-reader', summary: 'Summarises contracts and highlights renewal dates.',
    instructions: ['Read the contract attached to the request.', 'Quote the date and the clause together.'],
  }],
  [submissionId(5), {
    slug: 'price-watcher', summary: 'Compares prices across the product list.',
    instructions: ['Read the prices in the supplied table.', 'Keep each price in its original currency.'],
  }],
])

const submission = (versionId: string): AgentStoreSubmissionDetail => {
  failFirstRead('submission')
  const entry = state.rows.find((candidate) => candidate.versionId === versionId)
  const past = decidedDetails.get(versionId)
  if (!entry || mood === 'missing' || (versionId !== SUBMISSION_ID && !past)) {
    throw new ApiClientError('Not found', 'AGENT_STORE_VERSION_NOT_FOUND', 404)
  }
  if (past) {
    const approved = entry.decision === 'approve'
    return {
      items: REFUND_ITEMS.slice(0, 2).map((item, index) => ({
        ...item, chars: past.instructions[index]?.length ?? 0, findings: [],
      })),
      listing: refundDetail({
        id: versionId, name: entry.name, slug: past.slug, role: entry.role,
        publisherName: entry.organizationName, summary: past.summary, description: past.summary,
        avatarBackgroundColor: entry.avatarBackgroundColor,
        checks: { checkedAt: entry.submittedAt, kept: [], reviewedAt: approved ? entry.decidedAt : null },
        counts: { checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0 },
        needs: { apps: [], grants: [] }, installCount: null, publishedAt: approved ? entry.decidedAt : null,
        status: approved ? 'listed' : 'draft', version: entry.number, versions: [],
        viewer: { canInstall: false, installRefusal: 'not_listed' },
      }),
      number: entry.number, organizationName: entry.organizationName, publisherName: entry.publisherName,
      status: approved ? 'published' : 'rejected', submittedAt: entry.submittedAt, versionId,
    }
  }
  const decision = entry.decision ?? (mood === 'decided' ? 'request_changes' : null)
  const approval = decision === 'approve' ? entry.decidedAt : null
  return {
    items: REFUND_ITEMS.map((item) => ({
      ...item,
      findings: item.id === itemId(2) ? keptFindings().map(({ rationale: _rationale, ...finding }) => finding) : [],
    })),
    // Only approval carries a public review date.
    listing: refundDetail({
      checks: {
        checkedAt: '2026-10-01T08:55:00.000Z',
        kept: [{ detector: 'intent.override', itemId: itemId(2), itemTitle: 'personality.md' }],
        reviewedAt: approval,
      },
      installCount: null,
      installs: [],
      publishedAt: approval,
      publisherName: entry.organizationName,
      version: entry.number,
      versions: [],
    }),
    number: entry.number,
    organizationName: entry.organizationName,
    publisherName: entry.publisherName,
    status: decision === 'approve' ? 'published' : decision === 'reject' ? 'rejected'
      : decision === 'request_changes' ? 'changes_requested' : 'in_review',
    submittedAt: entry.submittedAt,
    versionId,
  }
}

/** `GET`s of the review screens; null when the path is not one of them. */
export const answerReviewGet = (pathname: string, search: URLSearchParams): unknown => {
  if (pathname === '/api/v1/agents/agent-store/review') return queue(search.get('status') ?? 'waiting')
  const itemMatch = /^\/api\/v1\/agents\/agent-store\/review\/([^/]+)\/items\/([^/]+)$/.exec(pathname)
  if (itemMatch?.[1] && itemMatch[2]) {
    const id = decodeURIComponent(itemMatch[2])
    if (id === itemId(2)) failFirstRead('instruction')
    const past = decidedDetails.get(decodeURIComponent(itemMatch[1]))
    if (past) {
      const text = past.instructions[REFUND_ITEMS.findIndex((item) => item.id === id)]
      if (text === undefined) throw new ApiClientError('Not found', 'AGENT_STORE_VERSION_NOT_FOUND', 404)
      return { findings: [], id, text } satisfies AgentStoreSubmissionItemDetail
    }
    return {
      findings: id === itemId(2) ? keptFindings() : [],
      id,
      text: ITEM_TEXT[id] ?? `The text of ${id}.`,
    } satisfies AgentStoreSubmissionItemDetail
  }
  const match = /^\/api\/v1\/agents\/agent-store\/review\/([^/]+)$/.exec(pathname)
  if (match?.[1]) return submission(decodeURIComponent(match[1]))
  return null
}

/** Writes of the review screens; undefined when the path is not one of them. */
export const answerReviewWrite = (method: string, path: string, body: unknown): unknown => {
  const match = /^\/api\/v1\/agents\/agent-store\/review\/([^/]+)\/decision$/.exec(path)
  if (method !== 'POST' || !match?.[1]) return undefined
  if (mood === 'refuse') {
    throw new ApiClientError('Already decided', 'AGENT_STORE_ALREADY_DECIDED', 409)
  }
  const decision = body as AgentStoreReviewDecisionBody
  state.decisions.push(decision)
  const entry = state.rows.find((candidate) => candidate.versionId === decodeURIComponent(match[1] ?? ''))
  if (entry) {
    entry.decision = decision.decision
    entry.decidedAt = '2026-10-05T12:00:00.000Z'
  }
  return { ok: true }
}
