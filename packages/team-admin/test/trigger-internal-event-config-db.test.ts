import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  registerInternalEventFixture,
  unregisterInternalEventFixture,
} from '@nessie/schemas'
import { z } from 'zod'

import { pauseInternalEventTriggersForScope } from '../src/internal-event-scope.js'
import type { InternalEventInstallHooks } from '../src/internal-event-install-hooks.js'
import { TriggerConfigRefusalError } from '../src/trigger-config-refusal.js'
import { createAgentTrigger } from '../src/trigger-create.js'
import {
  INTERNAL_EVENT_NEEDS_A_PERSON,
  internalEventTriggerResumeRefusal,
} from '../src/trigger-internal-event-config.js'
import { commitInternalEventTrigger } from '../src/trigger-internal-event-write.js'
import { updateAgentTrigger } from '../src/trigger-lifecycle.js'

/**
 * An internal-event trigger is resolved on the server and refused field by
 * field (docs/standards/internal-events.md → "Install"): its event's arm, its
 * scope confirmed in the organisation, its channel, the install hook's
 * person, and one live trigger per exclusive scope — held by the resolver
 * under the scope's lock, and by the partial unique index beneath it.
 *
 * Two fixtures stand in for real events: the finance example, organisation
 * wide and not exclusive, and an exclusive one scoped to a Clients channel
 * whose install hook asks for a person. Every suite of this package shares
 * one process, so the fixtures join the catalogue for each test here only.
 */
const runDatabaseTest = (name: string, body: (t: TestContext) => Promise<void>) =>
  (process.env.DATABASE_URL ? test : test.skip)(name, async (t) => {
    registerInternalEventFixture(FINANCE)
    registerInternalEventFixture(PING, { install: needsAPerson })
    t.after(() => {
      unregisterInternalEventFixture(PING)
      unregisterInternalEventFixture(FINANCE)
    })
    await body(t)
  })

const needsAPerson: InternalEventInstallHooks = {
  authorize: async (_tx, input) => input.author ? null : { path: 'config', reason: INTERNAL_EVENT_NEEDS_A_PERSON },
}

const PING = defineInternalEvent({
  ...FINANCE,
  name: 'clientstest.channel_ping',
  labelKey: 'internalEvents.clientstest.channel_ping.label',
  descriptionKey: 'internalEvents.clientstest.channel_ping.description',
  description: 'Wakes the one agent that answers a Clients channel.',
  purpose: 'clientstest.ping',
  scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
  config: {
    endpointId: z.string().uuid().describe('The Clients channel the agent answers.'),
    instructions: FINANCE.config.instructions,
  },
  result: null,
  oneLivePerScope: true,
})

const INSTRUCTIONS = { general: 'Research the question and cite every source.' }

type Refusal = { path: string; reason: string; triggerId?: string }

const refusalsOf = async (work: Promise<unknown>): Promise<Refusal[]> => {
  try {
    await work
  } catch (error) {
    assert.ok(error instanceof TriggerConfigRefusalError, `refused field by field, not ${String(error)}`)
    return [...error.refusals]
  }
  assert.fail('expected a field-level refusal')
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const user = (name: string) =>
    prisma.user.create({ data: { displayName: name, email: `ie-config-${name}-${suffix}@example.test` } })
  const [owner, other] = await Promise.all([user('owner'), user('other')])
  const organization = await prisma.organization.create({ data: { name: `ie-config-${suffix}` } })
  const elsewhere = await prisma.organization.create({ data: { name: `ie-elsewhere-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [owner, other].map((person) => ({ organizationId: organization.id, role: 'owner' as const, userId: person.id })),
  })
  const project = await prisma.project.create({ data: { name: 'Finance', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  const channel = (label: string, visibility: 'public' | 'protected') => prisma.channel.create({
    data: {
      label, organizationId: organization.id, projectId: project.id, slug: `${label}-${suffix}`, teamId: team.id, visibility,
    },
    select: { id: true },
  })
  const [research, secret, lobby] = await Promise.all([
    channel('research', 'public'), channel('secret', 'protected'), channel('lobby', 'public'),
  ])
  const agent = await prisma.agent.create({ data: { name: 'Analyst', organizationId: organization.id } })
  const reviewer = await prisma.agent.create({ data: { name: 'Reviewer', organizationId: organization.id } })
  await prisma.agentBinding.createMany({
    data: [
      { agentId: agent.id, channelId: research.id },
      { agentId: agent.id, channelId: secret.id },
      { agentId: reviewer.id, channelId: research.id },
    ],
  })
  const elsewhereProject = await prisma.project.create({ data: { name: 'Other', organizationId: elsewhere.id } })
  const elsewhereTeam = await prisma.team.create({ data: { name: `other-${suffix}`, projectId: elsewhereProject.id } })
  const endpoint = (organizationId: string, teamId: string) => prisma.commsEndpoint.create({
    data: {
      organizationId, teamId, provider: 'email', externalAccountId: `support-${randomUUID()}`,
      label: 'Support', address: `support-${suffix}@example.test`, status: 'active',
    },
    select: { id: true },
  })
  const support = await endpoint(organization.id, team.id)
  const foreign = await endpoint(elsewhere.id, elsewhereTeam.id)
  return {
    organizationId: organization.id, ownerId: owner.id, otherId: other.id, agentId: agent.id, reviewerId: reviewer.id,
    researchId: research.id, secretId: secret.id, lobbyId: lobby.id, supportId: support.id, foreignId: foreign.id,
    cleanup: async () => {
      await prisma.organization.deleteMany({ where: { id: { in: [organization.id, elsewhere.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } })
    },
  }
}
type Seed = Awaited<ReturnType<typeof seed>>

const createFinance = (prisma: PrismaClient, s: Seed, config: Record<string, unknown> = {}, extra = {}) =>
  createAgentTrigger(prisma, s.agentId, {
    config: { event: FINANCE.name, instructions: INSTRUCTIONS, ...config },
    name: 'Research requests',
    targetChannelId: s.researchId,
    type: 'event',
    ...extra,
  }, { authorUserId: s.ownerId })

const createPing = (prisma: PrismaClient, s: Seed, agentId: string, extra: Record<string, unknown> = {}) =>
  createAgentTrigger(prisma, agentId, {
    config: { event: PING.name, endpointId: s.supportId, instructions: INSTRUCTIONS },
    name: 'Answer support',
    targetChannelId: s.researchId,
    type: 'event',
    ...extra,
  }, { authorUserId: s.ownerId })

runDatabaseTest('resolution writes the event, its scope and the installer from the config', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  const finance = await createFinance(prisma, s, { installedByUserId: s.otherId, authorUserId: s.otherId })
  assert.ok(finance)
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: finance.id } })
  assert.equal(row.type, 'event')
  assert.equal(row.eventName, FINANCE.name)
  assert.equal(row.scopeKind, 'organization')
  assert.equal(row.scopeRef, s.organizationId, 'an organisation-wide event is scoped to the organisation itself')
  assert.equal(row.scopeExclusive, false)
  assert.equal(row.targetChannelId, s.researchId)
  assert.equal(row.targetThreadId, null, 'one thread per request, never the channel\'s General thread')
  // Server-owned: stamped from the person, never taken from the input, never answered.
  assert.deepEqual(row.config, {
    event: FINANCE.name, instructions: INSTRUCTIONS, authorUserId: s.ownerId, installedByUserId: s.ownerId,
  })
  assert.deepEqual(finance.config, { event: FINANCE.name, instructions: INSTRUCTIONS })

  const ping = await createPing(prisma, s, s.agentId)
  const pingRow = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: ping!.id } })
  assert.deepEqual(
    [pingRow.eventName, pingRow.scopeKind, pingRow.scopeRef, pingRow.scopeExclusive],
    [PING.name, 'comms_endpoint', s.supportId, true],
  )
})

runDatabaseTest('every wrong field is refused on that field', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  const unknown = await refusalsOf(createFinance(prisma, s, { event: 'finance.nothing_like_it' }))
  assert.equal(unknown[0]?.path, 'event')
  assert.match(unknown[0]!.reason, /^no such internal event; one of: .*finance\.research_requested/)

  const scheduled = await refusalsOf(createFinance(prisma, s, {}, {
    nextRunAt: new Date(Date.now() + 60_000).toISOString(),
    targetThreadId: randomUUID(),
  }))
  assert.deepEqual(scheduled.map((refusal) => refusal.path).sort(), ['nextRunAt', 'targetThreadId'])
  assert.match(scheduled.find((refusal) => refusal.path === 'nextRunAt')!.reason, /runs when it happens/)
  assert.match(scheduled.find((refusal) => refusal.path === 'targetThreadId')!.reason, /one thread per request; give none/)

  assert.deepEqual(
    (await refusalsOf(createFinance(prisma, s, { instructions: { general: ' ' }, surprise: 1 }))).map((r) => r.path).sort(),
    ['config', 'instructions.general'],
  )

  const missing = await refusalsOf(createPing(prisma, s, s.agentId, {
    config: { event: PING.name, endpointId: randomUUID(), instructions: INSTRUCTIONS },
  }))
  assert.deepEqual(missing, [{ path: 'endpointId', reason: 'no such Clients channel in this organisation' }])
  const foreign = await refusalsOf(createPing(prisma, s, s.agentId, {
    config: { event: PING.name, endpointId: s.foreignId, instructions: INSTRUCTIONS },
  }))
  assert.deepEqual(foreign, missing, 'another organisation\'s channel is no such channel, in the same words')

  const secret = await refusalsOf(createFinance(prisma, s, {}, { targetChannelId: s.secretId }))
  assert.equal(secret[0]?.path, 'targetChannelId')
  assert.match(secret[0]!.reason, /#secret is protected\..* must be public/)
  const unbound = await refusalsOf(createFinance(prisma, s, {}, { targetChannelId: s.lobbyId }))
  assert.deepEqual(unbound, [{ path: 'targetChannelId', reason: 'Analyst is not in #lobby; add it to the channel first' }])

  // The ping's install hook asks for a person; the default asks for nobody.
  const nobody = await refusalsOf(createAgentTrigger(prisma, s.agentId, {
    config: { event: PING.name, endpointId: s.supportId, instructions: INSTRUCTIONS },
    targetChannelId: s.researchId,
    type: 'event',
  }))
  assert.deepEqual(nobody, [{ path: 'config', reason: INTERNAL_EVENT_NEEDS_A_PERSON }])
  const unattended = await createAgentTrigger(prisma, s.agentId, {
    config: { event: FINANCE.name, instructions: INSTRUCTIONS }, targetChannelId: s.researchId, type: 'event',
  })
  assert.ok(unattended, 'an event that keeps the default installer needs no person')
  assert.equal(await prisma.agentTrigger.count({ where: { agent: { organizationId: s.organizationId } } }), 1)
})

runDatabaseTest('an edit keeps its event and scope, and re-stamps the person who made it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await createPing(prisma, s, s.agentId)
  const scope = { organizationId: s.organizationId, triggerId: trigger!.id }

  const otherEvent = await refusalsOf(updateAgentTrigger(prisma, scope, { config: { event: FINANCE.name } }, {
    editor: { userId: s.otherId },
  }))
  assert.equal(otherEvent[0]?.path, 'event')
  assert.match(otherEvent[0]!.reason, /the event of a trigger cannot change; create another trigger/)
  const moved = await refusalsOf(updateAgentTrigger(prisma, scope, { config: { endpointId: s.foreignId } }, {
    editor: { userId: s.otherId },
  }))
  assert.equal(moved[0]?.path, 'endpointId')
  assert.match(moved[0]!.reason, /cannot change; create another trigger/)

  const edited = await updateAgentTrigger(prisma, scope, {
    config: { instructions: { general: 'Answer in the customer\'s language.' }, installedByUserId: s.ownerId },
  }, { editor: { userId: s.otherId } })
  assert.deepEqual(edited?.config, {
    event: PING.name, endpointId: s.supportId, instructions: { general: 'Answer in the customer\'s language.' },
  })
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger!.id } })
  assert.equal((row.config as Record<string, unknown>)['installedByUserId'], s.otherId, 'the editor, not the input')
  assert.equal((row.config as Record<string, unknown>)['authorUserId'], s.ownerId, 'who set it up is unchanged')

  // A rename resolves nothing and stamps nobody.
  await updateAgentTrigger(prisma, scope, { name: 'Answer support mail' }, { editor: { userId: s.ownerId } })
  const renamed = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger!.id } })
  assert.equal((renamed.config as Record<string, unknown>)['installedByUserId'], s.otherId)

  // Deleted since the edit was admitted: it writes nothing.
  await prisma.agent.update({ where: { id: s.agentId }, data: { deletedAt: new Date() } })
  assert.equal(await updateAgentTrigger(prisma, scope, { config: { instructions: { general: 'Too late.' } } }, {
    editor: { userId: s.otherId },
  }), null)
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger!.id } })).config, renamed.config)
})

runDatabaseTest('one live trigger per exclusive scope: the resolver names the holder, and the index holds under it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const holder = await createPing(prisma, s, s.agentId)

  const second = await refusalsOf(createPing(prisma, s, s.reviewerId))
  assert.deepEqual(second, [{
    path: 'endpointId',
    reason: `already answered by Analyst (triggerId=${holder!.id}); stop that trigger first`,
    triggerId: holder!.id,
  }])

  // With the resolver's check out of the way, the partial unique index
  // refuses the same second row, and the writer answers it in the same words.
  const resolution = {
    config: { event: PING.name, endpointId: s.supportId, instructions: INSTRUCTIONS },
    eventName: PING.name,
    scopeKind: 'comms_endpoint' as const,
    scopeRef: s.supportId,
    scopeExclusive: true,
    targetChannelId: s.researchId,
    targetThreadId: null,
  }
  const raced = await refusalsOf(commitInternalEventTrigger(prisma, {
    resolve: async () => resolution,
    write: (tx, resolved) => tx.agentTrigger.create({
      data: {
        agentId: s.reviewerId, type: 'event', config: resolved.config, eventName: resolved.eventName,
        scopeKind: resolved.scopeKind, scopeRef: resolved.scopeRef, scopeExclusive: true,
        targetChannelId: resolved.targetChannelId,
      },
    }),
  }))
  assert.deepEqual(raced, second)
  assert.equal(await prisma.agentTrigger.count({ where: { scopeRef: s.supportId } }), 1, 'nothing was written')

  // A disabled create holds no slot, and a paused holder frees it.
  const standby = await createPing(prisma, s, s.reviewerId, { enabled: false })
  assert.equal(standby?.status, 'paused')
  await prisma.agentTrigger.update({ where: { id: holder!.id }, data: { enabled: false, status: 'paused' } })
  const replacement = await createPing(prisma, s, s.reviewerId)
  assert.equal(replacement?.status, 'active')

  // Resuming the old holder while its replacement is live is refused, naming it.
  const row = await prisma.agentTrigger.findUniqueOrThrow({
    where: { id: holder!.id },
    select: {
      id: true, config: true, targetChannelId: true, eventName: true, scopeRef: true,
      agent: { select: { id: true, name: true, organizationId: true } },
    },
  })
  const blocked = await internalEventTriggerResumeRefusal(prisma, row, { userId: s.ownerId })
  assert.match(blocked ?? '', new RegExp(`endpointId: already answered by Reviewer \\(triggerId=${replacement!.id}\\)`))
  await prisma.agentTrigger.update({ where: { id: replacement!.id }, data: { enabled: false, status: 'paused' } })
  assert.equal(await internalEventTriggerResumeRefusal(prisma, row, { userId: s.ownerId }), null)
  assert.match(await internalEventTriggerResumeRefusal(prisma, row, null) ?? '', /config: this event's trigger is set up/)
})

runDatabaseTest('a scope that goes away stops its triggers once, with the reason and one alert each', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const live = await createPing(prisma, s, s.agentId)
  const paused = await createPing(prisma, s, s.reviewerId, { enabled: false })
  const message = 'This channel was disconnected, so its agent stopped. Reconnect the channel and choose the agent again.'

  const stop = () => prisma.$transaction((tx) => pauseInternalEventTriggersForScope(tx, {
    kind: 'comms_endpoint', ref: s.supportId, reason: 'internal_event_scope_gone', message,
  }))
  assert.deepEqual(await stop(), [live!.id], 'the live trigger stops; the paused one had nothing to stop')
  assert.deepEqual(await stop(), [], 'a second call changes nothing')
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: live!.id } })
  assert.deepEqual(
    [row.enabled, row.status, row.healthReason, row.healthDetail, row.healthRevision],
    [false, 'error', 'internal_event_scope_gone', message, 1],
  )
  const alerts = await prisma.queueJob.findMany({
    where: { topic: 'trigger.health-alert', payload: { path: ['triggerId'], equals: live!.id } },
  })
  assert.equal(alerts.length, 1)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: paused!.id } })).healthRevision, 0)

  // The scope is back only when it is: a resume while it is gone is refused on the field.
  await prisma.commsEndpoint.update({ where: { id: s.supportId }, data: { status: 'disconnected' } })
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({
    where: { id: live!.id },
    select: {
      id: true, config: true, targetChannelId: true, eventName: true, scopeRef: true,
      agent: { select: { id: true, name: true, organizationId: true } },
    },
  })
  assert.match(
    await internalEventTriggerResumeRefusal(prisma, stopped, { userId: s.ownerId }) ?? '',
    /endpointId: Support is disconnected/,
  )
  await prisma.queueJob.deleteMany({ where: { topic: 'trigger.health-alert', payload: { path: ['triggerId'], equals: live!.id } } })
})
