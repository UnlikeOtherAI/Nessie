import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'
import { readOriginalMcpExecution, type OriginalMcpExecution } from '@nessie/runtime'

import { notificationWorkerFixture } from '../../../worker/test/helpers/notification-worker-fixture.js'
import { isMcpRegistryRowExposed, loadMcpRunScopeContext } from '../src/mcp-tool-access.js'

test('an actual public-channel execution retains its canonical MCP scope without membership mirrors', async () => {
  const f = await notificationWorkerFixture()
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  try {
    const source = await f.runAs(f.recipient, async () => {
      const agent = await f.db.agent.create({ data: { ...own, name: 'Public-channel MCP execution',
        agentKind: 'shared', visibility: 'team', ownerUserId: f.recipient.userId } })
      const channel = await f.db.channel.create({ data: { ...own, projectId: f.project.id,
        label: 'Public MCP scope', slug: randomUUID(), type: 'standard', visibility: 'public' } })
      await f.db.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
      const thread = await f.db.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
      const message = await f.db.message.create({ data: { threadId: thread.id,
        userId: f.recipient.userId, role: 'user', content: 'Use the original public-channel connector.' } })
      const trigger = await f.db.agentTrigger.create({ data: { agentId: agent.id, type: 'manual',
        config: { authorUserId: f.recipient.userId },
        targetChannelId: channel.id, targetThreadId: thread.id, scopeProjectId: f.project.id } })
      const run = await f.db.run.create({ data: { agentId: agent.id, threadId: thread.id,
        triggerId: trigger.id, principalUserId: f.recipient.userId, status: 'running', executorToken: randomUUID() } })
      const task = await f.db.task.create({ data: { ...own, runId: run.id,
        agentId: agent.id, projectId: f.project.id } })
      return { agent, channel, thread, message, run, task }
    })
    await f.fixture.projectMember.deleteMany({
      where: { projectId: f.project.id, userId: f.recipient.userId },
    })
    f.setRecipientRole('member')
    const payload = RunExecuteJobPayloadSchema.strict().parse({
      actorContext: { actor: { actorType: 'user', actorId: f.recipient.userId, roles: ['owner'] },
        tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: f.project.id },
        actionContext: { requestId: randomUUID() } },
      agentId: source.agent.id, messageId: source.message.id, runId: source.run.id,
      taskId: source.task.id, threadId: source.thread.id,
    })
    await f.runConfiguredExecutionAs(f.recipient, payload, async () => {
      assert.equal(await f.db.channelMember.count({ where: { channelId: source.channel.id,
        userId: f.recipient.userId } }), 0)
      assert.equal(await f.db.projectMember.count({
        where: { projectId: f.project.id, userId: f.recipient.userId },
      }), 0)
      const execution = await readOriginalMcpExecution()
      const context = { agentKind: 'shared' as const, channelId: source.channel.id }
      const scope = await loadMcpRunScopeContext(f.prisma, payload.actorContext, context, execution)
      assert.deepEqual(scope.accessibleTeamIds, [own.teamId])
      assert.ok(scope.accessibleChannelIds?.includes(source.channel.id))
      assert.ok(scope.accessibleProjectIds?.includes(f.project.id))
      for (const [scopeType, scopeId] of [['team', own.teamId], ['channel', source.channel.id],
        ['project', f.project.id]] as const) {
        assert.equal(isMcpRegistryRowExposed(null, 'own-tool', { scopeType, scopeId },
          scope, {}, [], source.agent.id, 'own-fingerprint'), true)
      }
      assert.equal(isMcpRegistryRowExposed(null, 'sibling-tool',
        { scopeType: 'team', scopeId: f.teams[1]!.id }, scope, {}, [], source.agent.id, 'sibling-fingerprint'), false)
      await assert.rejects(loadMcpRunScopeContext(f.prisma, payload.actorContext, context,
        { ...execution } as OriginalMcpExecution), TeamScopeError)
      await f.fixture.project.update({ where: { id: f.project.id }, data: { visibility: 'protected' } })
      await assert.rejects(loadMcpRunScopeContext(f.prisma, payload.actorContext, context, execution), TeamScopeError)
    })
  } finally {
    await f.fixture.task.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.run.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.agentTrigger.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.message.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.thread.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.channel.deleteMany({ where: { organizationId: own.organizationId } })
    await f.fixture.agent.deleteMany({ where: { organizationId: own.organizationId } })
    await f.close()
  }
})
