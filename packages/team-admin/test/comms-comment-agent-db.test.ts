import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { ClientsAgentError, setClientsRespondingAgent } from '../src/comms-channel-agent.js'
import {
  listClientsCommentAgentCandidates,
  readClientsCommentAgent,
  setClientsCommentAgent,
  stopClientsCommentAgent,
} from '../src/comms-comment-agent.js'
import { RECONNECT_FOR_COMMENTS } from '../src/comms-meta-comment-reach.js'
import { allowComments } from './comms-meta-comment-support.js'
import { withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

/*
 * The channel page's doorway to its comment agent
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): the one live
 * `social.page_comment` trigger on a Facebook or Instagram channel, installed,
 * changed, stopped and turned back on through the Triggers page's own writer;
 * refused on an email channel, on a connection without the comment
 * permissions, for an agent that cannot answer, and while another agent
 * answers the comments; recorded in the channel's activity; and apart from the
 * responding agent, which the same agent may also be.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const EVENT = 'social.page_comment'

type Agents = { juno: string; mira: string; privateAgent: string; system: string; archived: string }

const withAgents = (run: (fixture: MetaChannelFixture, agents: Agents) => Promise<void>) =>
  withMetaChannel(async (fixture) => {
    const { prisma, organizationId, memberId } = fixture
    const agent = (data: Record<string, unknown>) => prisma.agent.create({
      data: { organizationId, ownerUserId: memberId, visibility: 'team', ...data } as never,
      select: { id: true },
    }).then((row) => row.id)
    const agents: Agents = {
      juno: await agent({ name: 'Juno' }),
      mira: await agent({ name: 'Mira' }),
      privateAgent: await agent({ name: 'Pat', visibility: 'private' }),
      system: await agent({ name: 'Designer', systemManaged: true, ownerUserId: null }),
      archived: await agent({ name: 'Old Juno', deletedAt: new Date() }),
    }
    try {
      await run(fixture, agents)
    } finally {
      const ids = Object.values(agents)
      const triggers = await prisma.agentTrigger.findMany({ where: { agentId: { in: ids } }, select: { id: true } })
      for (const { id } of triggers) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      await prisma.agentTrigger.deleteMany({ where: { agentId: { in: ids } } })
      await prisma.agentBinding.deleteMany({ where: { agentId: { in: ids } } })
      await prisma.agent.deleteMany({ where: { id: { in: ids } } })
    }
  })

const set = (fixture: MetaChannelFixture, input: { agentId: string; mode: 'suggest' | 'automatic'
  endpointId?: string; instructions?: { general: string } | null }) =>
  setClientsCommentAgent(fixture.prisma, {
    organizationId: fixture.organizationId,
    endpointId: input.endpointId ?? fixture.facebookEndpointId,
    agentId: input.agentId,
    mode: input.mode,
    ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
    actor: { userId: fixture.memberId },
  })

const stop = (fixture: MetaChannelFixture) => stopClientsCommentAgent(fixture.prisma, {
  organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, actor: { userId: fixture.memberId },
})

const refusedWith = (code: string, message?: string) => (error: unknown) => {
  assert.ok(error instanceof ClientsAgentError, String(error))
  assert.equal(error.code, code)
  if (message) assert.equal(error.message, message)
  return true
}

const commentTriggers = (prisma: PrismaClient, endpointId: string) => prisma.agentTrigger.findMany({
  where: { eventName: EVENT, scopeRef: endpointId },
  orderBy: { createdAt: 'asc' },
  select: { id: true, agentId: true, enabled: true, status: true },
})

const viewer = (fixture: MetaChannelFixture): AuthorizedActionContext => ({
  actor: { actorId: fixture.memberId, actorType: 'user', roles: ['admin'] },
  actionContext: { requestId: randomUUID() },
  tenant: { organizationId: fixture.organizationId },
}) as unknown as AuthorizedActionContext

databaseTest('the doorway refuses an email channel, a connection without the comment permissions and an agent that cannot answer', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await assert.rejects(set(fixture, { agentId: agents.juno, mode: 'suggest' }),
      refusedWith('RECONNECT_FOR_COMMENTS', RECONNECT_FOR_COMMENTS), 'messaging permissions only')
    assert.deepEqual((await listClientsCommentAgentCandidates(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewerUserId: fixture.memberId,
    })).agents, [], 'nobody is offered for comments that can only refuse')
    const email = await prisma.commsEndpoint.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'email',
      externalAccountId: `support-${randomUUID()}@example.test`, label: 'Support', address: 'support@example.test',
      status: 'active',
      grants: { create: { userId: fixture.memberId, role: 'manager', grantedByUserId: fixture.memberId } },
    } })
    await assert.rejects(set(fixture, { agentId: agents.juno, mode: 'suggest', endpointId: email.id }),
      refusedWith('AGENT_ACCESS_UNAVAILABLE'), 'comments are a Facebook and Instagram matter')
    await allowComments(fixture)
    for (const agentId of [agents.system, agents.archived, agents.privateAgent]) {
      await assert.rejects(set(fixture, { agentId, mode: 'suggest' }), refusedWith('AGENT_NOT_ELIGIBLE'))
    }
    await prisma.commsEndpoint.update({ where: { id: fixture.instagramEndpointId }, data: { status: 'disconnected' } })
    await assert.rejects(set(fixture, { agentId: agents.juno, mode: 'suggest', endpointId: fixture.instagramEndpointId }),
      refusedWith('AGENT_ACCESS_UNAVAILABLE'))
    assert.equal(await prisma.agentTrigger.count({
      where: { eventName: EVENT, scopeRef: { in: [fixture.facebookEndpointId, fixture.instagramEndpointId, email.id] } },
    }), 0, 'nothing was written')
    assert.equal(await prisma.commsActivity.count({
      where: { organizationId: fixture.organizationId, kind: 'agent_access_changed' },
    }), 0, 'and nothing recorded')
  })
})

databaseTest('a manager installs the comment agent, changes it, stops it and turns it back on: one trigger throughout', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await allowComments(fixture)
    const installed = await set(fixture, {
      agentId: agents.juno, mode: 'automatic', instructions: { general: 'Odpovídej česky a vlídně 🙂' },
    })
    assert.deepEqual([installed.agentId, installed.name, installed.mode, installed.state, installed.installedBy], [
      agents.juno, 'Juno', 'automatic', 'live', { userId: fixture.memberId, authorized: true },
    ])
    assert.deepEqual(installed.instructions, { general: 'Odpovídej česky a vlídně 🙂' })
    assert.equal(installed.triggerPath, `/admin/automations/triggers/${installed.triggerId}`)
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: installed.triggerId } })
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.deepEqual([row.name, row.eventName, row.scopeKind, row.scopeRef, row.scopeExclusive, row.targetChannelId], [
      'Comments: Harbour Books', EVENT, 'comms_endpoint', fixture.facebookEndpointId, true, endpoint.roomChannelId,
    ], 'the event\'s own install: its threads open in the channel\'s activity room')
    assert.equal((row.config as Record<string, unknown>)['installedByUserId'], fixture.memberId)
    assert.equal(await prisma.agentTrigger.count({ where: { eventName: 'clients.customer_message' } }), 0,
      'the responding agent is untouched')

    // Changing the mode is the same trigger; leaving instructions out keeps them, null clears them.
    const suggest = await set(fixture, { agentId: agents.juno, mode: 'suggest' })
    assert.deepEqual([suggest.triggerId, suggest.mode, suggest.instructions],
      [installed.triggerId, 'suggest', { general: 'Odpovídej česky a vlídně 🙂' }])
    assert.equal((await set(fixture, { agentId: agents.juno, mode: 'suggest', instructions: null })).instructions, null)

    assert.deepEqual(await stop(fixture), { stopped: true })
    assert.deepEqual(await stop(fixture), { stopped: false }, 'stopping twice is once')
    const read = await readClientsCommentAgent(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewer: viewer(fixture),
    })
    assert.deepEqual([read.agent?.triggerId, read.agent?.state], [installed.triggerId, 'paused'])
    assert.deepEqual(Object.keys(read), ['agent'], 'the record is the agent alone')

    const back = await set(fixture, { agentId: agents.juno, mode: 'suggest' })
    assert.deepEqual([back.triggerId, back.state], [installed.triggerId, 'live'], 'turned back on, never a second trigger')
    assert.deepEqual((await commentTriggers(prisma, fixture.facebookEndpointId)).map((trigger) => trigger.id),
      [installed.triggerId])
  })
})

databaseTest('a second agent is refused while one answers the comments; once it is stopped another may be added', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await allowComments(fixture)
    const juno = await set(fixture, { agentId: agents.juno, mode: 'automatic' })
    await assert.rejects(set(fixture, { agentId: agents.mira, mode: 'suggest' }), (error: unknown) => {
      assert.ok(error instanceof ClientsAgentError, String(error))
      assert.deepEqual([error.code, error.status, error.message, error.details],
        ['RESPONDER_EXISTS', 409, 'Juno already answers this channel\'s comments', { agentName: 'Juno' }])
      return true
    })
    assert.deepEqual((await commentTriggers(prisma, fixture.facebookEndpointId)).map((trigger) =>
      [trigger.agentId, trigger.enabled, trigger.status]), [[agents.juno, true, 'active']], 'Juno still answers')
    assert.deepEqual((await listClientsCommentAgentCandidates(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewerUserId: fixture.memberId,
    })).agents.map((agent) => agent.name), ['Mira'], 'not the one answering now')

    await stop(fixture)
    const mira = await set(fixture, { agentId: agents.mira, mode: 'suggest' })
    assert.equal(mira.state, 'live')
    assert.deepEqual((await commentTriggers(prisma, fixture.facebookEndpointId)).map((trigger) =>
      [trigger.id, trigger.enabled, trigger.status]), [
      [juno.triggerId, false, 'paused'], [mira.triggerId, true, 'active'],
    ], 'Juno is kept, stopped by a person')
    const read = await readClientsCommentAgent(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewer: viewer(fixture),
    })
    assert.equal(read.agent?.agentId, agents.mira, 'the live one is the channel\'s')
  })
})

databaseTest('every change is recorded in the channel\'s activity, naming the comment event; the responding agent\'s rows are unchanged', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await allowComments(fixture)
    await setClientsRespondingAgent(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, agentId: agents.juno,
      mode: 'suggest', actor: { userId: fixture.memberId },
    })
    await set(fixture, { agentId: agents.juno, mode: 'suggest' })
    await set(fixture, { agentId: agents.juno, mode: 'automatic' })
    await stop(fixture)
    const changes = await prisma.commsActivity.findMany({
      where: { endpointId: fixture.facebookEndpointId, kind: 'agent_access_changed' },
      orderBy: { createdAt: 'asc' },
      select: { actorUserId: true, detail: true },
    })
    const juno = (mode: string) => ({ agentId: agents.juno, mode })
    assert.deepEqual(changes.map((change) => [change.actorUserId, change.detail]), [
      [fixture.memberId, { from: null, to: juno('suggest') }],
      [fixture.memberId, { event: EVENT, from: null, to: juno('suggest') }],
      [fixture.memberId, { event: EVENT, from: juno('suggest'), to: juno('automatic') }],
      [fixture.memberId, { event: EVENT, from: juno('automatic'), to: null }],
    ])
  })
})

databaseTest('one agent may answer both the messages and the comments; each stops apart', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await allowComments(fixture)
    await setClientsRespondingAgent(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, agentId: agents.juno,
      mode: 'automatic', actor: { userId: fixture.memberId },
    })
    assert.deepEqual((await listClientsCommentAgentCandidates(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewerUserId: fixture.memberId,
    })).agents.map((agent) => agent.name), ['Juno', 'Mira'], 'answering the messages does not take Juno off the comments list')
    const comments = await set(fixture, { agentId: agents.juno, mode: 'suggest' })
    await stop(fixture)
    const live = await prisma.agentTrigger.findMany({
      where: { agentId: agents.juno, enabled: true, status: 'active' }, select: { eventName: true },
    })
    assert.deepEqual(live.map((trigger) => trigger.eventName), ['clients.customer_message'],
      'stopping the comments leaves the messages answered')
    assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: comments.triggerId } })).status, 'paused')
  })
})

databaseTest('a comment agent stopped by its health reads as stopped and is turned back on by choosing it again', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    await allowComments(fixture)
    const juno = await set(fixture, { agentId: agents.juno, mode: 'automatic' })
    await prisma.agentTrigger.update({ where: { id: juno.triggerId }, data: {
      enabled: false, status: 'error', healthReason: 'internal_event_authority_lost', healthDetail: 'The person …',
    } })
    const stopped = (await readClientsCommentAgent(prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, viewer: viewer(fixture),
    })).agent
    assert.deepEqual([stopped?.state, stopped?.healthReason], ['stopped', 'internal_event_authority_lost'])
    const back = await set(fixture, { agentId: agents.juno, mode: 'automatic' })
    assert.deepEqual([back.triggerId, back.state, back.healthReason, back.healthDetail],
      [juno.triggerId, 'live', null, null])
  })
})
