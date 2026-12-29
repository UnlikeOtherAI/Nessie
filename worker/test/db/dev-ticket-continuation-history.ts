import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { Prisma } from '@prisma/client'
import { ticketTimeline } from '@nessie/mcp-manage'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerContinuationHistoryTest(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('repairs exact reviewer references behind an old continuation gap without changing visibility', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId: writerId, remote } = f
    const anchor = remote.latest!
    const missed = randomUUID()
    const current = randomUUID()
    const where = { id: writerId }
    const at = new Date().toISOString()
    remote.latest = current
    remote.priorChild = true
    remote.childOrigin = missed
    await prisma.devTicketWriter.update({ where, data: { lastRunId: current } })
    await prisma.devTicketTurn.create({ data: { writerId, requestKey: randomUUID(), runId: current,
      receipt: { continued: true }, digest: 'b'.repeat(64) } })
    const turns = () => prisma.devTicketTurn.findMany({ where: { writerId }, orderBy: { requestKey: 'asc' } })
    const original = await turns()
    const wakes = await f.wakes()
    const count = () => prisma.devTicketSessionHistory.count({ where: { writerId, role: 'child' } })
    const link = () => prisma.devThreadLink.findUniqueOrThrow({ where })

    for (const scenario of ['person', 'position', 'ordinal', 'node', 'other origin', 'verified']) {
      remote.childOrigin = scenario === 'other origin' ? current : missed
      remote.historyPage = (threadId, args) => {
        const runs = [current, missed, anchor].map((runId, i) => ({
          runId, ordinal: 11 - i + Number(scenario === 'ordinal' && i === 1),
          providerInstanceId: 'codex', model: 'fixture', startedAt: at, status: i === 0 ? 'running' : 'completed',
        }))
        const older = args.beforePosition === 8
        const events = older ? [[anchor, 'checkpoint'], [missed, 'notification'],
          [missed, 'subagent'], [missed, 'checkpoint']] : [[current, 'notification'],
          [current, scenario === 'person' ? 'user_message' : 'command_execution']]
        const items = events.map(([runId, type], i) => ({
          runId, type, position: (older ? 4 : 8) + i, sourceThreadId: threadId,
          visibility: scenario === 'position' && older && i === 1 ? 'inherited' : 'local',
          itemId: type === 'subagent' ? 'turn-item:delegated-task:command%3Afixture' : String(i),
          subagentId: type === 'subagent' ? 'node:delegated-task:command%3A'
            + (scenario === 'node' ? 'other' : 'fixture') : null,
          status: 'completed', title: null, text: 'never disclosed', textTruncated: false, updatedAt: at,
        }))
        if (args.afterPosition !== undefined) return { items: [], nextPosition: null, recentRuns: runs }
        return { items, recentRuns: runs, nextPosition: older ? 7 : 9,
          earlierPosition: older ? null : 8, hasMore: older }
      }
      await prisma.devThreadLink.update({ where, data: { pollPosition: 9, ticketHistoryScan: Prisma.DbNull } })
      await f.check()
      const checkpoint = (await link()).ticketHistoryScan as { cursor: number } | null
      if (checkpoint?.cursor === 1) {
        await prisma.devThreadLink.update({ where, data: { ticketHistoryScan: { ...checkpoint, due: 0 } } })
        await f.check()
      }
      assert.equal(await count(), Number(scenario === 'verified'), scenario)
    }
    await f.check()
    assert.equal(await count(), 1)
    assert.equal(await f.wakes(), wakes)
    assert.deepEqual(await turns(), original)
    assert.equal(f.calls.some(c => c.name === 't3_thread_read'
      && c.args.threadId === 'thread:delegated-task:command%3Afixture'), false)
    const binding = await link()
    const { client } = await f.connect()
    const raw = await client.read(binding.threadId!, { limit: 100, beforePosition: Number.MAX_SAFE_INTEGER })
    const view = await ticketTimeline(prisma, binding, raw)
    assert.equal(view.activeTurnVisible, false)
    assert.deepEqual(view.items.map(i => i.runId), [anchor])
  })
}
