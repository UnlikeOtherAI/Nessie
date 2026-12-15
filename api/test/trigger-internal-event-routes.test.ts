import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  parseOrganizationId,
  registerInternalEventFixture,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { InternalEventInstallHooks } from '@nessie/team-admin'
import { z } from 'zod'

import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { registerTriggerRoutes } from '../src/routes/triggers.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

// The Triggers routes over an internal event's trigger
// (docs/standards/internal-events.md → "Routes"): the create answers each
// wrong field, a hand fire and a publish of a catalogue name are refused, a
// resume re-resolves and re-stamps whose standing the recheck asks, and the
// trigger's page is read by an owner and by whoever the event's install hook
// admits — nobody else.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/** The one person, besides an owner, this fixture's install hook lets read its triggers. */
const readers = new Set<string>()
const readableByInstaller: InternalEventInstallHooks = {
  readableBy: async (_prisma, input) => readers.has(input.actor.actor.actorId),
}

const PING = defineInternalEvent({
  ...FINANCE,
  name: 'clientstest.route_ping',
  labelKey: 'internalEvents.clientstest.route_ping.label',
  descriptionKey: 'internalEvents.clientstest.route_ping.description',
  description: 'Wakes the one agent that answers a Clients channel.',
  purpose: 'clientstest.route_ping',
  scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
  config: {
    endpointId: z.string().uuid().describe('The Clients channel the agent answers.'),
    instructions: FINANCE.config.instructions,
  },
  result: null,
  oneLivePerScope: true,
})
registerInternalEventFixture(FINANCE)
registerInternalEventFixture(PING, { install: readableByInstaller })

const INSTRUCTIONS = { general: 'Research the question and cite every source.' }

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const user = (name: string) =>
    prisma.user.create({ data: { displayName: name, email: `ie-routes-${name}-${suffix}@example.test` } })
  const [owner, otherOwner, installer, stranger] = await Promise.all(
    ['owner', 'other-owner', 'installer', 'stranger'].map(user),
  )
  const organization = await prisma.organization.create({ data: { name: `ie-routes-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'owner', userId: owner!.id },
      { organizationId: organization.id, role: 'owner', userId: otherOwner!.id },
      { organizationId: organization.id, role: 'member', userId: installer!.id },
      { organizationId: organization.id, role: 'member', userId: stranger!.id },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'Finance', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [owner!, otherOwner!, installer!, stranger!].map(user =>
    ({ teamId: team.id, userId: user.id })) })
  const channel = await prisma.channel.create({
    data: {
      label: 'research', organizationId: organization.id, projectId: project.id, slug: `research-${suffix}`,
      teamId: team.id, visibility: 'public',
    },
  })
  const [agent, reviewer] = await Promise.all(['Analyst', 'Reviewer'].map((name) =>
    prisma.agent.create({ data: { name, organizationId: organization.id } })))
  await prisma.agentBinding.createMany({
    data: [agent!, reviewer!].map((row) => ({ agentId: row.id, channelId: channel.id })),
  })
  const endpoint = await prisma.commsEndpoint.create({
    data: {
      organizationId: organization.id, teamId: team.id, provider: 'email', externalAccountId: `support-${suffix}`,
      label: 'Support', address: `support-${suffix}@example.test`, status: 'active',
    },
  })
  return {
    teamId: team.id, organizationId: organization.id, ownerId: owner!.id,
    otherOwnerId: otherOwner!.id, installerId: installer!.id,
    strangerId: stranger!.id, agentId: agent!.id, reviewerId: reviewer!.id,
    channelId: channel.id, endpointId: endpoint.id,
    cleanup: async () => {
      await prisma.$executeRawUnsafe(
        'DELETE FROM queue_jobs WHERE payload->\'actorContext\'->\'tenant\'->>\'organizationId\' = $1',
        organization.id,
      )
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner!.id, otherOwner!.id, installer!.id, stranger!.id] } } })
    },
  }
}
type Seed = Awaited<ReturnType<typeof seed>>

const buildApp = (prisma: PrismaClient, s: Seed) => {
  const as: { userId: string; owner: boolean } = { userId: s.ownerId, owner: true }
  const context = (): AuthorizedActionContext => ({
    actor: { actorId: as.userId, actorType: 'user', roles: [as.owner ? 'owner' : 'member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: parseOrganizationId(s.organizationId), teamId: s.teamId },
  })
  const app = Fastify({ logger: false })
  const authority = createLocalHumanAuthorityFixture(prisma)
  const requireActorContext = authority.install(app, context)
  registerTriggerRoutes(app, {
    ...authority,
    isTriggerAccessibleToActor: async () => true,
    isTriggerTargetWritableByActor: async () => true,
    parseHeaderValue: (value: unknown) => (typeof value === 'string' ? value : undefined),
    prisma,
    requireActorContext,
    requireOrgAdmin: (actor: AuthorizedActionContext,
      reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      if ((actor.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Owner or admin access required' } })
      return false
    },
    requireUserActor: () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
  } as unknown as Parameters<typeof registerTriggerRoutes>[1])
  return { app, as }
}

const createPing = async (app: ReturnType<typeof buildApp>['app'], s: Seed, agentId: string) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/workflows/agents/${agentId}/triggers`,
    payload: {
      type: 'event', name: 'Answer support', targetChannelId: s.channelId,
      config: { event: PING.name, endpointId: s.endpointId, instructions: INSTRUCTIONS },
    },
  })

runDatabaseTest('a create is refused field by field, a hand fire and a catalogue publish are refused', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const { app } = buildApp(prisma, s)
  t.after(async () => { await app.close(); await s.cleanup(); await prisma.$disconnect() })

  const refused = await app.inject({
    method: 'POST',
    url: `/api/v1/workflows/agents/${s.agentId}/triggers`,
    payload: {
      type: 'event', name: 'Research', targetChannelId: s.channelId, targetThreadId: randomUUID(),
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
      config: { event: FINANCE.name, instructions: { general: ' ' } },
    },
  })
  assert.equal(refused.statusCode, 400)
  const error = (refused.json() as { error: { code: string; details: { refusals: Array<{ path: string }> } } }).error
  assert.equal(error.code, 'TRIGGER_CONFIG_REFUSED')
  assert.deepEqual(error.details.refusals.map((refusal) => refusal.path).sort(), [
    'instructions.general', 'nextRunAt', 'targetThreadId',
  ])

  const created = await app.inject({
    method: 'POST',
    url: `/api/v1/workflows/agents/${s.agentId}/triggers`,
    payload: { type: 'event', name: 'Research', targetChannelId: s.channelId, config: { event: FINANCE.name, instructions: INSTRUCTIONS } },
  })
  assert.equal(created.statusCode, 201, created.body)
  const trigger = (created.json() as { data: { id: string; config: Record<string, unknown> } }).data
  assert.deepEqual(trigger.config, { event: FINANCE.name, instructions: INSTRUCTIONS }, 'no server-owned key is answered')

  // With a new organisation's default rules, so the fire passes its policy
  // check and is refused for what the trigger is, not for who asks.
  await seedDefaultPolicies(prisma, s.organizationId, s.ownerId)
  const fired = await app.inject({
    method: 'POST', url: `/api/v1/workflows/triggers/${trigger.id}/fire`, payload: { dedupeKey: 'by-hand' },
  })
  assert.equal(fired.statusCode, 409)
  assert.deepEqual((fired.json() as { error: { code: string; message: string } }).error, {
    code: 'INTERNAL_EVENT_TRIGGER_NOT_FIREABLE',
    message: 'This trigger runs when its event happens; it cannot be fired by hand.',
  })
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 0)

  const reserved = await app.inject({
    method: 'POST', url: '/api/v1/workflows/events', payload: { eventType: FINANCE.name, payload: { requestId: randomUUID() } },
  })
  assert.equal(reserved.statusCode, 400)
  assert.deepEqual((reserved.json() as { error: { code: string; field: string; message: string } }).error, {
    code: 'EVENT_NAME_RESERVED', field: 'eventType',
    message: 'finance.research_requested is an internal event that only its source fires.',
  })
  const open = await app.inject({ method: 'POST', url: '/api/v1/workflows/events', payload: { eventType: 'task.state_changed' } })
  assert.equal(open.statusCode, 202, 'an open event is published as before')
})

runDatabaseTest('the trigger\'s page is read by an owner and by whoever the event admits, and nobody else', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const { app, as } = buildApp(prisma, s)
  t.after(async () => { await app.close(); await s.cleanup(); await prisma.$disconnect() })
  const created = await createPing(app, s, s.agentId)
  assert.equal(created.statusCode, 201, created.body)
  const triggerId = (created.json() as { data: { id: string } }).data.id
  readers.add(s.installerId)

  const read = async (userId: string, owner: boolean) => {
    Object.assign(as, { userId, owner })
    const page = await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${triggerId}` })
    const history = await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${triggerId}/history` })
    return [page.statusCode, history.statusCode]
  }
  assert.deepEqual(await read(s.ownerId, true), [200, 200])
  assert.deepEqual(await read(s.installerId, false), [200, 200])
  assert.deepEqual(await read(s.strangerId, false), [404, 404])
  // Admitted to read, not to change: the owner-only routes stay the owner's.
  Object.assign(as, { userId: s.installerId, owner: false })
  assert.equal((await app.inject({ method: 'PUT', url: `/api/v1/workflows/triggers/${triggerId}`, payload: { name: 'x' } })).statusCode, 403)
})

runDatabaseTest('a resume re-resolves the trigger, is blocked while another holds its scope, and re-stamps the resumer', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const { app, as } = buildApp(prisma, s)
  t.after(async () => { await app.close(); await s.cleanup(); await prisma.$disconnect() })
  const first = (await createPing(app, s, s.agentId).then((r) => r.json())) as { data: { id: string } }
  await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${first.data.id}/pause` })
  const replacement = await createPing(app, s, s.reviewerId)
  assert.equal(replacement.statusCode, 201, replacement.body)
  const replacementId = (replacement.json() as { data: { id: string } }).data.id

  const blocked = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${first.data.id}/resume` })
  assert.equal(blocked.statusCode, 409)
  const error = (blocked.json() as { error: { code: string; message: string } }).error
  assert.equal(error.code, 'TRIGGER_RESUME_BLOCKED')
  assert.match(error.message, new RegExp(`endpointId: already answered by Reviewer \\(triggerId=${replacementId}\\)`))

  await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${replacementId}/pause` })
  Object.assign(as, { userId: s.otherOwnerId, owner: true })
  const resumed = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${first.data.id}/resume` })
  assert.equal(resumed.statusCode, 200, resumed.body)
  assert.equal((resumed.json() as { data: { status: string } }).data.status, 'active')
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: first.data.id } })
  assert.equal((row.config as Record<string, unknown>)['installedByUserId'], s.otherOwnerId, 'the resumer, not the author')
  assert.equal((row.config as Record<string, unknown>)['authorUserId'], s.ownerId)
})
