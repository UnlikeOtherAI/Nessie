import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { runAgentSpecialistStatusTool } from '../../src/run/delegation/tools.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('a fresh coordinator turn finds its requester’s unfinished work without another requester’s jobs', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Researcher')
    const own = await f.delegate(target.id)
    const other = await f.delegate(target.id)
    const delivered = await f.delegate(target.id)
    await prisma.agentDelegation.update({ where: { id: other.id }, data: { requestingUserId: f.team.memberId } })
    await prisma.agentDelegation.update({ where: { id: delivered.id }, data: {
      status: 'completed', deliveredAt: new Date(),
    } })
    await prisma.agentDelegation.update({ where: { id: own.id }, data: {
      status: 'completed', resultText: 'A result still waiting for coordinator delivery.',
      resultDisclosureBasis: [{ scopeType: 'agent', scopeId: target.id }], resultPrivateSources: [],
    } })
    const next = await prisma.run.create({ data: {
      agentId: f.team.agentId, threadId: f.team.threadId, status: 'running',
    } })
    const sink = createConsumedSourceSink()
    const fresh = { ...f.context, run: { ...f.context.run, id: next.id }, consumedSources: sink }
    const status = await runAgentSpecialistStatusTool(fresh, {})
    assert(status.outputPreview.includes(own.id))
    assert(status.outputPreview.includes('A result still waiting'))
    assert(!status.outputPreview.includes(other.id))
    assert(!status.outputPreview.includes(delivered.id))
    assert(sink.list().some((scope) => scope.scopeId === target.id))
    const excluded = await runAgentSpecialistStatusTool(fresh, { invocationId: other.id })
    assert(!excluded.outputPreview.includes(other.id))
    await prisma.agent.update({ where: { id: target.id }, data: { ownerUserId: f.team.memberId } })
    await assert.rejects(runAgentSpecialistStatusTool(fresh, { invocationId: own.id }))
  } finally { await f.cleanup(); await prisma.$disconnect() }
})
