import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { canReadMailboxMessage } from '../src/services/mailbox-read-access.js'
import { createMailboxMessage, listMailboxMessages } from '../src/services/mailbox.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('queue history preserves source, team and agent privacy for organisation owners', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    actionContext: { requestId: suffix },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
  }
  const source = await prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'standard', visibility: 'private', label: 'Source', slug: `source-${suffix.slice(0, 8)}`,
  } })
  await prisma.channelMember.create({ data: { channelId: source.id, userId: fixture.insiderId } })
  const sourceThread = await prisma.thread.create({ data: { channelId: source.id } })
  const create = (extra: Record<string, unknown> = {}) => prisma.agentMailboxMessage.create({ data: {
    organizationId: fixture.organizationId, fromAgentId: fixture.agentId, toAgentId: fixture.agentId,
    threadId: fixture.threadId, channelId: fixture.channelId, body: `canary-${suffix}`, ...extra,
  } })
  const readable = await create()
  const privateRoom = await create({ threadId: sourceThread.id, channelId: source.id })
  const restricted = await create({
    basis: [{ scopeType: 'channel', scopeId: source.id }],
    disclosureSources: [{ sourceChannelId: source.id, sourceAuthorUserId: fixture.insiderId }],
  })
  const unbound = await create({ threadId: null, channelId: null })
  const malformed = await create({ basis: [{ unexpected: true }] })
  assert.equal(await canReadMailboxMessage(prisma, actor, readable.id), true)
  for (const record of [privateRoom, restricted, unbound, malformed]) {
    assert.equal(await canReadMailboxMessage(prisma, actor, record.id), false)
  }
  const visible = await listMailboxMessages(prisma, fixture.organizationId, { actor })
  assert.deepEqual(visible.map((row) => row.id), [readable.id])
  assert.equal(await canReadMailboxMessage(prisma, {
    ...actor, tenant: { ...actor.tenant, teamId: randomUUID() },
  }, readable.id), false)
  await assert.rejects(createMailboxMessage(prisma, actor, {
    body: 'Retained note', threadId: sourceThread.id,
  }), /Mailbox thread not found/)
  const created = await createMailboxMessage(prisma, actor, {
    body: 'Retained note', threadId: fixture.threadId,
  })
  assert.equal(created.channelId, fixture.channelId)

  const input = { body: 'Start work', toAgentId: fixture.agentId, threadId: fixture.threadId,
    correlationId: randomUUID() }
  const [dispatch, replay] = await Promise.all([
    createMailboxMessage(prisma, actor, input), createMailboxMessage(prisma, actor, input),
  ])
  assert.equal(replay.id, dispatch.id)
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: fixture.channelId } })
  const otherSender = { ...actor, actor: { ...actor.actor, actorId: fixture.insiderId, roles: ['member'] } }
  await assert.rejects(createMailboxMessage(prisma, otherSender, input), { code: 'MAILBOX_CORRELATION_CONFLICT' })
  const mail = await prisma.agentMailboxMessage.findUniqueOrThrow({
    where: { id: dispatch.id }, include: { triggerDelivery: { include: { trigger: true } } },
  })
  assert.equal(mail.triggerDelivery?.trigger.agentId, fixture.agentId)
  assert.deepEqual(mail.triggerDelivery?.payload, {
    kind: 'mailbox_dispatch', subjectId: dispatch.id, actorId: fixture.outsiderId,
    organizationId: fixture.organizationId, teamId: fixture.teamId,
    channelId: fixture.channelId, threadId: fixture.threadId,
  })
  assert.equal(await prisma.agentTriggerDelivery.count({
    where: { source: 'explicit_human_start', trigger: { agentId: fixture.agentId } },
  }), 1)
  await assert.rejects(createMailboxMessage(prisma, {
    ...actor, actor: { actorId: fixture.agentId, actorType: 'agent' },
  }, input), { code: 'MAILBOX_HUMAN_REQUIRED' })

  await prisma.agent.update({
    where: { id: fixture.agentId }, data: { visibility: 'private', ownerUserId: fixture.insiderId },
  })
  assert.equal(await canReadMailboxMessage(prisma, actor, readable.id), false)
})
