import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, WsEventSchema, type WsScope } from '@nessie/schemas'
import { runMessageDeleteTool, runMessageEditTool, type MessageWriteContext } from '../../src/run/pa-tools/agent-messages.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('message tools announce committed target ids and refuse another team even for the same author', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  t.after(async () => {
    await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: `perf08-tools-${randomUUID()}` } })
  await prisma.user.create({ data: { id: userId, email: `perf08-${randomUUID()}@example.test`, displayName: 'Local fixture author' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  const projects = await Promise.all(['Selected', 'Independent'].map((name) => prisma.project.create({
    data: { name, organizationId },
  })))
  const teams = await Promise.all(projects.map((project) => prisma.team.create({
    data: { name: project.name, projectId: project.id },
  })))
  await Promise.all(projects.map((project, index) => prisma.project.update({
    where: { id: project.id }, data: { teamId: teams[index]!.id },
  })))
  const agent = await prisma.agent.create({ data: { name: 'Tool author', organizationId, teamId: teams[0]!.id } })
  const channels = await Promise.all([0, 0, 1].map((index) => prisma.channel.create({ data: {
    label: 'Target room', slug: `perf08-${randomUUID()}`, organizationId, teamId: teams[index]!.id,
    projectId: projects[index]!.id, visibility: 'private', members: { create: { userId } },
  } })))
  const threads = await Promise.all(channels.map((channel) =>
    prisma.thread.create({ data: { channelId: channel.id } })))
  const messages = await Promise.all(threads.slice(1).map((thread) => prisma.message.create({ data: {
    threadId: thread.id, agentId: agent.id, onBehalfOfUserId: userId, role: 'assistant', content: 'Original canary',
  } })))
  const events: Array<{ scopes: WsScope[]; event: ReturnType<typeof WsEventSchema.parse> }> = []
  const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId, teamId: teams[0]!.id },
      actionContext: { requestId: randomUUID(), effectiveUserId: userId },
  })
  const context: MessageWriteContext = {
    agentId: agent.id, prisma, actorContext,
    channel: { id: channels[0]!.id, organizationId: actorContext.tenant.organizationId, owningTeamId: teams[0]!.id },
    run: { principalUserId: userId },
    realtimeTransport: { publishWs: async (scopes, input) => {
      const event = WsEventSchema.parse({ type: 'event', ...input, ts: new Date().toISOString() })
      assert.ok(event.event === 'message.updated' || event.event === 'message.deleted')
      const committed = await prisma.message.findUniqueOrThrow({ where: { id: event.data.messageId } })
      if (event.event === 'message.updated') assert.equal(committed.content, 'Committed restricted canary')
      else { assert.equal(committed.content, ''); assert.ok(committed.deletedAt) }
      events.push({ scopes, event })
      return event
    } },
  }
  // A basis is persisted in the same edit transaction; the event exposes none of it.
  await prisma.messageBasisScope.create({ data: { messageId: messages[0]!.id, organizationId,
    scopeType: 'user', scopeId: userId } })
  await runMessageEditTool(context, { messageId: messages[0]!.id, content: 'Committed restricted canary' })
  await runMessageDeleteTool(context, { messageId: messages[0]!.id })
  assert.equal(events.length, 2)
  for (const { scopes, event } of events) {
    assert.ok(event.event === 'message.updated' || event.event === 'message.deleted')
    assert.deepEqual(scopes, [{ kind: 'organization', organizationId }, { kind: 'channel', channelId: channels[1]!.id }])
    assert.equal(event.data.threadId, threads[1]!.id)
    assert.equal(JSON.stringify(event).includes('canary'), false)
  }
  for (const operation of [
    () => runMessageEditTool(context, { messageId: messages[1]!.id, content: 'Forbidden cross-team write' }),
    () => runMessageDeleteTool(context, { messageId: messages[1]!.id }),
  ]) await assert.rejects(operation(), /Message not found or not authored/)
  assert.equal(events.length, 2, 'denied writes publish nothing')
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: messages[1]!.id } })).content, 'Original canary')
})
