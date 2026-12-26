import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { ticketPullRequestLines } from '../src/run/pa-tools/ticket-pull-requests.js'

// An agent whose ticket waits for another ticket's merge reads that state from
// the other ticket, not from its coding session or the repository host.

type Row = { pullRequestUrl: string | null; lastPrState: string | null; prSeenAt: Date | null }

const linesOf = async (works: Row[], units: Row[] = []) => {
  const asked: unknown[] = []
  const rowsOf = (rows: Row[]) => ({
    findMany: async ({ where }: { where: unknown }) => { asked.push(where); return rows },
  })
  const prisma = { agentTicketWork: rowsOf(works), workUnit: rowsOf(units) }
  const lines = await ticketPullRequestLines(
    { prisma } as unknown as BuiltinToolRuntimeContext, { organizationId: 'org' }, 'ticket')
  return { asked, lines }
}
const pull = (number: number, lastPrState: string | null, seen: string | null): Row => ({
  pullRequestUrl: `https://example.test/pull/${number}`, lastPrState, prSeenAt: seen ? new Date(seen) : null,
})

test('a ticket names its pull requests with their state, the latest seen first', async () => {
  const { asked, lines } = await linesOf(
    [pull(4, 'CLOSED', '2026-12-25T10:00:00Z'), pull(7, 'MERGED', '2026-12-26T03:19:01Z')], [pull(9, null, null)])
  assert.deepEqual(lines, [
    'Pull requests:',
    '- https://example.test/pull/7 | merged, seen 2026-12-26T03:19Z',
    '- https://example.test/pull/4 | closed, seen 2026-12-25T10:00Z',
    '- https://example.test/pull/9 | state unknown',
  ])
  const scope = { organizationId: 'org', taskId: 'ticket' }
  assert.deepEqual(asked, [
    { ...scope, pullRequestUrl: { not: null } }, { pullRequestUrl: { not: null }, writers: { some: scope } },
  ], 'only this ticket\'s own work is read')
})

test('one pull request recorded twice keeps its latest state', async () => {
  const { lines } = await linesOf(
    [pull(7, 'OPEN', '2026-12-26T01:00:00Z')], [pull(7, 'MERGED', '2026-12-26T03:00:00Z')])
  assert.deepEqual(lines, ['Pull requests:', '- https://example.test/pull/7 | merged, seen 2026-12-26T03:00Z'])
})

test('a ticket without a linked pull request says so, and a long history is cut', async () => {
  assert.deepEqual((await linesOf([])).lines, ['Pull requests: none linked'])
  const { lines } = await linesOf([1, 2, 3, 4, 5, 6, 7].map((n) => pull(n, 'CLOSED', `2026-12-0${n}T00:00:00Z`)))
  assert.equal(lines.length, 7)
  assert.match(lines[1]!, /pull\/7 /)
  assert.equal(lines.at(-1), '- and 2 older')
})
