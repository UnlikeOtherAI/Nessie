import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { parseOrganizationId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agent.js'
import { registerCreateThreadMessageRoute } from '../src/routes/thread-message-create.js'
import { registerTriggerRoutes } from '../src/routes/triggers.js'
import { readChannelForViewer } from '../src/services/channel-directory.js'
import { listChannelsForUser } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { metaApp, metaRouteDeps, mutation, withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * A Clients channel's responding agent (docs/plans/2026-09-28-comms/event-triggers.md
 * §7, C§6.2): the channel page's four routes and their refusal table, a
 * manager-only surface everybody else is told does not exist, the trigger's
 * page read by the channel's manager, an owner installing through the
 * Triggers page, and the activity room read by the channel's people — never
 * posted in, and never read by the rest of the team.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const agentApp = (fixture: MetaFixture, userId = fixture.memberId, roles: string[] = ['admin']) => {
  const app = metaApp()
  registerCustomerCommsEndpointAgentRoutes(app, metaRouteDeps(fixture, userId, roles))
  return app
}

type Seeded = { juno: string; mira: string; system: string; archived: string; foreign: string; othersPrivate: string }
type People = { manager: string; responder: string; plain: string; owner: string }

const withAgents = (run: (fixture: MetaFixture, agents: Seeded, people: People) => Promise<void>) =>
  withMetaFixture(async (fixture, addOrganization) => {
    const { prisma, organizationId, memberId, outsiderId, teamId, facebookEndpointId } = fixture
    const other = await addOrganization()
    const make = (data: Record<string, unknown>) => prisma.agent.create({
      data: { organizationId, ownerUserId: memberId, visibility: 'team', ...data } as never, select: { id: true },
    }).then((agent) => agent.id)
    const agents: Seeded = {
      juno: await make({ name: 'Juno' }),
      mira: await make({ name: 'Mira' }),
      system: await make({ name: 'Agent Designer', systemManaged: true, ownerUserId: null }),
      archived: await make({ name: 'Old Juno', deletedAt: new Date() }),
      foreign: await prisma.agent.create({
        data: { name: 'Stranger', organizationId: other.organizationId, visibility: 'team' }, select: { id: true },
      }).then((agent) => agent.id),
      othersPrivate: await make({ name: 'Ondřej\'s own', visibility: 'private', ownerUserId: outsiderId }),
    }
    const person = async (name: string, role: 'owner' | 'member', grant: 'manager' | 'responder' | null) => {
      const user = await prisma.user.create({
        data: { email: `${name}-${randomUUID()}@example.test`, displayName: name }, select: { id: true },
      })
      await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role } })
      await prisma.teamMember.create({ data: { teamId, userId: user.id } })
      if (grant) {
        await prisma.commsEndpointGrant.create({
          data: { endpointId: facebookEndpointId, userId: user.id, role: grant, grantedByUserId: memberId },
        })
      }
      return user.id
    }
    const people: People = {
      manager: await person('Mia Manager', 'member', 'manager'),
      responder: await person('Rita Odpovídá', 'member', 'responder'),
      plain: await person('Tom Team', 'member', null),
      owner: await person('Otto Owner', 'owner', null),
    }
    try {
      await run(fixture, agents, people)
    } finally {
      const triggers = await prisma.agentTrigger.findMany({ where: { agentId: { in: Object.values(agents) } }, select: { id: true } })
      for (const { id } of triggers) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      await prisma.message.deleteMany({ where: { thread: { channel: { organizationId, systemChannelType: 'client_channel' } } } })
      await prisma.agentTrigger.deleteMany({ where: { agentId: { in: Object.values(agents) } } })
      await prisma.agentBinding.deleteMany({ where: { agentId: { in: Object.values(agents) } } })
      await prisma.agent.deleteMany({ where: { id: { in: Object.values(agents) } } })
      const ids = Object.values(people)
      await prisma.commsEndpointGrant.deleteMany({ where: { userId: { in: ids } } })
      await prisma.teamMember.deleteMany({ where: { userId: { in: ids } } })
      await prisma.organizationMember.deleteMany({ where: { userId: { in: ids } } })
      await prisma.user.deleteMany({ where: { id: { in: ids } } })
    }
  })

const base = (fixture: MetaFixture, endpointId = fixture.facebookEndpointId) => `/api/comms/endpoints/${endpointId}`

const liveAgents = (fixture: MetaFixture) => fixture.prisma.agentTrigger.findMany({
  where: { eventName: 'clients.customer_message', scopeRef: fixture.facebookEndpointId, enabled: true, status: 'active' },
  select: { agentId: true },
}).then((rows) => rows.map((row) => row.agentId))

databaseTest('a manager installs, replaces, stops and turns back on the channel\'s responding agent', async () => {
  await withAgents(async (fixture, agents) => {
    const app = agentApp(fixture)
    try {
      const empty = await app.inject({ method: 'GET', url: `${base(fixture)}/agent` })
      assert.equal(empty.statusCode, 200, empty.body)
      assert.deepEqual(empty.json().data, { agent: null, roomChannelId: null })
      const candidates = await app.inject({ method: 'GET', url: `${base(fixture)}/agent-candidates` })
      assert.deepEqual(candidates.json().data.agents.map((agent: { name: string }) => agent.name), ['Juno', 'Mira'],
        'team agents the viewer may see, never a system, archived, foreign or private one')

      const installed = await app.inject(mutation('PUT', `${base(fixture)}/agent`, { agentId: agents.juno, mode: 'automatic' }))
      assert.equal(installed.statusCode, 200, installed.body)
      const juno = installed.json().data
      assert.deepEqual([juno.agentId, juno.mode, juno.state, juno.installedBy.userId, juno.triggerPath],
        [agents.juno, 'automatic', 'live', fixture.memberId, `/admin/automations/triggers/${juno.triggerId}`])
      const read = (await app.inject({ method: 'GET', url: `${base(fixture)}/agent` })).json().data
      assert.ok(read.roomChannelId)
      assert.equal(read.agent.triggerId, juno.triggerId)
      assert.deepEqual((await app.inject({ method: 'GET', url: `${base(fixture)}/agent-candidates` })).json().data
        .agents.map((agent: { name: string }) => agent.name), ['Mira'], 'not the one answering now')

      // Replacing is one write: Juno stopped, Mira answering.
      const replaced = await app.inject(mutation('PUT', `${base(fixture)}/agent`, {
        agentId: agents.mira, mode: 'suggest', instructions: { general: 'Odpovídej česky, prosím.' },
      }))
      assert.equal(replaced.statusCode, 200, replaced.body)
      assert.deepEqual(await liveAgents(fixture), [agents.mira])

      const stopped = await app.inject(mutation('DELETE', `${base(fixture)}/agent`, { stop: true }))
      assert.deepEqual([stopped.statusCode, stopped.json().data], [200, { stopped: true }])
      assert.deepEqual(await liveAgents(fixture), [])
      const paused = (await app.inject({ method: 'GET', url: `${base(fixture)}/agent` })).json().data.agent
      assert.deepEqual([paused.agentId, paused.state, paused.instructions], [agents.mira, 'paused',
        { general: 'Odpovídej česky, prosím.' }])
      assert.deepEqual((await app.inject(mutation('DELETE', `${base(fixture)}/agent`, { stop: true }))).json().data,
        { stopped: false }, 'stopping twice is once')

      // Turn back on: the same values again.
      const back = await app.inject(mutation('PUT', `${base(fixture)}/agent`, {
        agentId: paused.agentId, mode: paused.mode, instructions: paused.instructions,
      }))
      assert.equal(back.statusCode, 200, back.body)
      assert.deepEqual([back.json().data.state, back.json().data.triggerId], ['live', paused.triggerId])
    } finally {
      await app.close()
    }
  })
})

databaseTest('the refusal table: not found, unavailable, not eligible, and malformed requests', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    const email = await prisma.commsEndpoint.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'email',
      externalAccountId: `support-${randomUUID()}@example.test`, label: 'Support', address: 'support@example.test',
      status: 'active',
      grants: { create: { userId: fixture.memberId, role: 'manager', grantedByUserId: fixture.memberId } },
    } })
    const app = agentApp(fixture)
    const put = (agentId: string, endpointId = fixture.facebookEndpointId, body: Record<string, unknown> = { mode: 'suggest' }) =>
      app.inject(mutation('PUT', `${base(fixture, endpointId)}/agent`, { agentId, ...body }))
    const code = async (response: Promise<{ statusCode: number; json: () => { error?: { code?: string } } }>) => {
      const answered = await response
      return [answered.statusCode, answered.json().error?.code]
    }
    try {
      assert.deepEqual(await code(put(agents.juno, email.id)), [409, 'AGENT_ACCESS_UNAVAILABLE'])
      assert.deepEqual(await code(put(agents.system)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.archived)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.foreign)), [404, 'NOT_FOUND'], 'another organisation\'s agent')
      assert.deepEqual(await code(put(agents.othersPrivate)), [404, 'NOT_FOUND'], 'an agent the manager may not see')
      assert.deepEqual(await code(put(randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'auto' })), [400, 'VALIDATION_ERROR'],
        'the access row\'s modes are gone')
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'on_request' })),
        [400, 'VALIDATION_ERROR'], '"Helps when asked" is not a record')
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'automatic', extra: true })),
        [400, 'VALIDATION_ERROR'])
      const noBody = await app.inject(mutation('DELETE', `${base(fixture)}/agent`, {}))
      assert.equal(noBody.statusCode, 400, 'stopping says so explicitly')
      const foreignOrigin = await app.inject({
        method: 'PUT', url: `${base(fixture)}/agent`,
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        payload: JSON.stringify({ agentId: agents.juno, mode: 'automatic' }),
      })
      assert.deepEqual([foreignOrigin.statusCode, foreignOrigin.json().error.code], [403, 'ORIGIN_FORBIDDEN'])
      await prisma.commsEndpoint.update({ where: { id: fixture.instagramEndpointId }, data: { status: 'disconnected' } })
      assert.deepEqual(await code(put(agents.juno, fixture.instagramEndpointId)), [409, 'AGENT_ACCESS_UNAVAILABLE'])
      assert.equal(await prisma.agentTrigger.count({ where: { agentId: { in: Object.values(agents) } } }), 0)
    } finally {
      await app.close()
    }
  })
})

databaseTest('someone who does not manage the channel is told it does not exist', async () => {
  await withAgents(async (fixture, agents) => {
    const manager = agentApp(fixture)
    await manager.inject(mutation('PUT', `${base(fixture)}/agent`, { agentId: agents.juno, mode: 'automatic' }))
    await manager.close()
    const outsider = agentApp(fixture, fixture.outsiderId)
    try {
      for (const request of [
        { method: 'GET' as const, url: `${base(fixture)}/agent` },
        { method: 'GET' as const, url: `${base(fixture)}/agent-candidates` },
        mutation('PUT', `${base(fixture)}/agent`, { agentId: agents.mira, mode: 'suggest' }),
        mutation('DELETE', `${base(fixture)}/agent`, { stop: true }),
      ]) {
        const answered = await outsider.inject(request)
        assert.deepEqual([answered.statusCode, answered.json().error.code], [404, 'NOT_FOUND'], request.url)
      }
      assert.deepEqual(await liveAgents(fixture), [agents.juno], 'nothing changed')
    } finally {
      await outsider.close()
    }
  })
})

/** The Triggers routes, signed in as whoever `as` names. */
const triggersApp = (fixture: MetaFixture) => {
  const as: { userId: string; roles: string[] } = { userId: fixture.memberId, roles: ['admin'] }
  const context = (): AuthorizedActionContext => ({
    actor: { actorId: as.userId, actorType: 'user', roles: as.roles },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: parseOrganizationId(fixture.organizationId) },
  })
  const app = Fastify({ logger: false })
  registerTriggerRoutes(app, {
    isTriggerAccessibleToActor: async () => as.roles.includes('owner'),
    isTriggerTargetWritableByActor: async () => true,
    parseHeaderValue: (value: unknown) => (typeof value === 'string' ? value : undefined),
    prisma: fixture.prisma,
    requireActorContext: () => context(),
    requireOwner: (actor: AuthorizedActionContext, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      if (actor.actor.roles?.includes('owner')) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Owner access required' } })
      return false
    },
    requireUserActor: () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
  } as unknown as Parameters<typeof registerTriggerRoutes>[1])
  return { app, as }
}

databaseTest('an owner installs through the Triggers page; the channel\'s manager reads the trigger, nobody else', async () => {
  await withAgents(async (fixture, agents, people) => {
    const { app, as } = triggersApp(fixture)
    try {
      Object.assign(as, { userId: people.owner, roles: ['owner'] })
      const created = await app.inject({
        method: 'POST', url: `/api/agents/${agents.juno}/triggers`,
        payload: { type: 'event', name: 'Clients: Harbour Books',
          config: { event: 'clients.customer_message', endpointId: fixture.facebookEndpointId, mode: 'suggest' } },
      })
      assert.equal(created.statusCode, 201, `an owner with no grant installs it: ${created.body}`)
      const triggerId = (created.json() as { data: { id: string } }).data.id
      const read = async (userId: string, roles: string[]) => {
        Object.assign(as, { userId, roles })
        const page = await app.inject({ method: 'GET', url: `/api/triggers/${triggerId}` })
        const history = await app.inject({ method: 'GET', url: `/api/triggers/${triggerId}/history` })
        return [page.statusCode, history.statusCode]
      }
      assert.deepEqual(await read(people.manager, ['member']), [200, 200], 'the channel\'s manager, not an owner')
      assert.deepEqual(await read(people.responder, ['member']), [404, 404])
      assert.deepEqual(await read(people.plain, ['member']), [404, 404])
      Object.assign(as, { userId: people.manager, roles: ['member'] })
      assert.equal((await app.inject({ method: 'PUT', url: `/api/triggers/${triggerId}`, payload: { name: 'x' } }))
        .statusCode, 403, 'reading it is not changing it: that is the channel page\'s')
    } finally {
      await app.close()
    }
  })
})

databaseTest('the activity room is read by the channel\'s people and its owners, never posted in, never read by the team', async () => {
  await withAgents(async (fixture, agents, people) => {
    const { prisma, organizationId } = fixture
    const manager = agentApp(fixture)
    await manager.inject(mutation('PUT', `${base(fixture)}/agent`, { agentId: agents.juno, mode: 'suggest' }))
    await manager.close()
    const { roomChannelId } = await prisma.commsEndpoint.findUniqueOrThrow({
      where: { id: fixture.facebookEndpointId }, select: { roomChannelId: true },
    })
    const thread = await prisma.thread.create({
      data: { channelId: roomChannelId!, agentId: agents.juno, title: 'Jana Nováková' }, select: { id: true },
    })
    const readsThread = async (userId: string) => (await findThreadForUser(prisma, thread.id, userId, organizationId)) !== null
    assert.equal(await readsThread(people.responder), true, 'a responder reads the agent\'s thread')
    assert.equal(await readsThread(people.manager), true)
    assert.equal(await readsThread(people.owner), true, 'an organisation owner')
    assert.equal(await readsThread(people.plain), false, 'a team member with no grant reads nothing of it')

    const roomRecord = (userId: string, isOrganizationAdmin: boolean) =>
      readChannelForViewer(prisma, { organizationId, userId, isOrganizationAdmin }, roomChannelId!)
    const read = await roomRecord(people.responder, false)
    assert.equal(read && 'channel' in read ? read.viewerIsMember : null, false, 'read, as a reader rather than a member')
    assert.equal(await roomRecord(people.plain, false), null, 'the room does not exist for the rest of the team')

    const listed = async (userId: string) => (await listChannelsForUser(prisma, userId, organizationId, undefined, false,
      { isOrganizationAdmin: false })).find((channel) => channel.id === roomChannelId)
    const room = await listed(people.responder)
    assert.ok(room, 'the room is in a reader\'s channel list')
    assert.equal(room.viewerCanPost, false)
    assert.equal(await listed(people.plain), undefined, 'and in nobody else\'s')

    // Posting stays the agent's and its approval cards'.
    const app = Fastify({ logger: false })
    registerCreateThreadMessageRoute(app, {
      prisma,
      requireActorContext: () => ({
        actor: { actorId: people.responder, actorType: 'user', roles: ['member'] },
        actionContext: { requestId: randomUUID() },
        tenant: { organizationId: parseOrganizationId(organizationId) },
      }),
    } as unknown as Parameters<typeof registerCreateThreadMessageRoute>[1])
    try {
      const posted = await app.inject({
        method: 'POST', url: `/api/threads/${thread.id}/messages`, payload: { content: 'Buď k ní milejší 🙂' },
      })
      assert.deepEqual([posted.statusCode, posted.json().error.code], [403, 'CLIENT_CHANNEL_ROOM_READ_ONLY'])
      assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
    } finally {
      await app.close()
    }
  })
})
