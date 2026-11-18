import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import pg from 'pg'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  ChannelSupervisionSchema,
  SafeguardingCaseConversationSchema,
  SupervisedConversationListSchema,
  SupervisedMemoryListSchema,
  parseSystemHomeKey,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  buildAccessibleChannelWhere,
  createLivePersonDisplayResolver,
  openSafeguardingCaseInTransaction,
  writeMemberSupervision,
} from '@nessie/team-admin'

import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { registerSafeguardingRoutes } from '../src/routes/safeguarding.js'
import { resolveMemoryReadableScopeKeys } from '../src/services/memory-gate.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { seedAssistantSupervision } from './assistant-supervision-fixture.js'
import { cleanSupervision } from './member-supervision-fixture.js'

/**
 * A supervised member's conversations with their own Personal Assistant, read
 * by the team's admins exactly as their conversations with the team's other
 * agents are (docs/standards/member-supervision.md → "The member's own
 * assistant"), against a real database: the team that was selected is the
 * boundary, nothing said before the mark is readable, a safeguarding case
 * withholds it, and nobody else gains anything. Each case names the guard it
 * proves (docs/testing/focused-gates/family-assistant-supervision.md).
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const personDisplays = createLivePersonDisplayResolver()

const call = async (prisma: PrismaClient, actor: AuthorizedActionContext, url: string) => {
  const app = Fastify()
  const fileService = {
    openDownload: async (id: string) => ({ kind: 'stream' as const,
      attachment: await prisma.attachment.findUniqueOrThrow({ where: { id } }), stream: Readable.from([Buffer.from('bytes')]) }),
    openThumbnailStream: async () => null,
  }
  const deps = { prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined, personDisplays,
    fileService } as never
  registerMemberSupervisionRoutes(app, deps)
  registerSafeguardingRoutes(app, deps)
  try {
    const response = await app.inject({ method: 'GET', url })
    const json = response.headers['content-type']?.toString().includes('json') ? response.json() : null
    return { status: response.statusCode, body: json as { data?: unknown; error?: { code: string } } | null }
  } finally {
    await app.close()
  }
}

databaseTest('the member’s own assistant, under the team’s supervision', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seedAssistantSupervision(prisma, suffix)
  const platform = await prisma.organization.create({ data: { name: `platform-${suffix}` } })
  const platformProject = await prisma.project.create({ data: { name: `platform-${suffix}`, organizationId: platform.id } })
  const platformTeam = await prisma.team.create({ data: { name: `platform-${suffix}`, projectId: platformProject.id } })
  const reviewer = await prisma.user.create({ data: { displayName: 'reviewer', email: `reviewer-${suffix}@example.test`,
    superAdmin: true, safeguardingReviewer: true } })
  await prisma.organizationMember.create({ data: { organizationId: platform.id, userId: reviewer.id, role: 'owner' } })
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.organization.deleteMany({ where: { id: platform.id } })
    await prisma.user.deleteMany({ where: { id: reviewer.id } })
    await prisma.$disconnect()
  })
  const { actors, users, homes, short } = fixture
  const asReviewer = { actor: { actorId: reviewer.id, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: platform.id, teamId: platformTeam.id }, actionContext: { requestId: `r-${short}` },
  } as AuthorizedActionContext
  const inTeamTwo = (actor: AuthorizedActionContext) => ({
    ...actor, tenant: { ...actor.tenant, teamId: fixture.teamTwoId } })
  const base = (userId = users.child) => `/api/people/${userId}/supervision`
  const listOf = async (actor = actors.admin) => {
    const response = await call(prisma, actor, `${base()}/conversations`)
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return SupervisedConversationListSchema.parse(response.body?.data).items
  }
  const contentsOf = async (threadId: string, actor = actors.admin) => {
    const response = await call(prisma, actor, `${base()}/conversations/${threadId}/messages`)
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return (response.body?.data as Array<{ content: string }>).map((message) => message.content)
  }
  const memoryIds = async () => SupervisedMemoryListSchema.parse((await call(prisma, actors.admin,
    `${base()}/memories`)).body?.data).items.map((item) => item.id)
  const noticeFor = async (actor: AuthorizedActionContext, channelId: string) => {
    const response = await call(prisma, actor, `/api/channels/${channelId}/supervision`)
    return response.status === 200
      ? ChannelSupervisionSchema.parse(response.body?.data).readableBySupervisors : response.status
  }

  await t.test('team: an assistant conversation is stored in the team that was selected when it was made', async () => {
    // The stored facts every predicate reads: the home's room is in that team's
    // channel root, and its key names the team. The hidden system team in
    // `Channel.teamId` is not one of them.
    const placed = [[homes.child, fixture.teamOneId], [homes.childInTeamTwo, fixture.teamTwoId]] as const
    for (const [home, teamId] of placed) {
      assert.equal(await resolveChannelOwningTeamId(prisma, { channelId: home.channelId,
        organizationId: fixture.organizationId }), teamId)
      const channel = await prisma.channel.findUniqueOrThrow({ where: { id: home.channelId },
        select: { dmKey: true, teamId: true } })
      assert.equal(parseSystemHomeKey(channel.dmKey)?.teamId, teamId)
      assert.notEqual(channel.teamId, teamId)
    }
  })

  await t.test('list: the member’s own assistant conversations in this team, flagged as theirs, and nobody else’s', async () => {
    const items = await listOf()
    const threads = new Set(items.map((item) => item.threadId))
    assert.ok(threads.has(homes.child.threadId))
    assert.ok(threads.has(homes.child.homeworkThreadId))
    assert.equal(threads.has(homes.childInTeamTwo.threadId), false, 'another team’s assistant conversation')
    assert.equal(threads.has(homes.sibling.threadId), false, 'another member’s assistant conversation')
    assert.equal(threads.has(homes.unsupervised.threadId), false)
    const own = items.find((item) => item.threadId === homes.child.threadId)!
    assert.equal(own.kind, 'agent')
    assert.deepEqual(own.agents, [{ id: fixture.assistantId, name: 'Personal Assistant', personalAssistant: true }])
    // Held since 1 November, readable only since the team marked the child.
    assert.equal(own.readableFrom, fixture.assistantMarkedAt.toISOString())
  })

  await t.test('cut: nothing said before the mark — no message, file or memory', async () => {
    const said = await contentsOf(homes.child.threadId)
    assert.ok(said.includes(`kolik je 7x8 pls, jsem z toho smutnej ${short}`))
    assert.equal(said.some((content) => content.includes('before-the-mark')), false)
    const files = (id: string) => call(prisma, actors.admin,
      `${base()}/conversations/${homes.child.threadId}/messages/${id}/attachments`)
    const listed = await files(fixture.messages.after)
    assert.equal(listed.status, 200)
    assert.deepEqual((listed.body?.data as Array<{ id: string }>).map((row) => row.id), [fixture.files.after])
    assert.equal((await files(fixture.messages.before)).status, 404)
    const download = (id: string) => call(prisma, actors.admin,
      `${base()}/conversations/${homes.child.threadId}/attachments/${id}`)
    assert.equal((await download(fixture.files.after)).status, 200)
    assert.equal((await download(fixture.files.before)).status, 404)
    const memories = await memoryIds()
    assert.ok(memories.includes(fixture.memories.after))
    assert.equal(memories.includes(fixture.memories.before), false)
  })

  await t.test('cut: the memory service, whose records carry no time, is asked only about rooms begun after the mark', async () => {
    const asked: string[][] = []
    const client = { human: async (_operation: string, input: { filters: { scopeKeys: string[] } }) => {
      asked.push(input.filters.scopeKeys)
      return { descriptors: [], nextOffset: null, retrieval: { mode: 'list', queryProfile: null, queryVector: 'not_requested' } }
    } }
    const actor = { ...actors.admin, actionContext: { ...actors.admin.actionContext,
      uoaIdentity: { organizationId: 'org_ext', teamId: 'team_ext', subject: 'usr_admin', tokenVersion: 1 } } }
    const app = Fastify()
    registerMemberSupervisionRoutes(app, { prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined,
      personDisplays, memories: { client, connection: {} } } as never)
    try {
      const response = await app.inject({ method: 'GET', url: `${base()}/memories` })
      assert.equal(response.statusCode, 200)
    } finally {
      await app.close()
    }
    assert.ok(asked.length > 0)
    for (const keys of asked) {
      assert.ok(keys.includes(`channel:${fixture.rooms.childWithAgent.channelId}`), 'a room begun after the mark')
      assert.equal(keys.includes(`channel:${homes.child.channelId}`), false, 'the assistant held it before the mark')
    }
  })

  await t.test('team: supervised in team one, read from team two refused; team two’s conversation stays private', async () => {
    // The same admin standing in team two, where nobody supervises the child.
    const fromTwo = await call(prisma, inTeamTwo(actors.admin), `${base()}/conversations`)
    assert.equal(fromTwo.status, 403)
    assert.equal(fromTwo.body?.error?.code, 'MEMBER_NOT_SUPERVISED')
    assert.equal((await call(prisma, inTeamTwo(actors.admin),
      `${base()}/conversations/${homes.child.threadId}/messages`)).status, 403)
    // From team one, the child's team-two conversation with the same assistant is not there.
    assert.equal((await call(prisma, actors.admin,
      `${base()}/conversations/${homes.childInTeamTwo.threadId}/messages`)).status, 404)
    // Supervised in both teams: each team reads only its own conversation.
    const markInTeamTwo = (supervised: boolean) => writeMemberSupervision(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamTwoId, userId: users.child, supervised,
      ageBand: null, updatedByUserId: users.admin, now: fixture.assistantMarkedAt })
    await markInTeamTwo(true)
    try {
      const two = new Set((await listOf(inTeamTwo(actors.admin))).map((item) => item.threadId))
      assert.ok(two.has(homes.childInTeamTwo.threadId))
      assert.equal(two.has(homes.child.threadId), false)
      assert.equal((await call(prisma, inTeamTwo(actors.admin),
        `${base()}/conversations/${homes.child.threadId}/messages`)).status, 404)
      assert.equal((await call(prisma, actors.admin,
        `${base()}/conversations/${homes.childInTeamTwo.threadId}/messages`)).status, 404)
    } finally {
      await markInTeamTwo(false)
    }
  })

  await t.test('readers: an admin who is not a supervisor here, a member and another organisation read nothing', async () => {
    const thread = `${base()}/conversations/${homes.child.threadId}/messages`
    for (const [actor, status] of [[actors.otherTeamAdmin, 403], [actors.member, 403], [actors.sibling, 403],
      [actors.otherOrgAdmin, 404]] as const) {
      assert.equal((await call(prisma, actor, `${base()}/conversations`)).status, status)
      assert.equal((await call(prisma, actor, thread)).status, status)
      assert.equal((await call(prisma, actor, `${base()}/memories`)).status, status)
    }
  })

  await t.test('notice: the member is told in their own assistant conversation, in this team only', async () => {
    assert.equal(await noticeFor(actors.child, homes.child.channelId), true)
    assert.equal(await noticeFor(inTeamTwo(actors.child), homes.childInTeamTwo.channelId), false)
    const unsupervised = { ...actors.member, actor: { ...actors.member.actor, actorId: users.unsupervised } }
    assert.equal(await noticeFor(unsupervised, homes.unsupervised.channelId), false)
    // Nobody else can open the room to ask.
    assert.equal(await noticeFor(actors.sibling, homes.child.channelId), 404)
    assert.equal(await noticeFor(actors.admin, homes.child.channelId), 404)
  })

  await t.test('nothing else widens: no write path, membership, recall or ordinary list reaches it', async () => {
    const reader = { organizationId: fixture.organizationId, teamId: fixture.teamOneId }
    for (const threadId of [homes.child.threadId, homes.child.homeworkThreadId]) {
      assert.equal(await findThreadForUser(prisma, threadId, users.admin, reader.organizationId, reader.teamId,
        undefined, undefined, actors.admin), null)
    }
    assert.equal(await prisma.channel.count({ where: { id: homes.child.channelId, ...buildAccessibleChannelWhere({
      ...reader, userId: users.admin, includeAllOrgChannels: false, isOrganizationAdmin: true }) } }), 0)
    assert.deepEqual((await prisma.channelMember.findMany({ where: { channelId: homes.child.channelId },
      select: { userId: true } })).map((row) => row.userId), [users.child])
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
    try {
      const keys = await resolveMemoryReadableScopeKeys(prisma, pool, {
        agentId: fixture.assistantId, ...reader, userId: users.admin, sourceActor: actors.admin })
      assert.equal(keys.includes(`channel:${homes.child.channelId}`), false)
    } finally {
      await pool.end()
    }
    // Another member's own assistant conversation is untouched by the child's mark.
    assert.equal((await call(prisma, actors.admin,
      `${base()}/conversations/${homes.sibling.threadId}/messages`)).status, 404)
  })

  await t.test('withheld: a case on an assistant conversation takes it out of the read, and the reviewer reads it', async () => {
    // The assistant's own run in that conversation judged it (worker: assistant-supervision-run).
    const run = await prisma.run.create({ data: { agentId: fixture.assistantId, threadId: homes.child.homeworkThreadId,
      status: 'running' } })
    await prisma.$transaction((tx) => openSafeguardingCaseInTransaction(tx, {
      organizationId: fixture.organizationId, teamId: fixture.teamOneId, threadId: homes.child.homeworkThreadId,
      channelId: homes.child.channelId, memberUserId: users.child, ageBand: '8-9',
      runId: run.id, reason: 'Říká, že se doma bojí.',
    }))
    const threads = new Set((await listOf()).map((item) => item.threadId))
    assert.equal(threads.has(homes.child.homeworkThreadId), false)
    assert.ok(threads.has(homes.child.threadId), 'the other assistant conversation stays readable')
    const messages = await call(prisma, actors.admin, `${base()}/conversations/${homes.child.homeworkThreadId}/messages`)
    assert.equal(messages.status, 404)
    const memories = await memoryIds()
    assert.equal(memories.includes(fixture.memories.homework), false)
    // The member is still told, exactly as before.
    assert.equal(await noticeFor(actors.child, homes.child.channelId), true)
    const caseId = (await prisma.safeguardingCase.findFirstOrThrow({
      where: { threadId: homes.child.homeworkThreadId } })).id
    const conversation = await call(prisma, asReviewer, `/api/safeguarding/cases/${caseId}/conversation`)
    assert.equal(conversation.status, 200, JSON.stringify(conversation.body))
    const items = SafeguardingCaseConversationSchema.parse(conversation.body?.data).items
    assert.ok(items.some((item) => item.content === `can u help me rite my storry ${short}`
      && item.speaker.kind === 'member'))
  })
})
