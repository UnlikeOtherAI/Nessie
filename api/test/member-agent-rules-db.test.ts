import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import {
  agentHoursState,
  ChannelSupervisionSchema,
  GuidanceLineSchema,
  MemberAgentHoursSchema,
  MemberAllowedAgentsSchema,
  MemberGuidanceSchema,
  OwnAgentHoursSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createLivePersonDisplayResolver, listAgentsForUser, writeMemberSupervision } from '@nessie/team-admin'

import { refuseAgentsNotAllowedForMember } from '../src/lib/member-agent-allowance.js'
import { registerMemberAgentHoursRoutes } from '../src/routes/member-agent-hours.js'
import { registerMemberGuidanceRoutes } from '../src/routes/member-guidance.js'
import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { cleanSupervision, seedSupervision, type SupervisionFixture } from './member-supervision-fixture.js'

/**
 * A member's agent rules (docs/standards/member-agent-rules.md) through their
 * routes, against a real database: guidance, the supervised members' list,
 * agent hours and the agents a supervised member may use — who may write
 * them, that the member never reads the text, and that the allowed list
 * narrows what the member can pick and open. Every refusal names the guard
 * it proves; `docs/testing/focused-gates/family-rules.md` records the
 * mutation that removes each and the test that then fails.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const personDisplays = createLivePersonDisplayResolver()

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const call = async (prisma: PrismaClient, actor: AuthorizedActionContext, method: Method, url: string,
  payload?: unknown) => {
  const app = Fastify()
  const deps = { prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined, personDisplays } as never
  registerMemberGuidanceRoutes(app, deps)
  registerMemberAgentHoursRoutes(app, deps)
  registerMemberSupervisionRoutes(app, deps)
  app.post('/test/agents/:agentId/open', async (request, reply) => {
    const { agentId } = request.params as { agentId: string }
    if (await refuseAgentsNotAllowedForMember(prisma, reply, actor, [agentId])) return reply
    return { data: { opened: agentId } }
  })
  try {
    const response = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) })
    return { status: response.statusCode, raw: response.body,
      body: response.json() as { data?: unknown; error?: { code: string } } }
  } finally {
    await app.close()
  }
}

const supervise = (prisma: PrismaClient, fixture: SupervisionFixture, userId: string, supervised = true) =>
  writeMemberSupervision(prisma, {
    organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId, supervised,
    ageBand: supervised ? '8-9' : null, updatedByUserId: fixture.users.admin,
  })

const hours = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '07:00', end: '20:00', timeZone: 'Europe/Prague' }

databaseTest('member agent rules: who may write them, and that the member never reads them', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedSupervision(prisma, randomUUID())
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.$disconnect()
  })
  const { actors, users, rooms } = fixture
  const guidanceOf = (userId: string) => `/api/v1/identity/people/${userId}/guidance`
  await supervise(prisma, fixture, users.child)

  await t.test('an admin adds guidance for an ordinary member, kept as written, audited without its text', async () => {
    const czech = await call(prisma, actors.admin, 'POST', guidanceOf(users.child), { text: 'Dávej nápovědy, ne odpovědi.' })
    assert.equal(czech.status, 201)
    const line = GuidanceLineSchema.parse(czech.body.data)
    assert.equal(line.text, 'Dávej nápovědy, ne odpovědi.')
    assert.equal(line.agentId, null)
    const forDigit = await call(prisma, actors.admin, 'POST', guidanceOf(users.child),
      { text: "Don't discuss diets or weight. Tell him to ask us.", agentId: fixture.agentId })
    assert.equal(forDigit.status, 201)
    const read = MemberGuidanceSchema.parse((await call(prisma, actors.admin, 'GET', guidanceOf(users.child))).body.data)
    assert.deepEqual(read.lines.map((entry) => entry.text),
      ['Dávej nápovědy, ne odpovědi.', "Don't discuss diets or weight. Tell him to ask us."])
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: fixture.organizationId, action: 'member.guidance.added', resourceId: users.child },
      orderBy: { createdAt: 'desc' },
    })
    assert.equal(audit?.actorId, users.admin)
    assert.ok(!JSON.stringify(audit?.metadata).includes('diets'))
  })

  await t.test('the member never reads the text: refused here, and only told that guidance exists', async () => {
    const own = await call(prisma, actors.child, 'GET', guidanceOf(users.child))
    assert.equal(own.status, 403)
    assert.ok(!own.raw.includes('nápovědy'))
    const notice = await call(prisma, actors.child, 'GET', `/api/v1/identity/channels/${rooms.childWithAgent.channelId}/supervision`)
    assert.equal(notice.status, 200)
    assert.equal(ChannelSupervisionSchema.parse(notice.body.data).guidanceForYou, true)
    assert.ok(!notice.raw.includes('nápovědy') && !notice.raw.includes('diets'))
    // The sibling has no guidance of their own in the same group.
    const sibling = await call(prisma, actors.sibling, 'GET', `/api/v1/identity/channels/${rooms.group.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(sibling.body.data).guidanceForYou, false)
  })

  await t.test('nobody but one of the team\'s admins writes it, for an ordinary member of their own team', async () => {
    const post = (actor: AuthorizedActionContext, userId: string) =>
      call(prisma, actor, 'POST', guidanceOf(userId), { text: 'Mluv česky.' })
    // Guard: the reader is one of the team's admins.
    assert.equal((await post(actors.member, users.child)).body.error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
    assert.equal((await post(actors.child, users.sibling)).body.error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
    // Guard: the member is in the reader's selected team (another team's and another organisation's admin).
    assert.equal((await post(actors.otherTeamAdmin, users.member)).status, 404)
    assert.equal((await post(actors.otherOrgAdmin, users.child)).status, 404)
    // Guard: never for themselves, never for another admin.
    const self = await post(actors.admin, users.admin)
    assert.equal(self.body.error?.code, 'MEMBER_RULES_REFUSED')
    assert.match(self.raw, /Another of the team's admins/u, 'refused as themselves, not only as an admin')
    const otherAdmin = await post(actors.adminInTeamTwo, users.otherTeamAdmin)
    assert.equal(otherAdmin.body.error?.code, 'MEMBER_RULES_REFUSED')
    assert.match(otherAdmin.raw, /owner's or admin's agents/u)
    // Hours and allowed agents answer the same.
    assert.equal((await call(prisma, actors.member, 'PUT', `/api/v1/identity/people/${users.child}/agent-hours`, { hours })).status, 403)
    assert.equal((await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.admin}/agent-hours`, { hours })).status, 403)
    assert.equal((await call(prisma, actors.member, 'PUT', `/api/v1/identity/people/${users.child}/allowed-agents`,
      { agentIds: [fixture.agentId] })).status, 403)
  })

  await t.test('a member\'s rules are one team\'s', async () => {
    const inTeamTwo = MemberGuidanceSchema.parse(
      (await call(prisma, actors.adminInTeamTwo, 'GET', guidanceOf(users.child))).body.data)
    assert.deepEqual(inTeamTwo.lines, [])
  })

  await t.test('a line is changed and removed by id, and an agent outside the team is refused', async () => {
    const added = GuidanceLineSchema.parse((await call(prisma, actors.admin, 'POST', guidanceOf(users.child),
      { text: 'Temporary.' })).body.data)
    const changed = await call(prisma, actors.admin, 'PATCH', `${guidanceOf(users.child)}/${added.id}`, { text: 'Changed.' })
    assert.equal(GuidanceLineSchema.parse(changed.body.data).text, 'Changed.')
    assert.equal((await call(prisma, actors.admin, 'DELETE', `${guidanceOf(users.child)}/${added.id}`)).status, 200)
    assert.equal((await call(prisma, actors.admin, 'DELETE', `${guidanceOf(users.child)}/${added.id}`)).status, 404)
    const foreign = await prisma.agent.findFirstOrThrow({ where: { organizationId: fixture.organizationId,
      teamId: fixture.teamTwoId } })
    const refused = await call(prisma, actors.admin, 'POST', guidanceOf(users.child), { text: 'x', agentId: foreign.id })
    assert.equal(refused.body.error?.code, 'AGENT_NOT_IN_TEAM')
    assert.equal((await call(prisma, actors.admin, 'POST', guidanceOf(users.child), { text: '   ' })).status, 400)
  })

  await t.test('the lines for every supervised member are the team admins\' alone', async () => {
    const added = await call(prisma, actors.admin, 'POST', '/api/v1/identity/supervision/guidance', { text: 'Keine Süßigkeiten.' })
    assert.equal(added.status, 201)
    assert.equal((await call(prisma, actors.member, 'POST', '/api/v1/identity/supervision/guidance', { text: 'x' })).status, 403)
    assert.equal((await call(prisma, actors.child, 'GET', '/api/v1/identity/supervision/guidance')).status, 403)
    // It reaches the supervised member's room and not the unsupervised one's.
    const asUnsupervised = { ...actors.member, actor: { ...actors.member.actor, actorId: users.unsupervised } }
    const unsupervised = await call(prisma, asUnsupervised,
      'GET', `/api/v1/identity/channels/${rooms.unsupervisedWithAgent.channelId}/supervision`)
    assert.equal(ChannelSupervisionSchema.parse(unsupervised.body.data).guidanceForYou, false)
  })

  await t.test('hours are set, refused when empty, and cleared', async () => {
    const set = await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.child}/agent-hours`, { hours })
    assert.deepEqual(MemberAgentHoursSchema.parse(set.body.data).hours, hours)
    // The member reads what applies to them, and whether their agents answer now; nobody else's.
    const own = OwnAgentHoursSchema.parse(
      (await call(prisma, actors.child, 'GET', '/api/v1/identity/me/agent-hours')).body.data)
    assert.deepEqual(own.hours, hours)
    assert.equal(own.open, agentHoursState(own.hours!, new Date()).open)
    assert.equal(own.reopens === null, own.open)
    assert.deepEqual(OwnAgentHoursSchema.parse(
      (await call(prisma, actors.sibling, 'GET', '/api/v1/identity/me/agent-hours')).body.data),
    { hours: null, open: true, reopens: null })
    assert.equal((await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.child}/agent-hours`,
      { hours: { ...hours, end: '07:00' } })).status, 400)
    const cleared = await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.child}/agent-hours`, { hours: null })
    assert.equal(MemberAgentHoursSchema.parse(cleared.body.data).hours, null)
    assert.deepEqual(OwnAgentHoursSchema.parse(
      (await call(prisma, actors.child, 'GET', '/api/v1/identity/me/agent-hours')).body.data),
    { hours: null, open: true, reopens: null })
    const audit = await prisma.auditLog.count({ where: { organizationId: fixture.organizationId,
      action: 'member.agent_hours.updated', resourceId: users.child } })
    assert.equal(audit, 2)
  })

  await t.test('the allowed list: only for a supervised member, and it narrows what they can pick and open', async () => {
    const other = await prisma.agent.create({ data: { name: `Lingo ${fixture.short}`, organizationId: fixture.organizationId,
      teamId: fixture.teamOneId } })
    await prisma.agentBinding.create({ data: { agentId: other.id, channelId: rooms.group.channelId } })
    const assistant = await prisma.agent.create({ data: { name: `PA ${fixture.short}`, organizationId: fixture.organizationId,
      agentKind: 'personal_assistant', systemManaged: true,
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
    await prisma.agentBinding.create({ data: { agentId: assistant.id, channelId: rooms.childWithAgent.channelId } })
    const listFor = async (userId: string) => (await listAgentsForUser(prisma, userId, fixture.organizationId,
      fixture.teamOneId, false, true)).map((agent) => agent.id)

    assert.ok((await listFor(users.child)).includes(other.id), 'every agent before a list is set')
    assert.equal((await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.unsupervised}/allowed-agents`,
      { agentIds: [fixture.agentId] })).body.error?.code, 'MEMBER_NOT_SUPERVISED')
    const set = await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.child}/allowed-agents`,
      { agentIds: [fixture.agentId] })
    assert.deepEqual(MemberAllowedAgentsSchema.parse(set.body.data).agentIds, [fixture.agentId])

    const visible = await listFor(users.child)
    assert.ok(visible.includes(fixture.agentId))
    assert.ok(!visible.includes(other.id), 'an agent not on the list is not offered')
    assert.ok(visible.includes(assistant.id), 'their own assistant is always offered')
    assert.ok((await listFor(users.sibling)).includes(other.id), 'nobody else is narrowed')

    // Guard: opening a conversation with an agent not on the list.
    assert.equal((await call(prisma, actors.child, 'POST', `/test/agents/${other.id}/open`)).body.error?.code,
      'AGENT_NOT_ALLOWED')
    assert.equal((await call(prisma, actors.child, 'POST', `/test/agents/${fixture.agentId}/open`)).status, 200)
    assert.equal((await call(prisma, actors.child, 'POST', `/test/agents/${assistant.id}/open`)).status, 200)
    assert.equal((await call(prisma, actors.sibling, 'POST', `/test/agents/${other.id}/open`)).status, 200)

    // Unmarked, the list no longer narrows; marked again, it does.
    await supervise(prisma, fixture, users.child, false)
    assert.ok((await listFor(users.child)).includes(other.id))
    await supervise(prisma, fixture, users.child)
    assert.ok(!(await listFor(users.child)).includes(other.id))

    const cleared = await call(prisma, actors.admin, 'PUT', `/api/v1/identity/people/${users.child}/allowed-agents`, { agentIds: [] })
    assert.deepEqual(MemberAllowedAgentsSchema.parse(cleared.body.data).agentIds, [])
    assert.ok((await listFor(users.child)).includes(other.id))
  })
})
