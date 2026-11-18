import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import pg from 'pg'
import {
  ChannelSupervisionSchema,
  MeResponseSchema,
  MemberSupervisionSchema,
  SupervisedConversationListSchema,
  SupervisedMemoryListSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createLivePersonDisplayResolver, readMemberSupervision, writeMemberSupervision } from '@nessie/team-admin'

import type { SessionTokenClaims } from '../src/auth/session.js'
import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { buildMeResponse } from '../src/services/auth.js'
import { loadReadableCard } from '../src/services/agent-cards.js'
import { resolveMemoryReadableScopeKeys } from '../src/services/memory-gate.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { cleanSupervision, seedSupervision, type SupervisionFixture } from './member-supervision-fixture.js'

/**
 * The supervised member (docs/standards/member-supervision.md), against a real
 * database: who may mark, who may read, what is readable, and every refusal
 * the capability owes. Each refusal names the guard it proves; the gate's
 * focused-gates file records the mutation that removes it and the test that
 * then fails.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const personDisplays = createLivePersonDisplayResolver()

const appAs = (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const app = Fastify()
  registerMemberSupervisionRoutes(app, {
    prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined, personDisplays,
  } as never)
  return app
}

const call = async (prisma: PrismaClient, actor: AuthorizedActionContext, method: 'GET' | 'PUT', url: string,
  payload?: unknown) => {
  const app = appAs(prisma, actor)
  try {
    const response = await app.inject({ method, url, ...(payload ? { payload: payload as object } : {}) })
    return { status: response.statusCode, body: response.json() as { data?: unknown; error?: { code: string } } }
  } finally {
    await app.close()
  }
}

/** Marked before the fixture's conversations were held (`markedAt`), so they are readable. */
const supervise = (prisma: PrismaClient, fixture: SupervisionFixture, userId: string, supervised = true) =>
  writeMemberSupervision(prisma, {
    organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId, supervised,
    ageBand: supervised ? '8-9' : null, updatedByUserId: fixture.users.admin, now: fixture.markedAt,
  })

const conversationsOf = (userId: string) => `/api/people/${userId}/supervision/conversations`
const messagesOf = (userId: string, threadId: string) =>
  `/api/people/${userId}/supervision/conversations/${threadId}/messages`

databaseTest('supervision: marking, reading and every refusal', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seedSupervision(prisma, suffix)
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.$disconnect()
  })
  const { actors, users, rooms } = fixture

  await t.test('an admin marks an ordinary member, and the change is audited with who and when', async () => {
    const response = await call(prisma, actors.admin, 'PUT', `/api/people/${users.child}/supervision`,
      { supervised: true, ageBand: '8-9' })
    assert.equal(response.status, 200)
    assert.deepEqual(MemberSupervisionSchema.parse(response.body.data),
      { userId: users.child, supervised: true, ageBand: '8-9' })
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: fixture.organizationId, action: 'member.supervision.marked', resourceId: users.child },
    })
    assert.equal(audit?.actorId, users.admin)
    assert.equal(audit?.teamId, fixture.teamOneId)
    assert.ok(audit?.createdAt instanceof Date)
    // The mark is this team's: team two does not supervise the same person.
    assert.equal(await readMemberSupervision(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamTwoId, userId: users.child,
    }), null)
  })

  await t.test('a mark made now opens nothing the member said before it', async () => {
    // The route's mark records its time; every conversation of the fixture is older.
    const since = (await readMemberSupervision(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId: users.child,
    }))?.since
    assert.ok(since && Date.now() - new Date(since).getTime() < 60_000, `marked just now: ${since}`)
    const list = await call(prisma, actors.admin, 'GET', conversationsOf(users.child))
    assert.equal(list.status, 200)
    assert.deepEqual(SupervisedConversationListSchema.parse(list.body.data).items, [])
    const read = await call(prisma, actors.admin, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.data, [])
    const memories = await call(prisma, actors.admin, 'GET', `/api/people/${users.child}/supervision/memories`)
    assert.deepEqual(SupervisedMemoryListSchema.parse(memories.body.data).items, [])
    // From here on the child was marked before these conversations were held.
    await supervise(prisma, fixture, users.child, false)
    await supervise(prisma, fixture, users.child)
  })

  await t.test('nobody marks themselves, an admin, or anyone while not an admin', async () => {
    const self = await call(prisma, actors.admin, 'PUT', `/api/people/${users.admin}/supervision`, { supervised: true })
    assert.equal(self.status, 403)
    assert.equal(self.body.error?.code, 'SUPERVISION_REFUSED')
    // The panel is told why: themselves, before anything about their role.
    const ownPanel = await call(prisma, actors.admin, 'GET', `/api/people/${users.admin}/supervision`)
    assert.equal(MemberSupervisionSchema.parse(ownPanel.body.data).refusal, 'self')
    const otherAdmin = await call(prisma, actors.admin, 'PUT', `/api/people/${users.otherTeamAdmin}/supervision`,
      { supervised: true })
    // Not in team one at all; an admin who is in it is refused as an administrator.
    assert.equal(otherAdmin.status, 404)
    await prisma.teamMember.create({ data: { teamId: fixture.teamOneId, userId: users.otherTeamAdmin, role: 'admin' } })
    const adminTarget = await call(prisma, actors.admin, 'PUT', `/api/people/${users.otherTeamAdmin}/supervision`,
      { supervised: true })
    assert.equal(adminTarget.status, 403)
    assert.equal(adminTarget.body.error?.code, 'SUPERVISION_REFUSED')
    await prisma.teamMember.deleteMany({ where: { teamId: fixture.teamOneId, userId: users.otherTeamAdmin } })
    const byMember = await call(prisma, actors.member, 'PUT', `/api/people/${users.sibling}/supervision`,
      { supervised: true })
    assert.equal(byMember.status, 403)
    assert.equal(await readMemberSupervision(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId: users.sibling,
    }), null)
  })

  await t.test('the team admin reads the conversations with agents, and no people-only room', async () => {
    const response = await call(prisma, actors.admin, 'GET', conversationsOf(users.child))
    assert.equal(response.status, 200, JSON.stringify(response.body))
    const list = SupervisedConversationListSchema.parse(response.body.data)
    const threads = new Set(list.items.map((item) => item.threadId))
    assert.ok(threads.has(rooms.childWithAgent.threadId))
    assert.ok(threads.has(rooms.group.threadId))
    assert.ok(threads.has(rooms.lateAgent.threadId))
    assert.equal(threads.has(rooms.peopleOnly.threadId), false)
    assert.equal(threads.has(rooms.childInTeamTwo.threadId), false)
    assert.equal(list.items.find((item) => item.threadId === rooms.childWithAgent.threadId)?.kind, 'agent')
    assert.equal(list.items.find((item) => item.threadId === rooms.group.threadId)?.kind, 'group')
    // An ordinary agent is named as itself; only the member's own assistant is flagged for a screen to rename.
    assert.deepEqual(list.items.flatMap((item) => item.agents.map((agent) => agent.personalAssistant)),
      list.items.flatMap((item) => item.agents.map(() => false)))

    const messages = await call(prisma, actors.admin, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(messages.status, 200)
    const contents = (messages.body.data as Array<{ content: string }>).map((message) => message.content)
    assert.ok(contents.includes(`What is seven times eight? ${fixture.short}`))
  })

  await t.test('a room that gained an agent is readable only from that moment', async () => {
    const messages = await call(prisma, actors.admin, 'GET', messagesOf(users.child, rooms.lateAgent.threadId))
    assert.equal(messages.status, 200, JSON.stringify(messages.body))
    const contents = (messages.body.data as Array<{ content: string }>).map((message) => message.content)
    assert.deepEqual(contents, [`after-the-agent-${fixture.short}`])
  })

  await t.test('an admin reading a people-only conversation of a supervised member is refused', async () => {
    const response = await call(prisma, actors.admin, 'GET', messagesOf(users.child, rooms.peopleOnly.threadId))
    assert.equal(response.status, 404)
    assert.ok(!JSON.stringify(response.body).includes('people-only-secret'))
  })

  await t.test('an admin of another team in the same organisation is refused', async () => {
    const list = await call(prisma, actors.otherTeamAdmin, 'GET', conversationsOf(users.child))
    // The child is in team two too, but team two does not supervise them.
    assert.equal(list.status, 403)
    assert.equal(list.body.error?.code, 'MEMBER_NOT_SUPERVISED')
    const read = await call(prisma, actors.otherTeamAdmin, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 403)
    // Standing in team two, the same admin reaches nothing of team one's either.
    const sameAdmin = await call(prisma, actors.adminInTeamTwo, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(sameAdmin.status, 403)
  })

  await t.test('an admin of another organisation is refused', async () => {
    const list = await call(prisma, actors.otherOrgAdmin, 'GET', conversationsOf(users.child))
    assert.equal(list.status, 404)
    const read = await call(prisma, actors.otherOrgAdmin, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 404)
  })

  await t.test('an ordinary member of the same team is refused', async () => {
    const list = await call(prisma, actors.member, 'GET', conversationsOf(users.child))
    assert.equal(list.status, 403)
    assert.equal(list.body.error?.code, 'SUPERVISION_READ_REFUSED')
    const read = await call(prisma, actors.member, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 403)
  })

  await t.test('a supervised member reading another supervised member is refused', async () => {
    await supervise(prisma, fixture, users.sibling)
    const read = await call(prisma, actors.sibling, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 403)
    const memories = await call(prisma, actors.sibling, 'GET', `/api/people/${users.child}/supervision/memories`)
    assert.equal(memories.status, 403)
  })

  await t.test('an admin reading an unsupervised member is refused', async () => {
    const list = await call(prisma, actors.admin, 'GET', conversationsOf(users.unsupervised))
    assert.equal(list.status, 403)
    assert.equal(list.body.error?.code, 'MEMBER_NOT_SUPERVISED')
    const read = await call(prisma, actors.admin, 'GET',
      messagesOf(users.unsupervised, rooms.unsupervisedWithAgent.threadId))
    assert.equal(read.status, 403)
    // Naming a supervised member does not open another person's conversation.
    const wrongMember = await call(prisma, actors.admin, 'GET',
      messagesOf(users.child, rooms.unsupervisedWithAgent.threadId))
    assert.equal(wrongMember.status, 404)
  })

  await t.test('the read grants nothing else: no write, reaction, card answer or recall', async () => {
    const reader = { organizationId: fixture.organizationId, teamId: fixture.teamOneId }
    // Posting, reacting and editing all open the thread through this one gate first.
    assert.equal(await findThreadForUser(prisma, rooms.childWithAgent.threadId, users.admin,
      reader.organizationId, reader.teamId, undefined, undefined, actors.admin), null)
    assert.equal(await findThreadForUser(prisma, rooms.group.threadId, users.admin,
      reader.organizationId, reader.teamId, undefined, undefined, actors.admin), null)
    // A card is answered only by somebody who can read its message.
    assert.equal(await loadReadableCard(prisma, {
      cardId: fixture.cardId, ...reader, userId: users.admin, sourceActor: actors.admin,
    }), null)
    // The reader gained no membership and no presence.
    assert.equal(await prisma.channelMember.count({
      where: { userId: users.admin, channelId: { in: Object.values(rooms).map((room) => room.channelId) } },
    }), 0)
    // An agent working in the admin's own conversation never recalls from the child's rooms.
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
    try {
      const keys = await resolveMemoryReadableScopeKeys(prisma, pool, {
        agentId: fixture.agentId, ...reader, userId: users.admin, sourceActor: actors.admin,
      })
      for (const room of [rooms.childWithAgent, rooms.group, rooms.lateAgent]) {
        assert.equal(keys.includes(`channel:${room.channelId}`), false)
      }
    } finally {
      await pool.end()
    }
  })

  await t.test('what agents remembered is read on the same terms', async () => {
    const response = await call(prisma, actors.admin, 'GET', `/api/people/${users.child}/supervision/memories`)
    assert.equal(response.status, 200)
    const ids = SupervisedMemoryListSchema.parse(response.body.data).items.map((item) => item.id)
    assert.ok(ids.includes(fixture.memoryIds.memory))
    assert.equal(ids.includes(fixture.memoryIds.peopleOnly), false)
    const byMember = await call(prisma, actors.member, 'GET', `/api/people/${users.child}/supervision/memories`)
    assert.equal(byMember.status, 403)
  })

  await t.test('the room tells everyone in it, and a people-only room says nothing', async () => {
    const inRoom = await call(prisma, actors.sibling, 'GET', `/api/channels/${rooms.group.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(inRoom.body.data).readableBySupervisors, true)
    const ownRoom = await call(prisma, actors.child, 'GET', `/api/channels/${rooms.childWithAgent.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(ownRoom.body.data).readableBySupervisors, true)
    const people = await call(prisma, actors.child, 'GET', `/api/channels/${rooms.peopleOnly.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(people.body.data).readableBySupervisors, false)
    // Somebody outside a private room learns nothing about it.
    const outsider = await call(prisma, actors.member, 'GET', `/api/channels/${rooms.childWithAgent.channelId}/supervision`)
    assert.equal(outsider.status, 404)
  })

  await t.test('/api/auth/me tells the member they are supervised', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: users.child } })
    const claims: SessionTokenClaims = {
      exp: 1_700_086_400, iat: 1_700_000_000, org: fixture.organizationId, proj: fixture.organizationId,
      providerId: 'local', providerType: 'local-bootstrap', roles: ['member'], sid: 'session-1', sub: users.child,
      team: fixture.teamOneId,
    }
    const config = { auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false }, mode: 'local' } as
      Parameters<typeof buildMeResponse>[3]
    const me = MeResponseSchema.parse(await buildMeResponse(prisma, user, claims, config))
    assert.equal(me.context.supervised, true)
    const inTeamTwo = MeResponseSchema.parse(await buildMeResponse(prisma, user, { ...claims, team: fixture.teamTwoId }, config))
    assert.equal(inTeamTwo.context.supervised, false)
  })

  await t.test('after the mark is removed, nothing is readable', async () => {
    const unmark = await call(prisma, actors.admin, 'PUT', `/api/people/${users.child}/supervision`, { supervised: false })
    assert.equal(unmark.status, 200)
    assert.equal(MemberSupervisionSchema.parse(unmark.body.data).supervised, false)
    assert.ok(await prisma.auditLog.findFirst({
      where: { organizationId: fixture.organizationId, action: 'member.supervision.unmarked', resourceId: users.child },
    }))
    const list = await call(prisma, actors.admin, 'GET', conversationsOf(users.child))
    assert.equal(list.status, 403)
    const read = await call(prisma, actors.admin, 'GET', messagesOf(users.child, rooms.childWithAgent.threadId))
    assert.equal(read.status, 403)
    const memories = await call(prisma, actors.admin, 'GET', `/api/people/${users.child}/supervision/memories`)
    assert.equal(memories.status, 403)
    const notice = await call(prisma, actors.child, 'GET', `/api/channels/${rooms.childWithAgent.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(notice.body.data).readableBySupervisors, false)
  })

  await t.test('a member promoted to admin after being marked is read by nobody', async () => {
    await supervise(prisma, fixture, users.child)
    await prisma.organizationMember.updateMany({
      where: { organizationId: fixture.organizationId, userId: users.child }, data: { role: 'admin' },
    })
    const read = await call(prisma, actors.admin, 'GET', conversationsOf(users.child))
    assert.equal(read.status, 403)
    assert.equal(read.body.error?.code, 'SUPERVISION_READ_REFUSED')
    await prisma.organizationMember.updateMany({
      where: { organizationId: fixture.organizationId, userId: users.child }, data: { role: 'member' },
    })
  })
})
