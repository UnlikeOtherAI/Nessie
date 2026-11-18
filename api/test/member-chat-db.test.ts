import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  ChannelSupervisionSchema,
  sharedAgentDmKey,
  SupervisedConversationListSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createUoaHumanAdmission, isAgentAccessibleToActor, prepareActorHumanAuthority } from '@nessie/runtime'
import {
  createAgentRecord,
  createLivePersonDisplayResolver,
  listAgentsForUser,
  setMemberAllowedAgents,
  writeMemberSupervision,
} from '@nessie/team-admin'

import { sendApiError } from '../src/lib/api.js'
import { registerAgentConfigurationRoutes } from '../src/routes/agent-configuration-routes.js'
import { registerChannelRoutes } from '../src/routes/channels.js'
import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { cleanSupervision, seedSupervision, type SupervisionFixture } from './member-supervision-fixture.js'

/**
 * "Members may start a chat" (docs/standards/agent-ownership.md → "Members
 * may start a chat"), through the real conversation, agent-update and
 * supervision routes against a real database. Every refusal names the guard it
 * proves; docs/testing/focused-gates/family-member-chat.md records the mutation
 * that removes each and the assertion that then fails. Cleanup is scoped to the
 * fixture's own organisations.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const personDisplays = createLivePersonDisplayResolver()

type Body = { data?: Record<string, unknown>; error?: { code: string; message: string } }

const channelsApp = (prisma: PrismaClient, actors: Record<string, AuthorizedActionContext>) => {
  const app = Fastify({ logger: false })
  registerChannelRoutes(app, {
    prisma,
    requireActorContext: (request: FastifyRequest) => actors[String(request.headers['x-test-actor'])]!,
    // The production gate, restated as the other route harnesses do: owner or admin role.
    requireOrgAdmin: (actorContext: AuthorizedActionContext, reply: FastifyReply) => {
      const roles = actorContext.actor.roles ?? []
      if (roles.includes('owner') || roles.includes('admin')) return true
      sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } as unknown as Parameters<typeof registerChannelRoutes>[1])
  return app
}

const start = async (app: ReturnType<typeof channelsApp>, actor: string,
  body: { agentIds?: string[]; userIds?: string[] }) => {
  const response = await app.inject({ headers: { 'x-test-actor': actor }, method: 'POST',
    payload: { agentIds: body.agentIds ?? [], userIds: body.userIds ?? [] }, url: '/api/channels/conversations' })
  return { status: response.statusCode, body: response.json() as Body }
}

const supervisionCall = async (prisma: PrismaClient, actor: AuthorizedActionContext, url: string) => {
  const app = Fastify()
  registerMemberSupervisionRoutes(app, { prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined,
    personDisplays } as never)
  try {
    const response = await app.inject({ method: 'GET', url })
    return { status: response.statusCode, body: response.json() as Body }
  } finally {
    await app.close()
  }
}

/** `PUT /api/agents/:agentId` as a person, through the route and its real authority. */
const updateAs = async (prisma: PrismaClient, fixture: SupervisionFixture, userId: string, role: 'admin' | 'member',
  agentId: string, body: Record<string, unknown>) => {
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamOneId },
    actionContext: { requestId: `member-chat-${randomUUID()}`, teamId: fixture.teamOneId },
  })
  const prepared = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma, { uoaConfigured: false }), actor)
  assert.ok(prepared.actorContext)
  const app = Fastify()
  registerAgentConfigurationRoutes(app, {
    prisma, config: { model: {} }, requireActorContext: () => prepared.actorContext,
    isAgentAccessibleToActor: (actorContext: AuthorizedActionContext, id: string) =>
      isAgentAccessibleToActor(prisma, actorContext, id),
    realtimeHub: { publishWs: async () => undefined },
  } as unknown as Parameters<typeof registerAgentConfigurationRoutes>[1],
  {} as Parameters<typeof registerAgentConfigurationRoutes>[2])
  try {
    const response = await app.inject({ method: 'PUT', payload: body, url: `/api/agents/${agentId}` })
    return { status: response.statusCode, body: response.json() as Body }
  } finally {
    await app.close()
  }
}

databaseTest('a member starts their own chat with an agent whose members may start one, and nothing else',
  async (t) => {
    const prisma = new PrismaClient()
    const fixture = await seedSupervision(prisma, randomUUID())
    t.after(async () => {
      await cleanSupervision(prisma, fixture)
      await prisma.$disconnect()
    })
    const { actors, users, rooms } = fixture
    const team = { organizationId: fixture.organizationId, teamId: fixture.teamOneId }
    const agent = (name: string, over: { membersMayStartChat?: boolean; teamId?: string; ownerUserId?: string;
      visibility?: 'private' | 'team' } = {}) =>
      createAgentRecord(prisma, {
        name: `${name} ${fixture.short}`, organizationId: fixture.organizationId, role: 'helper',
        teamId: over.teamId ?? fixture.teamOneId, ownerUserId: over.ownerUserId ?? users.admin,
        ...(over.membersMayStartChat ? { membersMayStartChat: true } : {}),
        ...(over.visibility ? { visibility: over.visibility } : {}),
      })
    const lingo = await agent('Lingo', { membersMayStartChat: true })
    const basil = await agent('Basil', { membersMayStartChat: true })
    const plain = await agent('Ops')
    const elsewhere = await agent('Coach', { membersMayStartChat: true, teamId: fixture.teamTwoId })
    const app = channelsApp(prisma, actors)
    t.after(() => app.close())
    const channelsOf = () => prisma.channel.count({ where: { organizationId: fixture.organizationId } })

    await t.test('the column is off for an agent made without it, as for every agent the migration met', async () => {
      const columns = await prisma.$queryRaw<Array<{ column_default: string; is_nullable: string }>>`
        SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_name = 'agents' AND column_name = 'members_may_start_chat'`
      assert.deepEqual(columns, [{ column_default: 'false', is_nullable: 'NO' }])
      const stored = await prisma.agent.findUniqueOrThrow({ where: { id: plain.id }, select: { membersMayStartChat: true } })
      assert.equal(stored.membersMayStartChat, false)
      assert.equal(plain.dmAddressable, undefined)
      assert.equal(lingo.dmAddressable, true)
    })

    await t.test('a member opens their own one-to-one conversation, and the same one again', async () => {
      const first = await start(app, 'member', { agentIds: [lingo.id] })
      assert.equal(first.status, 201, JSON.stringify(first.body))
      const channelId = String(first.body.data?.id)
      const room = await prisma.channel.findUniqueOrThrow({ where: { id: channelId }, select: {
        dmKey: true, teamId: true, type: true,
        agentBindings: { select: { agentId: true } }, members: { select: { userId: true } },
      } })
      assert.equal(room.type, 'dm')
      assert.equal(room.teamId, fixture.teamOneId)
      assert.equal(room.dmKey, sharedAgentDmKey({ ...team, agentId: lingo.id, userId: users.member }))
      assert.deepEqual(room.members.map((member) => member.userId), [users.member])
      assert.deepEqual(room.agentBindings.map((binding) => binding.agentId), [lingo.id])
      const before = await channelsOf()
      const again = await start(app, 'member', { agentIds: [lingo.id] })
      assert.equal(again.status, 201)
      assert.equal(again.body.data?.id, channelId, 'opened, not duplicated')
      assert.equal(await channelsOf(), before)
    })

    await t.test('guard: the fact — an agent without it is still an admin\'s to place', async () => {
      const before = await channelsOf()
      const refused = await start(app, 'member', { agentIds: [plain.id] })
      assert.equal(refused.status, 403)
      assert.equal(refused.body.error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
      assert.equal(await channelsOf(), before, 'nothing written')
      // An admin keeps what they had.
      assert.equal((await start(app, 'admin', { agentIds: [plain.id] })).status, 201)
    })

    await t.test('guard: one to one — nobody else and no other agent at creation', async () => {
      const before = await channelsOf()
      for (const body of [
        { agentIds: [lingo.id], userIds: [users.sibling] },
        { agentIds: [lingo.id, basil.id] },
        { agentIds: [lingo.id, plain.id] },
      ]) {
        const refused = await start(app, 'member', body)
        assert.equal(refused.status, 403, JSON.stringify(body))
        assert.equal(refused.body.error?.code, 'AGENT_CONVERSATION_ONE_TO_ONE_ONLY')
        assert.match(refused.body.error?.message ?? '', /on its own/u)
      }
      assert.equal(await channelsOf(), before, 'nothing written')
      // An admin may still place it in a conversation with other people.
      const group = await start(app, 'admin', { agentIds: [lingo.id], userIds: [users.sibling] })
      assert.equal(group.status, 201, JSON.stringify(group.body))
    })

    await t.test('guard: the team — an agent of another team is neither listed nor reached', async () => {
      const listed = await listAgentsForUser(prisma, users.member, fixture.organizationId, fixture.teamOneId, false)
      assert.equal(listed.some((entry) => entry.id === elsewhere.id), false)
      const refused = await start(app, 'member', { agentIds: [elsewhere.id] })
      assert.equal(refused.status, 403)
      assert.equal(refused.body.error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
    })

    await t.test('a supervised member is offered and reaches only an agent on their list, still supervised', async () => {
      await writeMemberSupervision(prisma, { ...team, userId: users.child, supervised: true, ageBand: '8-9',
        updatedByUserId: users.admin })
      await setMemberAllowedAgents(prisma, { ...team, userId: users.child },
        { userId: users.admin, requestId: 'member-chat' }, [basil.id])
      const listed = await listAgentsForUser(prisma, users.child, fixture.organizationId, fixture.teamOneId, false)
      assert.equal(listed.some((entry) => entry.id === lingo.id), false, 'not offered: not on the list')
      assert.equal(listed.find((entry) => entry.id === basil.id)?.dmAddressable, true)
      // Guard: the allowed list, refused in its own words.
      const refused = await start(app, 'child', { agentIds: [lingo.id] })
      assert.equal(refused.status, 403)
      assert.equal(refused.body.error?.code, 'AGENT_NOT_ALLOWED')
      const opened = await start(app, 'child', { agentIds: [basil.id] })
      assert.equal(opened.status, 201, JSON.stringify(opened.body))
      const channelId = String(opened.body.data?.id)

      // Supervised like any other conversation with an agent: the notice, and the supervisors' read.
      const notice = await supervisionCall(prisma, actors.child, `/api/channels/${channelId}/supervision`)
      assert.equal(notice.status, 200)
      assert.equal(ChannelSupervisionSchema.parse(notice.body.data).readableBySupervisors, true)
      const thread = await prisma.thread.findFirstOrThrow({ where: { channelId }, select: { id: true } })
      await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: users.child,
        content: `kolik je sedm krát osm ${fixture.short}` } })
      const read = await supervisionCall(prisma, actors.admin, `/api/people/${users.child}/supervision/conversations`)
      assert.equal(read.status, 200, JSON.stringify(read.body))
      const items = SupervisedConversationListSchema.parse(read.body.data).items
      assert.equal(items.find((item) => item.threadId === thread.id)?.kind, 'agent')
    })

    await t.test('the list and the route agree for every member and every agent', async () => {
      for (const [actor, userId] of [['member', users.member], ['sibling', users.sibling], ['child', users.child]] as const) {
        const listed = await listAgentsForUser(prisma, userId, fixture.organizationId, fixture.teamOneId, false)
        for (const candidate of [lingo, basil, plain, elsewhere]) {
          const offered = listed.find((entry) => entry.id === candidate.id)?.dmAddressable === true
          const started = await start(app, actor, { agentIds: [candidate.id] })
          assert.equal(started.status === 201, offered, `${actor} and ${candidate.name}`)
        }
      }
    })

    await t.test('only someone who may edit the agent changes the fact, and the change is audited', async () => {
      // A person-owned agent the sibling can see (it works in their group room) but does not own.
      const owned = await agent('Tick', { ownerUserId: users.member })
      await prisma.agentBinding.create({ data: { agentId: owned.id, channelId: rooms.group.channelId } })
      const bySibling = await updateAs(prisma, fixture, users.sibling, 'member', owned.id, { membersMayStartChat: true })
      assert.equal(bySibling.status, 403, JSON.stringify(bySibling.body))
      const byOwner = await updateAs(prisma, fixture, users.member, 'member', owned.id, { membersMayStartChat: true })
      assert.equal(byOwner.status, 200, JSON.stringify(byOwner.body))
      assert.equal(byOwner.body.data?.membersMayStartChat, true)
      const byAdmin = await updateAs(prisma, fixture, users.admin, 'admin', owned.id, { membersMayStartChat: false })
      assert.equal(byAdmin.status, 200)
      assert.equal(byAdmin.body.data?.membersMayStartChat, undefined)
      const audits = await prisma.auditLog.findMany({ where: { organizationId: fixture.organizationId,
        action: 'agent.updated', resourceId: owned.id }, orderBy: { createdAt: 'asc' } })
      assert.deepEqual(audits.map((row) => [row.actorId, (row.metadata as { enabled?: boolean }).enabled]),
        [[users.member, true], [users.admin, false]])

      // A team-owned agent a member sees only because members may start a chat with it is not theirs to change.
      const shared = await prisma.agent.update({ where: { id: lingo.id }, data: { ownerUserId: null } })
      const byMember = await updateAs(prisma, fixture, users.unsupervised, 'member', shared.id,
        { membersMayStartChat: false, name: `Renamed ${fixture.short}` })
      assert.equal(byMember.status, 404)
      const after = await prisma.agent.findUniqueOrThrow({ where: { id: lingo.id } })
      assert.equal(after.membersMayStartChat, true)
      assert.equal(after.name, lingo.name)

      // A private agent is its owner's alone.
      const own = await agent('Pirate', { ownerUserId: users.member, visibility: 'private' })
      const privateRefused = await updateAs(prisma, fixture, users.member, 'member', own.id, { membersMayStartChat: true })
      assert.equal(privateRefused.status, 400)
      assert.equal(privateRefused.body.error?.code, 'AGENT_MEMBER_CHAT_TEAM_ONLY')
    })
  })
