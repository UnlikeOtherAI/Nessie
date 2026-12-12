import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { computeNextCronRunAt, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { searchMessages } from '../../src/services/message-search.js'
import { queueTriggerRun } from '@nessie/worker'

export async function exerciseWeeklyProjection(app: FastifyInstance, prisma: PrismaClient, input: {
  userId: string; recipientId: string; organizationId: string; teamId: string; projectId: string; channelId: string
  agentId: string; humanAuthority: HumanAuthorityAdmission
}) {
  const { userId, organizationId, teamId, projectId, channelId, agentId } = input
  const searchAs = (readerId: string, query: string) => searchMessages(prisma, {
    userId: readerId, organizationId, teamId, query, channelId,
    sourceActor: AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: readerId, roles: ['member'] },
      tenant: { organizationId, teamId, projectId },
      actionContext: { requestId: randomUUID() },
    }),
  })
  await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'protected' } })
  const calendar = await prisma.nessieCalendar.create({ data: { name: '', ownerKind: 'person',
    ownerUserId: userId, createdByUserId: userId, organizationId, teamId } })
  const thread = await prisma.thread.create({ data: { channelId } })
  const config = { cron: '0 9 * * 3', timezone: 'Europe/London' }
  const created = await app.inject({ method: 'POST', url: `/api/v1/workflows/agents/${agentId}/triggers`,
    payload: { type: 'scheduled', visibility: 'private', name: 'Calendar count',
      targetThreadId: thread.id, config } })
  assert.equal(created.statusCode, 201, created.body)
  const id = created.json().data.id as string
  const url = `/api/v1/workflows/triggers/${id}/weekly-projection`
  const review = async () => {
    const response = await app.inject({ method: 'GET', url })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data
  }
  const change = (authorize: boolean, expectedScope: string) =>
    app.inject({ method: 'POST', url, payload: { authorize, expectedScope } })
  const proposal = await review()
  assert.equal(proposal.eligible, true)
  assert.equal(proposal.calendarId, calendar.id)
  assert.equal((await change(true, proposal.expectedScope)).statusCode, 200)
  assert.equal((await change(false, proposal.expectedScope)).statusCode, 409)
  const firstGrant = await review()
  await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'public' } })
  assert.equal((await review()).eligible, false)
  await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'protected' } })
  assert.equal((await review()).authorized, false)
  assert.equal((await change(true, firstGrant.expectedScope)).statusCode, 409)
  assert.equal((await change(true, (await review()).expectedScope)).statusCode, 200)
  const current = await review()
  assert.equal(current.authorized, true)
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })
  const fire = (at: Date) => queueTriggerRun(prisma, { humanAuthorityAdmission: input.humanAuthority,
    source: 'scheduler', dedupeKey: `scheduled:${id}:${at.toISOString()}`,
    payload: { triggerId: id, scheduledFor: at.toISOString() },
    trigger: { ...row, agentId, targetChannelId: channelId, targetThreadId: thread.id,
      agent: { agentKind: 'shared', organizationId, teamId, projectId } } })
  const consent = await prisma.weeklyProjectionGrant.findFirstOrThrow({ where: { triggerId: id, withdrawnAt: null } })
  const first = computeNextCronRunAt({ config, currentDate: consent.grantedAt })!
  assert.ok(first > consent.grantedAt)
  const past = computeNextCronRunAt({ config, currentDate: new Date(consent.grantedAt.getTime() - 14 * 86_400_000) })!
  assert.ok(past < consent.grantedAt)
  await fire(past)
  assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
  const second = computeNextCronRunAt({ config, currentDate: first })!
  const event = async (startsAt: Date) => prisma.nessieCalendarEvent.create({ data: { organizationId,
    teamId, calendarId: calendar.id, startsAt, endsAt: new Date(startsAt.getTime() + 60_000),
    title: randomUUID(), notes: randomUUID(), createdByUserId: userId } })
  await event(new Date(first.getTime() - 168 * 3600_000))
  await event(new Date(first.getTime() - 1))
  await event(new Date(second.getTime() - 1))
  const removed = await event(new Date(first.getTime() - 60_000))
  await prisma.nessieCalendarEvent.delete({ where: { id: removed.id } })
  await fire(first)
  await fire(second)
  assert.equal((await change(false, current.expectedScope)).statusCode, 200)
  await prisma.nessieCalendar.delete({ where: { id: calendar.id } })
  await fire(first)
  await fire(computeNextCronRunAt({ config, currentDate: second })!)
  const items = await prisma.message.findMany({ where: { threadId: thread.id }, orderBy: { createdAt: 'asc' },
    select: { id: true, metadata: true, content: true, basisScopes: { select: { scopeType: true, scopeId: true } } } })
  assert.deepEqual(items.map(item => item.content), ['2', '1'])
  for (const item of items) {
    assert.deepEqual(item.basisScopes, [])
    assert.deepEqual(item.metadata, {})
    const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: item.id } })
    assert.equal((receipt.result as { messageId?: string }).messageId, item.id)
    assert.ok((receipt.result as { projectionGrantId?: string }).projectionGrantId)
    const push = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `push:${item.id}` } })
    assert.equal((push.payload as { contentSnippet: string }).contentSnippet, item.content)
    assert.deepEqual(new Set((push.payload as { recipientUserIds: string[] }).recipientUserIds),
      new Set([userId, input.recipientId]))
    const hits = await searchAs(input.recipientId, item.content)
    assert.ok(hits.some(hit => hit.id === item.id && hit.snippet === item.content))
  }
  await prisma.channelMember.delete({ where: { channelId_userId: { channelId, userId: input.recipientId } } })
  assert.deepEqual(await searchAs(input.recipientId, '2'), [])
  assert.ok((await searchAs(userId, '2')).some(hit => hit.id === items[0]?.id))
  assert.equal(await prisma.run.count({ where: { triggerId: id } }), 0)
  await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: items.flatMap(({ id: messageId }) =>
    [`scheduled-message:${messageId}`, `push:${messageId}`]) } } })
}
