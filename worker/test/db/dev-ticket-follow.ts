import assert from 'node:assert/strict'
import { DevT3Client } from '@nessie/mcp-manage'
import { checkDevThreadRequest } from '../../src/control/dev-thread-requests.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import type { seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

type Item = [runId: string, type: string, text: string]

/** A session goes on without Nessie: it wakes by itself, and a person writes to it in T3 Code. */
export async function checkFollowedSession(seed: Awaited<ReturnType<typeof seedTicketWork>>,
  ctx: ReturnType<typeof ticketWorkToolContext>, input: {
    id: string; branch: string; credentialDigest: string; routes: WorkspaceReader
  }) {
  const { prisma } = ctx
  const { id, branch, credentialDigest, routes } = input
  const before = (await readWriter(prisma, id))!
  const items: Item[] = [[before.lastRunId!, 'command_execution', 'built it']]
  const client = new DevT3Client(async (tool, args) => {
    const at = new Date().toISOString()
    const latestRunId = items.at(-1)![0]
    if (tool === 't3_thread_wait') return { isError: false, content: [], structuredContent: {
      threadId: 'remote-thread', runId: latestRunId, status: 'completed', timedOut: false } }
    assert.equal(tool, 't3_thread_read')
    const after = typeof args.afterPosition === 'number' ? args.afterPosition : -1
    return { isError: false, content: [], structuredContent: {
      thread: { threadId: 'remote-thread', projectId: 'demo', title: 'Fixture', archived: false, settled: false,
        branch, worktreePath: '/fixture/isolated', latestRunId, activeRunId: null, status: 'completed',
        pendingRequestCount: 0, providerInstanceId: 'codex', model: 'fixture', updatedAt: at },
      recentRuns: [...new Set(items.map(([runId]) => runId))].reverse().map(runId => ({ runId, startedAt: at,
        status: 'completed', providerInstanceId: 'codex', model: 'fixture' })),
      items: items.map(([runId, type, text], position) => ({ itemId: String(position), runId, position, type, text,
        sourceThreadId: 'remote-thread', visibility: 'local', status: 'completed', title: null, textTruncated: false,
        updatedAt: at })).filter(item => item.position > after),
      nextPosition: items.length - 1, hasMore: false } }
  }, async () => {})
  const connect = async () => ({ client, credentialDigest })
  const read = async () => {
    const log = await runDevThread('dev_thread_read', { sessionId: id }, ctx, connect, routes)
    assert.ok('entries' in log && Array.isArray(log.entries))
    return { text: log.entries.map(entry => entry.text).join('|'), notice: 'notice' in log ? String(log.notice) : null }
  }
  const lastRun = async () => (await readWriter(prisma, id))?.lastRunId

  // A finished background command starts the next turn. It is the same work, so the ticket sees it.
  items.push(['woke', 'notification', '1 command finished'], ['woke', 'command_execution', 'tested it'])
  const woken = await read()
  assert.match(woken.text, /built it\|.*tested it/)
  assert.equal(woken.notice, null)
  assert.equal(await lastRun(), 'woke')
  assert.equal(await prisma.devTicketTurn.count({ where: { writerId: id, runId: 'woke' } }), 1)
  await runDevThread('dev_thread_wait', { sessionId: id, timeoutMs: 1 }, ctx, connect, routes)

  // The sweep follows as well, and says that the turn ended.
  items.push(['woke-again', 'notification', '1 command finished'], ['woke-again', 'command_execution', 'reviewed it'])
  let ended = 0
  const seam: TicketWorkSeam = {
    startTicketWork: async () => { throw new Error('Must never start work') },
    wakeTicketWork: async (_tx, wake) => {
      assert.match(JSON.stringify(wake.event), /T3 Code ended a turn/)
      ended++
      return { outcome: 'woken', workId: wake.workId }
    },
  }
  const { environmentId } = await prisma.devThreadLink.findUniqueOrThrow({ where: { id } })
  const { instanceId } = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
  const sweep = () => checkDevThreadRequest(prisma, { id, workId: before.workId, triggerId: seed.triggerId,
    instanceId: instanceId! }, { resolve: async () => null }, seam, connect, routes)
  await sweep()
  await sweep()
  assert.equal(ended, 1)
  assert.equal(await lastRun(), 'woke-again')

  // A person's own message, and what follows from it, stay in T3 Code. The session stays in the ticket's hands.
  items.push(['typed', 'user_message', 'private words'], ['typed', 'command_execution', 'private work'])
  const typed = await read()
  assert.doesNotMatch(typed.text, /private/)
  assert.match(typed.notice ?? '', /Somebody wrote to this session/)
  assert.equal(await lastRun(), 'typed')
  items.push(['typed-on', 'notification', '1 command finished'], ['typed-on', 'command_execution', 'more private work'])
  const carriedOn = await read()
  assert.doesNotMatch(carriedOn.text, /private/)
  assert.match(carriedOn.notice ?? '', /Somebody wrote to this session/)
  assert.equal(await lastRun(), 'typed-on')
}
