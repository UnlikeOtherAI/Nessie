import assert from 'node:assert/strict'
import test from 'node:test'

import { importFindings } from '../src/facades/deeptest/review-hooks'
import type { FindingSummary } from '../src/lib/deep-test-model'
import { findingGroups, findingsShown, severityCounts } from '../src/lib/deep-test-triage'

const finding = (id: string, change: Partial<FindingSummary> = {}): FindingSummary => ({
  area: 'src/orders', confidence: 'confirmed', decision: 'new', id, ignored: null,
  rule: { key: 'state', title: 'States are explicit' }, severity: 'medium', ticket: null, title: `Finding ${id}`,
  track: 'architecture', where: `src/orders/${id}.ts:1`, ...change,
})
const FOUND: FindingSummary[] = [
  finding('low', { severity: 'low' }),
  finding('loose', { area: null, rule: null }),
  finding('worst', { area: 'src/pay', severity: 'critical' }),
  finding('ticketed', { decision: 'ticket', severity: 'high', ticket: { key: 'WEB-7', progress: 'todo' } }),
  finding('aside', { decision: 'ignored', ignored: { at: '2026-12-20T10:00:00.000Z', by: 'Alex Morgan' } }),
]
const ids = (found: readonly FindingSummary[]) => found.map(({ id }) => id)

test('each list holds one decision, worst first, and All holds everything', () => {
  assert.deepEqual(ids(findingsShown(FOUND, { list: 'new' })), ['worst', 'loose', 'low'])
  assert.deepEqual(ids(findingsShown(FOUND, { list: 'ticket' })), ['ticketed'])
  assert.deepEqual(ids(findingsShown(FOUND, { list: 'ignored' })), ['aside'])
  assert.equal(findingsShown(FOUND, { list: 'all' }).length, FOUND.length)
})

test('a search looks at the title, the place, the rule and the ticket, whatever the case', () => {
  for (const [search, expected] of [
    ['finding WORST', ['worst']], ['orders/low.ts', ['low']], ['web-7', ['ticketed']],
    ['states are', ['worst', 'ticketed', 'aside', 'low']], ['  ', ids(findingsShown(FOUND, { list: 'all' }))],
  ] as const) assert.deepEqual(ids(findingsShown(FOUND, { list: 'all', search })), expected, search)
  assert.deepEqual(ids(findingsShown(FOUND, { list: 'all', severity: 'high' })), ['ticketed'])
})

test('groups by severity come worst first, any other groups largest first', () => {
  assert.deepEqual(findingGroups(FOUND, 'severity').map(({ sample }) => sample.severity), ['critical', 'high', 'medium', 'low'])
  assert.deepEqual(findingGroups(FOUND, 'area').map(({ findings, sample }) => [sample.area, findings.length]),
    [['src/orders', 3], [null, 1], ['src/pay', 1]])
  assert.deepEqual(findingGroups(FOUND, 'none'), [])
  // A high security finding is not in the architecture's group, nor in its epic.
  assert.equal(findingGroups([finding('a'), finding('b', { track: 'security' })], 'severity').length, 2)
  assert.deepEqual(severityCounts(FOUND).map(({ count, severity }) => [severity, count]),
    [['critical', 1], ['high', 1], ['medium', 2], ['low', 1]])
})

const input = { epicTitles: {}, findingIds: ['a', 'b', 'c'], groupBy: 'severity' as const }
const epic = { key: 'WEB-1', taskId: 'epic-1', title: 'Architecture: High' }
const batch = (made: string[], remaining: number) => ({
  boardPath: '/projects/p/board', epics: [epic], remaining,
  tickets: made.map((findingId) => ({ findingId, key: `WEB-${findingId}`, taskId: `task-${findingId}` })),
})

test('an import repeats the same request until nothing is left, and counts an epic once', async () => {
  const answers = [batch(['a', 'b'], 1), batch(['c'], 0)]
  const sent: unknown[] = []
  const progress: number[] = []
  const done = await importFindings(async (body) => {
    sent.push(body)
    return answers.shift()
  }, { ...input, onProgress: (made) => { progress.push(made) } })
  assert.deepEqual(done, { boardPath: '/projects/p/board', epics: 1, tickets: 3 })
  assert.deepEqual(sent, [input, input])
  assert.deepEqual(progress, [2, 3])
})

test('an import that gets nowhere stops, and one of thousands goes in several requests', async () => {
  await assert.rejects(importFindings(async () => batch([], 3), input), /no progress/)
  const sizes: number[] = []
  await importFindings(async ({ findingIds }) => {
    sizes.push(findingIds.length)
    return batch([], 0)
  }, { ...input, findingIds: Array.from({ length: 4100 }, (_, index) => `f${index}`) })
  assert.deepEqual(sizes, [2000, 2000, 100])
})
