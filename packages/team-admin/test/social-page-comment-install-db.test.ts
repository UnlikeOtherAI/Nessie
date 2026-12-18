import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { SOCIAL_PAGE_COMMENT_EVENT, type AuthorizedActionContext } from '@nessie/schemas'

import { RECONNECT_FOR_COMMENTS } from '../src/comms-meta-comment-reach.js'
import { installHooksFor } from '../src/internal-event-install-hooks.js'
import { TriggerConfigRefusalError } from '../src/trigger-config-refusal.js'
import { createAgentTrigger } from '../src/trigger-create.js'
import { INTERNAL_EVENT_NEEDS_A_PERSON } from '../src/trigger-internal-event-config.js'
import { updateAgentTrigger } from '../src/trigger-lifecycle.js'
import { holdAgent, whileItWaits } from './agent-source-conversation-fixture.js'
import { allowComments } from './comms-meta-comment-support.js'
import { withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

// Putting an agent on a channel's public comments
// (docs/plans/2026-09-28-comms/event-triggers.md §8 and §12's decisions): a
// person who manages the channel — its manager, or an organisation owner or
// admin — on a connection that allows comments; the threads open in the
// channel's activity room; one agent per channel; its page read by the
// channel's managers.

const databaseTest = process.env.DATABASE_URL ? test : test.skip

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

/** The fixture with an agent, an organisation member who manages nothing, and an admin without a grant. */
const withPeople = async (
  fixture: MetaChannelFixture,
  run: (people: { agentId: string; otherAgentId: string; memberId: string; adminId: string }) => Promise<void>,
) => {
  const suffix = randomUUID()
  const [member, admin] = await Promise.all(['member', 'admin'].map((name) => fixture.prisma.user.create({
    data: { displayName: name, email: `comment-${name}-${suffix}@example.test` },
  })))
  try {
    await fixture.prisma.organizationMember.createMany({ data: [
      { organizationId: fixture.organizationId, userId: member!.id, role: 'member' },
      { organizationId: fixture.organizationId, userId: admin!.id, role: 'admin' },
    ] })
    const agent = (name: string) => fixture.prisma.agent.create({
      data: { name, organizationId: fixture.organizationId, ownerUserId: fixture.memberId, visibility: 'team' },
      select: { id: true },
    })
    const [first, second] = [await agent('Juno'), await agent('Rhea')]
    await run({ agentId: first.id, otherAgentId: second.id, memberId: member!.id, adminId: admin!.id })
  } finally {
    await fixture.prisma.agent.deleteMany({ where: { organizationId: fixture.organizationId } })
    await fixture.prisma.user.deleteMany({ where: { id: { in: [member!.id, admin!.id] } } })
  }
}

const install = (
  fixture: MetaChannelFixture,
  agentId: string,
  authorUserId: string | undefined,
  config: Record<string, unknown> = {},
) => createAgentTrigger(fixture.prisma, agentId, {
  config: { event: SOCIAL_PAGE_COMMENT_EVENT.name, endpointId: fixture.facebookEndpointId, ...config },
  name: 'Answer comments',
  type: 'event',
}, authorUserId ? { authorUserId } : {})

databaseTest('the install refuses on the channel when its connection lacks the comment permissions', async () => {
  await withMetaChannel(async (fixture) => withPeople(fixture, async ({ agentId }) => {
    assert.deepEqual(await refusalsOf(install(fixture, agentId, fixture.memberId)),
      [{ path: 'endpointId', reason: RECONNECT_FOR_COMMENTS }])
    assert.equal(await fixture.prisma.agentTrigger.count({ where: { agentId } }), 0)
  }))
})

databaseTest('a manager installs the comment agent: suggest by default, the threads in the channel\'s activity room', async () => {
  await withMetaChannel(async (fixture) => withPeople(fixture, async ({ agentId }) => {
    await allowComments(fixture)
    const trigger = await install(fixture, agentId, fixture.memberId, { instructions: { general: 'Odpovídej česky.' } })
    assert.ok(trigger)
    const row = await fixture.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.deepEqual(
      [row.eventName, row.scopeKind, row.scopeRef, row.scopeExclusive, row.targetChannelId, row.targetThreadId],
      ['social.page_comment', 'comms_endpoint', fixture.facebookEndpointId, true, endpoint.roomChannelId, null],
    )
    const config = row.config as Record<string, unknown>
    assert.equal(config['mode'], 'suggest')
    assert.equal(config['installedByUserId'], fixture.memberId)
    const room = await fixture.prisma.channel.findUniqueOrThrow({ where: { id: endpoint.roomChannelId! } })
    assert.equal(room.systemChannelType, 'client_channel')
    assert.equal(await fixture.prisma.agentBinding.count({ where: { agentId, channelId: room.id } }), 1)
  }))
})

databaseTest('an edit that finds the agent deleted meanwhile writes nothing, its place in the room included', async () => {
  await withMetaChannel(async (fixture) => withPeople(fixture, async ({ agentId }) => {
    const { prisma, organizationId } = fixture
    await allowComments(fixture)
    const trigger = await install(fixture, agentId, fixture.memberId)
    assert.ok(trigger)
    const before = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    // Out of the room, so the edit would put it back in.
    await prisma.agentBinding.deleteMany({ where: { agentId } })
    const edited = await whileItWaits(prisma, trigger.id, holdAgent(agentId, { deleted: true }), () =>
      updateAgentTrigger(prisma, { organizationId, triggerId: trigger.id },
        { config: { instructions: { general: 'Answer in Czech.' } } }, { editor: { userId: fixture.memberId } }))
    assert.equal(edited, null)
    assert.equal(await prisma.agentBinding.count({ where: { agentId } }), 0)
    assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).config, before.config)
  }))
})

databaseTest('an admin without a grant installs it; a member who manages nothing, or nobody, is refused', async () => {
  await withMetaChannel(async (fixture) => withPeople(fixture, async ({ agentId, otherAgentId, memberId, adminId }) => {
    await allowComments(fixture)
    const [refusal] = await refusalsOf(install(fixture, agentId, memberId))
    assert.equal(refusal?.path, 'endpointId')
    assert.match(refusal?.reason ?? '', /only a manager of the channel, or an organisation owner or admin/)
    assert.deepEqual(await refusalsOf(install(fixture, agentId, undefined)),
      [{ path: 'config', reason: INTERNAL_EVENT_NEEDS_A_PERSON }])
    const installed = await install(fixture, agentId, adminId)
    assert.ok(installed)
    // One comment agent per channel: the second is refused naming the first.
    const [holder] = await refusalsOf(install(fixture, otherAgentId, fixture.memberId))
    assert.equal(holder?.path, 'endpointId')
    assert.equal(holder?.triggerId, installed.id)
  }))
})

databaseTest('the channel\'s managers read the trigger\'s page and are told when it stops; others are not', async () => {
  await withMetaChannel(async (fixture) => withPeople(fixture, async ({ agentId, memberId }) => {
    await allowComments(fixture)
    const trigger = await install(fixture, agentId, fixture.memberId)
    assert.ok(trigger)
    const hooks = installHooksFor(SOCIAL_PAGE_COMMENT_EVENT.name)
    const actor = (userId: string) => ({
      actor: { actorId: userId, actorType: 'user', roles: [] },
      actionContext: { requestId: randomUUID() },
      tenant: { organizationId: fixture.organizationId },
    }) as unknown as AuthorizedActionContext
    const scopeRef = fixture.facebookEndpointId
    assert.equal(await hooks.readableBy?.(fixture.prisma, { actor: actor(fixture.memberId), scopeRef }), true)
    assert.equal(await hooks.readableBy?.(fixture.prisma, { actor: actor(memberId), scopeRef }), false)
    assert.deepEqual(await hooks.healthRecipients?.(fixture.prisma, {
      id: trigger.id, organizationId: fixture.organizationId, scopeRef,
    }), { userIds: [fixture.memberId], commsEndpointId: scopeRef, path: `/comms/accounts/${scopeRef}` })
  }))
})
