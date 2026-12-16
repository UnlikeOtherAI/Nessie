import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { conversationReturn } from '../../src/run/delegation/conversation-return.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { completeRunExecution } from '../../src/run/execute/completion.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { researchFixture } from './research-return-fixture.js'
import { runDatabaseTest } from './support.js'

for (const room of ['PA presence', 'PA principal', 'dashboard', 'client_channel', 'agent_email',
  'email conversation', 'private UOA agent']) {
  runDatabaseTest(room + ' posts the legacy delegation reply in the originating thread', async t => {
    const { prisma, f, userId, organizationId, projectId, channelId, agentId, teamId, threadId, seeded,
      cleanup, root, child, authority, assignment } = await researchFixture(false, room === 'private UOA agent')
    t.after(cleanup)
    if (room === 'PA presence' || room === 'PA principal') {
      if (room === 'PA presence') {
        await prisma.agent.update({ where: { id: agentId }, data: {
          agentKind: 'personal_assistant', ownerUserId: null, systemManaged: true,
          delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
        } })
        await prisma.agentBinding.create({ data: { agentId, channelId, principalUserId: userId } })
      }
      await prisma.run.update({ where: { id: root.id }, data: { principalUserId: userId } })
      await prisma.message.update({ where: { id: seeded.messageId }, data: { userId: f.team.memberId } })
    } else if (room === 'dashboard') {
      const dashboard = await prisma.dashboard.create({ data: {
        organizationId, projectId, title: 'Plans', createdByType: 'user', createdBy: userId,
      } })
      await prisma.channel.update({ where: { id: channelId }, data: { dashboardId: dashboard.id } })
    } else if (room === 'email conversation') {
      const mailbox = await prisma.agentMailbox.create({ data: { organizationId, teamId, channelId, agentId,
        address: randomUUID() + '@example.test' } })
      await prisma.emailConversation.create({ data: {
        organizationId, mailboxId: mailbox.id, threadId, subject: 'Plans', lastMessageAt: new Date(),
      } })
    } else if (room === 'private UOA agent') {
      await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'private' } })
    } else if (room === 'agent_email' || room === 'client_channel') {
      await prisma.channel.update({ where: { id: channelId }, data: {
        systemChannelType: room, ...(room === 'client_channel' ? { projectId: null } : {}),
      } })
    }
    assert.equal(await conversationReturn(prisma, assignment), null)
    await sweepAgentDelegations(prisma, 32, authority?.admission)
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `specialist-return:${root.id}` } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const context = await loadRunContext(prisma, payload)
    assert(context && !context.conversationReturn)
    context.consumedSources = child.consumedSources!
    const responseText = 'The reply for ' + room
    await withRunExecutorFence(payload.runId, async () => {
      assert((await claimRunForExecution(prisma, payload.runId)).claimed)
      await completeRunExecution({ prisma, modelClient: { embeddingModel: 'fixture' } } as ExecutionDependencies,
        payload, context,
        { planId: randomUUID(), rootStepId: randomUUID() },
        { invocations: [], iterations: 1, memories: [], responseText, toolCallsUsed: 0 })
    })
    const messages = await prisma.message.findMany({ where: { threadId } })
    const posted = messages.filter(row => row.content === responseText && row.role !== 'system')
    assert.equal(posted.length, 1, JSON.stringify(messages.map(row => [row.role, row.clientMessageId])))
    assert.notEqual(posted[0]!.id, root.id)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:reply:${root.id}` } }), 0)
  })
}
