import assert from 'node:assert/strict'
import test from 'node:test'
import { siteAgentCapabilitiesFit } from '@nessie/site-agent-browser'

import { reviewPageTools } from '../src/components/features/deep-test/useReviewPageTools'
import type { FindingSummary } from '../src/lib/deep-test-model'

const finding = (id: string, change: Partial<FindingSummary> = {}): FindingSummary => ({
  area: 'src/orders', confidence: 'confirmed', decision: 'new', id, ignored: null, rule: null, severity: 'medium',
  ticket: null, title: `Finding ${id}`, track: 'architecture', where: `src/orders/${id}.ts:1`, ...change,
})
const MANY = Array.from({ length: 45 }, (_, index) => finding(`n${index}`, index === 44 ? { severity: 'critical' } : {}))
const FOUND = [...MANY, finding('ticketed', { decision: 'ticket' }),
  finding('aside', { decision: 'ignored', ignored: { at: '2026-12-20T10:00:00.000Z', by: 'Alex Morgan' } })]

const page = (mayDecide = true) => {
  const calls: unknown[][] = []
  const names = (list: readonly FindingSummary[]) => list.map(({ id }) => id)
  const tools = reviewPageTools({
    ...(mayDecide ? { decisions: {
      onCreateTickets: (list) => calls.push(['tickets', names(list)]),
      onIgnore: (list, ignored) => calls.push(['ignore', names(list), ignored]),
    } } : {}),
    findings: FOUND, onOpenFinding: (id) => calls.push(['open', id]), review: null,
  })
  const run = (name: string, input: Record<string, unknown> = {}) =>
    tools.find((tool) => tool.name === name)!.execute(input, {} as never) as Record<string, unknown>
  return { calls, run, tools }
}

test('a program reads every undecided finding, worst first and a page at a time', () => {
  const { run } = page()
  const first = run('code_review_findings_read')
  assert.equal(first.total, 45)
  assert.equal((first.findings as FindingSummary[])[0]!.id, 'n44')
  assert.equal(first.nextOffset, 40)
  const last = run('code_review_findings_read', { offset: 40 })
  assert.equal((last.findings as FindingSummary[]).length, 5)
  assert.equal(last.nextOffset, null)
  assert.equal(run('code_review_findings_read', { list: 'all', severity: 'critical' }).total, 1)
})

test('a decision goes through the page’s own handler, and only for findings that can still take it', () => {
  const { calls, run } = page()
  run('code_review_findings_ignore', { findingIds: ['n1', 'n2'], ignored: true })
  run('code_review_findings_ignore', { findingIds: ['aside'], ignored: false })
  run('code_review_tickets_open', { findingIds: ['n3'] })
  run('code_review_finding_open', { findingId: 'ticketed' })
  assert.deepEqual(calls, [['ignore', ['n1', 'n2'], true], ['ignore', ['aside'], false], ['tickets', ['n3']], ['open', 'ticketed']])
  for (const [name, input] of [
    ['code_review_findings_ignore', { findingIds: ['n1', 'ticketed'], ignored: true }],
    ['code_review_tickets_open', { findingIds: ['aside'] }], ['code_review_finding_open', { findingId: 'unknown' }],
  ] as const) assert.equal(run(name, input).status, 'failed', name)
  assert.equal(calls.length, 4)
})

test('a reader who may not decide is offered no decisions, and the tools fit the page’s index', () => {
  assert.deepEqual(page(false).tools.map(({ name }) => name), ['code_review_findings_read', 'code_review_finding_open'])
  assert.equal(siteAgentCapabilitiesFit(page().tools), 'ready')
})
