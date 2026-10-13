import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerTriggerRoutes } from '../src/routes/triggers.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'

/**
 * The Personal Assistant holds triggers, and each is its author's own
 * (docs/standards/personal-assistant-tools.md → "The Personal Assistant's own
 * triggers"), through the Triggers routes over a real database:
 *
 * - an owner lists and creates triggers on the PA from its conversation's
 *   Triggers tab, and every one carries the author's launch identity, whatever
 *   its type, because every fire acts as them;
 * - it posts only into the author's own PA conversation, and holds no
 *   ticket or document trigger;
 * - another owner neither lists, reads, changes nor removes it, here or on
 *   the organisation's Automations list: they would be steering somebody
 *   else's assistant as that person;
 * - its author, in another team, neither lists nor reaches it, and cannot aim
 *   a new one at the first team's conversation: a trigger is in the team of the
 *   conversation it posts into (docs/standards/team-model.md → "The team is the
 *   data boundary").
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Reply = { data: unknown; error?: { code: string; field?: string } }

runDatabaseTest('the Personal Assistant holds triggers, each its author\'s own', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `pa-triggers-${suffix}` } })
  const organizationId = organization.id
  const [ondrej, colleague] = await Promise.all(['Ondrej', 'Colleague'].map((displayName) => prisma.user.create({
    data: { displayName, email: `${displayName.toLowerCase()}-${suffix}@example.test` },
  })))
  const users = [ondrej!, colleague!]
  await prisma.organizationMember.createMany({
    data: users.map((user) => ({ organizationId, role: 'owner' as const, userId: user.id })),
  })
  const project = await prisma.project.create({ data: { name: 'Nessie', organizationId } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: users.map((user) => ({ teamId: team.id, userId: user.id })) })
  const otherProject = await prisma.project.create({ data: { name: 'Other team', organizationId } })
  const otherTeam = await prisma.team.create({ data: { name: `other-team-${suffix}`, projectId: otherProject.id } })
  await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: ondrej!.id } })
  const ondrejPa = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId, teamId: team.id, userId: ondrej!.id,
  })
  const colleaguePa = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId, teamId: team.id, userId: colleague!.id,
  })
  assert.equal(ondrejPa.agentId, colleaguePa.agentId, 'one Personal Assistant serves the organisation')
  const paId = ondrejPa.agentId
  t.after(async () => {
    await prisma.agentTrigger.deleteMany({ where: { agentId: paId } })
    await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })

  let actorId = ondrej!.id
  let teamId = team.id
  const helpers = createRequestHelpers(prisma)
  const deps = {
    config: { api: { rateLimit: {} } },
    isTriggerAccessibleToActor: helpers.isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor: helpers.isTriggerTargetWritableByActor,
    resolveAgentTriggerHolder: helpers.resolveAgentTriggerHolder,
    prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    requireActorContext: () => AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID() },
      actor: { actorId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: teamId === team.id ? project.id : otherProject.id, teamId },
    }),
    requireOrgAdmin: (context: { actor: { roles?: string[] } }, reply: Parameters<typeof sendApiError>[0]) => {
      if ((context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } as unknown as RouteDeps
  const app = Fastify()
  registerTriggerRoutes(app, deps)
  t.after(() => app.close())

  const call = async (method: 'DELETE' | 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const response = await app.inject({ method, url, ...(payload ? { payload } : {}) })
    return { body: JSON.parse(response.body || '{}') as Reply, status: response.statusCode }
  }
  const create = (payload: object) => call('POST', `/api/agents/${paId}/triggers`, payload)
  const listIds = async (url: string) => {
    const listed = await call('GET', url)
    assert.equal(listed.status, 200, JSON.stringify(listed.body))
    return (listed.body.data as Array<{ id: string }>).map((trigger) => trigger.id)
  }

  // The owner's own PA conversation: a list that answers, and creates that land.
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [], 'the list answers rather than 404ing')
  const manual = await create({ name: 'Morning brief', targetChannelId: ondrejPa.channelId, type: 'manual' })
  assert.equal(manual.status, 201, JSON.stringify(manual.body))
  const webhook = await create({ name: 'Inbound', targetChannelId: ondrejPa.channelId, type: 'webhook' })
  assert.equal(webhook.status, 201, JSON.stringify(webhook.body))
  const manualId = (manual.body.data as { id: string }).id
  const webhookId = (webhook.body.data as { id: string }).id
  for (const id of [manualId, webhookId]) {
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })
    const config = row.config as { createdByUserId?: string; launchOrigin?: { teamId: string; userId: string } }
    assert.equal(config.createdByUserId, ondrej!.id, 'every fire acts as its author, whatever its type')
    assert.deepEqual([config.launchOrigin?.userId, config.launchOrigin?.teamId], [ondrej!.id, team.id])
    assert.equal(row.targetChannelId, ondrejPa.channelId)
  }
  assert.equal((manual.body.data as { config: Record<string, unknown> }).config['createdByUserId'], undefined,
    'the identity stays on the server')
  const eventConfig = { events: ['comms.email.received'], filter: { connectionId: randomUUID() },
    prompt: 'Read my arriving business mail and notify me.' }
  const event = await create({ name: 'Business mail', targetChannelId: ondrejPa.channelId,
    type: 'event', config: eventConfig })
  assert.equal(event.status, 201, JSON.stringify(event.body))
  const eventId = (event.body.data as { id: string }).id
  const eventRow = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: eventId } })
  assert.equal((eventRow.config as Record<string, unknown>)['prompt'], eventConfig.prompt)
  const cleared = await call('PUT', `/api/triggers/${eventId}`, { config: { ...eventConfig, prompt: '' } })
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body))
  const clearedConfig = (await prisma.agentTrigger.findUniqueOrThrow({ where: { id: eventId } }))
    .config as Record<string, unknown>
  assert.equal(clearedConfig['prompt'], '', 'clearing Instructions survives the config merge and reload')
  assert.equal(clearedConfig['createdByUserId'], ondrej!.id)
  assert.deepEqual(clearedConfig['launchOrigin'], (eventRow.config as Record<string, unknown>)['launchOrigin'])
  assert.equal((await call('DELETE', `/api/triggers/${eventId}`)).status, 204)
  assert.deepEqual(
    (await listIds(`/api/agents/${paId}/triggers`)).sort(),
    [manualId, webhookId].sort(),
  )

  // Somebody else's PA conversation, and a type that needs a project channel, are refused by name.
  const elsewhere = await create({ targetChannelId: colleaguePa.channelId, type: 'manual' })
  assert.deepEqual([elsewhere.status, elsewhere.body.error?.code, elsewhere.body.error?.field],
    [400, 'TRIGGER_TARGET_INVALID', 'targetChannelId'])
  const ticket = await create({ targetChannelId: ondrejPa.channelId, type: 'ticket_changed' })
  assert.deepEqual([ticket.status, ticket.body.error?.code, ticket.body.error?.field],
    [400, 'TRIGGER_TYPE_UNAVAILABLE', 'type'])
  const moved = await call('PUT', `/api/triggers/${manualId}`, { targetChannelId: colleaguePa.channelId })
  assert.equal(moved.status, 400, 'an edit cannot move it into somebody else\'s PA conversation')
  const renamed = await call('PUT', `/api/triggers/${manualId}`, { name: 'Morning brief, 8am' })
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body))
  assert.ok((await listIds('/api/triggers')).includes(manualId), 'the author finds it in Automations')

  const deliveryIds = Array.from({ length: 13 }, () => randomUUID()).sort().reverse()
  await prisma.agentTriggerDelivery.createMany({ data: deliveryIds.map((id) => ({
    id, triggerId: manualId, payload: {}, source: 'manual', createdAt: new Date('2026-10-13T09:00:00Z'),
  })) })
  const deliveryPage = await app.inject({ method: 'GET', url: `/api/triggers/${manualId}/history?limit=10` })
  assert.equal(deliveryPage.statusCode, 200)
  const firstHistory = deliveryPage.json()
  assert.equal(firstHistory.meta.total, 13)
  assert.deepEqual(firstHistory.data.map((row: { id: string }) => row.id), deliveryIds.slice(0, 10))
  const historyUrl = `/api/triggers/${manualId}/history?limit=10&cursor=${encodeURIComponent(firstHistory.meta.nextCursor)}`
  const older = await app.inject({ method: 'GET', url: historyUrl })
  assert.deepEqual(older.json().data.map((row: { id: string }) => row.id), deliveryIds.slice(10))
  for (const limit of ['0', '101', '10junk', '1.5']) {
    assert.equal((await app.inject({ method: 'GET', url: `/api/triggers/${manualId}/history?limit=${limit}` })).statusCode, 400)
  }

  // Another owner: none of it is theirs to see or change.
  actorId = colleague!.id
  assert.equal((await app.inject({ method: 'GET', url: historyUrl })).statusCode, 404, 'private older pages stay author-only')
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [], 'their own PA list is theirs alone')
  const automations = await listIds('/api/triggers')
  assert.ok(!automations.includes(manualId) && !automations.includes(webhookId), 'nor in Automations')
  assert.equal((await call('GET', `/api/triggers/${manualId}`)).status, 404)
  assert.equal((await call('PUT', `/api/triggers/${manualId}`, { name: 'Mine now' })).status, 404)
  assert.equal((await call('POST', `/api/triggers/${manualId}/pause`)).status, 404)
  assert.equal((await call('DELETE', `/api/triggers/${manualId}`)).status, 404)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: manualId } })).name, 'Morning brief, 8am')
  const own = await create({ name: 'Colleague digest', targetChannelId: colleaguePa.channelId, type: 'manual' })
  assert.equal(own.status, 201, 'they hold their own, in their own PA conversation')
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [(own.body.data as { id: string }).id])

  // The author in another team: the first team's triggers are not there, and
  // the first team's conversation is not a target from it.
  actorId = ondrej!.id
  teamId = otherTeam.id
  assert.equal((await app.inject({ method: 'GET', url: historyUrl })).statusCode, 404, 'older pages cannot cross teams')
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [], 'not listed in the other team')
  const otherAutomations = await listIds('/api/triggers')
  assert.ok(!otherAutomations.includes(manualId) && !otherAutomations.includes(webhookId), 'nor in its Automations')
  assert.equal((await call('GET', `/api/triggers/${manualId}`)).status, 404)
  assert.equal((await call('PUT', `/api/triggers/${manualId}`, { name: 'From the other team' })).status, 404)
  const crossTeam = await create({ targetChannelId: ondrejPa.channelId, type: 'manual' })
  assert.deepEqual([crossTeam.status, crossTeam.body.error?.code], [400, 'TRIGGER_TARGET_INVALID'],
    'the first team’s conversation is not this team’s')
  const otherPa = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId, teamId: otherTeam.id, userId: ondrej!.id,
  })
  const otherOwn = await create({ name: 'Other team brief', targetChannelId: otherPa.channelId, type: 'manual' })
  assert.equal(otherOwn.status, 201, JSON.stringify(otherOwn.body))
  const otherOwnId = (otherOwn.body.data as { id: string }).id
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [otherOwnId])
  teamId = team.id
  assert.ok(!(await listIds(`/api/agents/${paId}/triggers`)).includes(otherOwnId), 'and back in the first team')

  // And the author removes their own.
  assert.equal((await call('DELETE', `/api/triggers/${webhookId}`)).status, 204)
  assert.deepEqual(await listIds(`/api/agents/${paId}/triggers`), [manualId])
})
