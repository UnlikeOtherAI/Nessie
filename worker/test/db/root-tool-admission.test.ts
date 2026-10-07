import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { initialGoalBudget } from '@nessie/team-admin'
import { runDatabaseTest } from './support.js'
import { runRootBudgetedTool } from '../../src/run/execute/root-tool-admission.js'

runDatabaseTest('tool active time is settled once, replay cannot execute and abort retains liability', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  try {
    const org = await prisma.organization.create({ data: { name: `tool-time-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'time' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'time' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'time', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'time' } })
    const root = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'completed', goalBudgetState: initialGoalBudget() } })
    const input = { rootRunId: root.id, runId: root.id, toolCallId: 'measured', activeMs: 1000 }
    const reservations = async () => (await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).goalBudgetState as unknown as {
      reservations: Array<{ state: string; activeMs: number; toolCalls: number }>
    }
    const value = await runRootBudgetedTool(prisma, input, async (_signal, expiry) => {
      assert(expiry && expiry.getTime() > Date.now())
      await new Promise(resolve => setTimeout(resolve, 5))
      return 'known'
    })
    assert.equal(value, 'known')
    let state = await reservations()
    assert.equal(state.reservations[0]?.state, 'confirmed')
    assert(Number(state.reservations[0]?.activeMs) >= 1)
    await assert.rejects(runRootBudgetedTool(prisma, input, () => {
      assert.fail('reservation identity is not a cached effect receipt')
    }), /replay requires/)
    await runRootBudgetedTool(prisma, { ...input, toolCallId: 'outer', orchestration: true }, () => Promise.resolve('nested'))
    state = await reservations()
    assert.equal(state.reservations[1]?.activeMs, 0, 'nested work is charged at its actual boundary')
    await assert.rejects(runRootBudgetedTool(prisma, { ...input, toolCallId: 'timeout', activeMs: 5 }, signal =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))), /limit reached/)
    state = await reservations()
    assert.equal(state.reservations[2]?.state, 'unknown')
    await assert.rejects(runRootBudgetedTool(prisma, { ...input, toolCallId: 'after-unknown' }, () => {
      assert.fail('unknown liability must block spending')
    }), /reconciled/)
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})
