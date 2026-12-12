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
 * and one of them in full. A decision moves its row from waiting to decided,
 * as the service would, so the queue the reviewer returns to is the new one.
 *
 * `?review=` is the server's mood: `empty` (nothing waiting), `error` (the
 * queue read fails), `forbidden` (the server refuses, whatever the session
 * says), `decided` (the opened submission was decided meanwhile), `refuse`
 * (the decision is refused: somebody else decided first).
 */

const params = new URLSearchParams(location.search)
const mood = params.get('review') ?? 'stocked'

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
    row(1, 'Refund Desk', { keptFindings: 1, number: 4 }),
    row(2, 'Lead Qualifier', {
      organizationName: 'Tailwind Traders', publisherName: 'Omar Haddad', role: 'Sales assistant',
    }),
    row(3, 'Release Notes Writer', { organizationName: 'Contoso', publisherName: 'Li Wei', role: '' }),
    row(4, 'Contract Reader', {
      decidedAt: '2026-10-04T11:00:00.000Z', decision: 'approve', organizationName: 'Contoso', publisherName: 'Li Wei',
    }),
    row(5, 'Price Watcher', {
      decidedAt: '2026-10-03T11:00:00.000Z', decision: 'reject',
      organizationName: 'Fabrikam', publisherName: 'Ana Souza',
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
  if (mood === 'error') throw new ApiClientError('Internal error', 'INTERNAL', 500)
  if (mood === 'forbidden') throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
  const waiting = state.rows.filter((entry) => entry.decision === null)
  const decided = state.rows.filter((entry) => entry.decision !== null)
  const submissions = status === 'decided' ? decided : waiting
  return { submissions, total: submissions.length, waiting: waiting.length }
}

const submission = (versionId: string): AgentStoreSubmissionDetail => {
  const entry = state.rows.find((candidate) => candidate.versionId === versionId)
  if (!entry || versionId !== SUBMISSION_ID) {
    throw new ApiClientError('Not found', 'AGENT_STORE_VERSION_NOT_FOUND', 404)
  }
  const waiting = entry.decision === null && mood !== 'decided'
  return {
    items: REFUND_ITEMS.map((item) => ({
      ...item,
      findings: item.id === itemId(2) ? keptFindings().map(({ rationale: _rationale, ...finding }) => finding) : [],
    })),
    // A preview: nobody has added it, it has no history, and nobody has read it yet.
    listing: refundDetail({
      checks: {
        checkedAt: '2026-10-01T08:55:00.000Z',
        kept: [{ detector: 'intent.override', itemId: itemId(2), itemTitle: 'personality.md' }],
        reviewedAt: null,
      },
      installCount: null,
      installs: [],
      // Not published yet: the version it would become, and no date.
      publishedAt: null,
      version: entry.number,
      versions: [],
    }),
    number: entry.number,
    organizationName: entry.organizationName,
    publisherName: entry.publisherName,
    status: waiting ? 'in_review' : 'published',
    submittedAt: entry.submittedAt,
    versionId,
  }
}

/** `GET`s of the review screens; null when the path is not one of them. */
export const answerReviewGet = (pathname: string, search: URLSearchParams): unknown => {
  if (pathname === '/api/v1/agents/agent-store/review') return queue(search.get('status') ?? 'waiting')
  const itemMatch = /^\/api\/v1\/agents\/agent-store\/review\/([^/]+)\/items\/([^/]+)$/.exec(pathname)
  if (itemMatch?.[2]) {
    const id = decodeURIComponent(itemMatch[2])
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
