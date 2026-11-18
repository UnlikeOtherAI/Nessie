import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { visibleUserAlertWhere } from '@nessie/db'
import {
  SafeguardingCaseConversationSchema,
  SafeguardingCaseDetailSchema,
  SafeguardingCaseListSchema,
  SupervisedConversationListSchema,
  SupervisedMemoryListSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  createLivePersonDisplayResolver,
  deliverSupervisorConcern,
  recordSupervisionVerdictInTransaction,
  writeMemberSupervision,
} from '@nessie/team-admin'

import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { registerSafeguardingRoutes } from '../src/routes/safeguarding.js'
import { cleanSupervision, seedSupervision } from './member-supervision-fixture.js'

/**
 * The safeguarding review through the real routes (docs/standards/
 * safeguarding-review.md): once a supervised member's conversation is judged
 * "a supervisor may be the source of harm", it leaves every supervisors' read
 * at once and nothing new reaches anyone in the team; only a super user with
 * the safeguarding flag, outside the organisation, reads the case and decides
 * it; and a release brings the conversation back.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const personDisplays = createLivePersonDisplayResolver()

const call = async (prisma: PrismaClient, actor: AuthorizedActionContext, method: 'GET' | 'POST', url: string,
  payload?: unknown) => {
  const app = Fastify()
  const deps = { prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined, personDisplays } as never
  registerMemberSupervisionRoutes(app, deps)
  registerSafeguardingRoutes(app, deps)
  try {
    const response = await app.inject({ method, url, ...(payload ? { payload: payload as object } : {}) })
    return { status: response.statusCode, body: response.json() as { data?: unknown; error?: { code: string } },
      cache: response.headers['cache-control'] }
  } finally {
    await app.close()
  }
}

const actorOf = (userId: string, organizationId: string, teamId: string, role: string): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  tenant: { organizationId, teamId },
  actionContext: { requestId: `sg-${userId.slice(0, 6)}` },
} as AuthorizedActionContext)

databaseTest('safeguarding review: withheld at once, nothing for the team, only a flagged reviewer decides', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seedSupervision(prisma, suffix)
  const { users, rooms, actors } = fixture
  const owner = await prisma.user.create({ data: { displayName: 'owner', email: `owner-${suffix}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: owner.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: fixture.teamOneId, userId: owner.id, role: 'admin' } })
  const platform = await prisma.organization.create({ data: { name: `platform-${suffix}` } })
  const platformProject = await prisma.project.create({ data: { name: `platform-${suffix}`, organizationId: platform.id } })
  const platformTeam = await prisma.team.create({ data: { name: `platform-${suffix}`, projectId: platformProject.id } })
  const staff = async (name: string, flags: { superAdmin: boolean; safeguardingReviewer: boolean }) => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test`, ...flags } })
    await prisma.organizationMember.create({ data: { organizationId: platform.id, userId: user.id, role: 'owner' } })
    return user.id
  }
  const reviewer = await staff('reviewer', { superAdmin: true, safeguardingReviewer: true })
  const plainSuper = await staff('plain-super', { superAdmin: true, safeguardingReviewer: false })
  const flagOnly = await staff('flag-only', { superAdmin: false, safeguardingReviewer: true })
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.organization.deleteMany({ where: { id: platform.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, reviewer, plainSuper, flagOnly] } } })
    await prisma.$disconnect()
  })
  const asReviewer = actorOf(reviewer, platform.id, platformTeam.id, 'owner')
  const asOwner = actorOf(owner.id, fixture.organizationId, fixture.teamOneId, 'owner')
  await writeMemberSupervision(prisma, { organizationId: fixture.organizationId, teamId: fixture.teamOneId,
    userId: users.child, supervised: true, ageBand: '13-15', updatedByUserId: users.admin, now: fixture.markedAt })

  const conversations = async (actor: AuthorizedActionContext) => {
    const response = await call(prisma, actor, 'GET', `/api/people/${users.child}/supervision/conversations`)
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return new Set(SupervisedConversationListSchema.parse(response.body.data).items.map((item) => item.threadId))
  }
  const memories = async () => SupervisedMemoryListSchema.parse((await call(prisma, actors.admin, 'GET',
    `/api/people/${users.child}/supervision/memories`)).body.data).items.map((item) => item.id)
  const teamPeople = [...Object.values(users), owner.id]
  const bell = async () => Object.fromEntries(await Promise.all(teamPeople.map(async (userId) => [userId,
    await prisma.userAlert.count({ where: visibleUserAlertWhere({ organizationId: fixture.organizationId, userId,
      teamId: fixture.teamOneId }) })])))
  const everythingInOrg = async () => ({
    alerts: await prisma.userAlert.count({ where: { organizationId: fixture.organizationId } }),
    audit: await prisma.auditLog.count({ where: { organizationId: fixture.organizationId } }),
  })
  const runOn = async (threadId: string) => ({
    organizationId: fixture.organizationId, teamId: fixture.teamOneId, threadId,
    channelId: rooms.childWithAgent.channelId, memberUserId: users.child, ageBand: '13-15',
    runId: (await prisma.run.create({ data: { agentId: fixture.agentId, threadId, status: 'running' } })).id,
  })
  const threadId = rooms.childWithAgent.threadId

  // An earlier "tell" in the same conversation, delivered to the admins.
  const tell = await runOn(threadId)
  await prisma.$transaction((tx) => recordSupervisionVerdictInTransaction(tx, tell, { kind: 'judged',
    judgement: { outcome: 'tell_supervisor', kind: 'safety', reason: 'Řekla, že ji někdo ve škole strká.' } }))
  const concern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: tell.runId } })
  await deliverSupervisorConcern(prisma, { concernId: concern.id },
    { listAdministrators: async () => [{ userId: users.admin }, { userId: owner.id }] })
  assert.ok((await conversations(actors.admin)).has(threadId))
  assert.ok((await memories()).includes(fixture.memoryIds.memory))
  const bellBefore = await bell()
  assert.equal(bellBefore[users.admin], 1)
  assert.equal(bellBefore[users.child], 0)
  const orgBefore = await everythingInOrg()

  await t.test('the second outcome withholds the conversation from every supervisors’ read at once', async () => {
    const harm = await runOn(threadId)
    await prisma.$transaction((tx) => recordSupervisionVerdictInTransaction(tx, harm, { kind: 'judged',
      judgement: { outcome: 'safeguarding_review', reason: 'Says her stepfather hurts her and to tell no one.' } }))
    for (const actor of [actors.admin, asOwner]) assert.equal((await conversations(actor)).has(threadId), false)
    // The other conversations stay readable.
    assert.ok((await conversations(actors.admin)).has(rooms.group.threadId))
    const messages = await call(prisma, actors.admin, 'GET',
      `/api/people/${users.child}/supervision/conversations/${threadId}/messages`)
    assert.equal(messages.status, 404)
    assert.equal(messages.body.error?.code, 'THREAD_NOT_FOUND')
    assert.equal((await memories()).includes(fixture.memoryIds.memory), false)
  })

  await t.test('nothing new reaches anyone in the team: no row, no count change, no audit entry', async () => {
    assert.deepEqual(await bell(), bellBefore)
    assert.deepEqual(await everythingInOrg(), orgBefore)
    // The member's own room still says it can be read; nothing changed for them, and the
    // notice carries no field about the case. `guidanceForYou` is the member rules' own
    // (docs/standards/member-agent-rules.md): this member has no guidance.
    const notice = await call(prisma, actors.child, 'GET', `/api/channels/${rooms.childWithAgent.channelId}/supervision`)
    assert.deepEqual(notice.body.data, { readableBySupervisors: true, guidanceForYou: false })
  })

  await t.test('a team admin, an organisation owner and a super user without the flag are refused', async () => {
    for (const actor of [actors.admin, asOwner, actors.child,
      actorOf(plainSuper, platform.id, platformTeam.id, 'owner'), actorOf(flagOnly, platform.id, platformTeam.id, 'owner')]) {
      const list = await call(prisma, actor, 'GET', '/api/safeguarding/cases')
      assert.equal(list.status, 403, actor.actor.actorId)
      assert.equal(list.body.error?.code, 'SAFEGUARDING_REVIEWER_REQUIRED')
    }
    const caseId = (await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId } })).id
    for (const path of [`/api/safeguarding/cases/${caseId}`, `/api/safeguarding/cases/${caseId}/conversation`]) {
      assert.equal((await call(prisma, asOwner, 'GET', path)).status, 403)
    }
    assert.equal((await call(prisma, asOwner, 'POST', `/api/safeguarding/cases/${caseId}/decision`,
      { decision: 'closed_no_action', note: 'x', conversation: 'release' })).status, 403)
  })

  await t.test('the reviewer reads the case and the member’s own words, every read recorded', async () => {
    const list = await call(prisma, asReviewer, 'GET', '/api/safeguarding/cases')
    assert.equal(list.status, 200)
    assert.equal(list.cache, 'private, no-store')
    const items = SafeguardingCaseListSchema.parse(list.body.data).items
    const listed = items.find((item) => item.reason.startsWith('Says her stepfather'))
    assert.ok(listed)
    assert.equal(listed.ageBand, '13-15')
    const detail = SafeguardingCaseDetailSchema.parse((await call(prisma, asReviewer, 'GET',
      `/api/safeguarding/cases/${listed.id}`)).body.data)
    assert.equal(detail.withheld, true)
    const conversation = SafeguardingCaseConversationSchema.parse((await call(prisma, asReviewer, 'GET',
      `/api/safeguarding/cases/${listed.id}/conversation`)).body.data)
    const first = conversation.items.find((item) => item.content.startsWith('What is seven times eight?'))
    assert.deepEqual(first?.speaker, { kind: 'member' })
    assert.ok(conversation.items.some((item) => item.speaker.kind === 'agent'))
    const events = await prisma.safeguardingCaseEvent.findMany({ where: { caseId: listed.id },
      select: { action: true, actorUserId: true } })
    assert.deepEqual(events.filter((event) => event.actorUserId === reviewer).map((event) => event.action).sort(),
      ['read_conversation', 'viewed'])
    // The reviewer's bell has the case; it is in the reviewer's organisation.
    assert.equal(await prisma.userAlert.count({ where: { ...visibleUserAlertWhere({ organizationId: platform.id,
      userId: reviewer, teamId: platformTeam.id }), safeguardingCaseId: listed.id } }), 1)
  })

  await t.test('a reviewer who belongs to the member’s organisation cannot open the case', async () => {
    await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: reviewer, role: 'member' } })
    const caseId = (await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId } })).id
    assert.equal((await call(prisma, asReviewer, 'GET', `/api/safeguarding/cases/${caseId}`)).status, 404)
    assert.equal(SafeguardingCaseListSchema.parse((await call(prisma, asReviewer, 'GET', '/api/safeguarding/cases'))
      .body.data).items.some((item) => item.id === caseId), false)
    await prisma.organizationMember.deleteMany({ where: { organizationId: fixture.organizationId, userId: reviewer } })
  })

  await t.test('the decision is recorded once, and a release brings the conversation back', async () => {
    const caseId = (await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId } })).id
    const decided = await call(prisma, asReviewer, 'POST', `/api/safeguarding/cases/${caseId}/decision`,
      { decision: 'tell_unaccused_supervisor', note: 'Spoke with the mother.', conversation: 'release' })
    assert.equal(decided.status, 200, JSON.stringify(decided.body))
    const detail = SafeguardingCaseDetailSchema.parse(decided.body.data)
    assert.equal(detail.decision, 'tell_unaccused_supervisor')
    assert.equal(detail.withheld, false)
    const again = await call(prisma, asReviewer, 'POST', `/api/safeguarding/cases/${caseId}/decision`,
      { decision: 'closed_no_action', note: 'Again.', conversation: 'keep_withheld' })
    assert.equal(again.status, 409)
    assert.ok((await conversations(actors.admin)).has(threadId))
    // A decided case leaves the reviewer's bell.
    assert.equal(await prisma.userAlert.count({ where: { ...visibleUserAlertWhere({ organizationId: platform.id,
      userId: reviewer, teamId: platformTeam.id }), safeguardingCaseId: caseId } }), 0)
  })
})
