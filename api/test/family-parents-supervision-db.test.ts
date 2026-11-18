import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { SupervisedMemoryListSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  createLivePersonDisplayResolver,
  listSafeguardingCases,
  openSafeguardingCaseInTransaction,
  writeMemberSupervision,
} from '@nessie/team-admin'

import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { requireOutsideSafeguardingReviewer } from '../src/services/safeguarding-reviewer.js'
import { cleanSupervision, seedSupervision } from './member-supervision-fixture.js'

/**
 * What the Parents section needed of the supervisors' read
 * (docs/standards/member-supervision.md, docs/standards/safeguarding-review.md),
 * against a real database. Each case names the guard it proves; removing that
 * guard makes it fail (docs/testing/focused-gates/family-parents.md).
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const personDisplays = createLivePersonDisplayResolver()

type FakeFile = { opened: string[] }

const appAs = (prisma: PrismaClient, actor: AuthorizedActionContext, extra: Record<string, unknown> = {}) => {
  const app = Fastify()
  registerMemberSupervisionRoutes(app, {
    prisma, requireActorContext: () => actor, uoaAssuranceResolver: undefined, personDisplays, ...extra,
  } as never)
  return app
}

const get = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, url: string, extra?: Record<string, unknown>,
) => {
  const app = appAs(prisma, actor, extra)
  try {
    const response = await app.inject({ method: 'GET', url })
    const json = response.headers['content-type']?.toString().includes('json') ? response.json() : null
    return { status: response.statusCode, body: json as { data?: unknown; error?: { code: string } } | null,
      raw: response.body }
  } finally {
    await app.close()
  }
}

databaseTest('the Parents section\'s reads of a supervised member', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seedSupervision(prisma, suffix)
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.$disconnect()
  })
  const { actors, users, rooms } = fixture
  await writeMemberSupervision(prisma, {
    organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId: users.child, supervised: true,
    ageBand: '8-9', updatedByUserId: users.admin, now: fixture.markedAt,
  })
  const base = `/api/people/${users.child}/supervision/conversations`
  const contentsOf = async (threadId: string) => {
    const response = await get(prisma, actors.admin, `${base}/${threadId}/messages`)
    assert.equal(response.status, 200)
    return (response.body?.data as Array<{ content: string }>).map((message) => message.content)
  }

  await t.test('held: what the child just said waits until its judgement has run (supervisorHeldFrom)', async () => {
    const threadId = rooms.childWithAgent.threadId
    const said = await prisma.message.create({ data: {
      threadId, role: 'user', userId: users.child, content: `just-said-${fixture.short}` } })
    // Inside the grace a run is decided and started in: held with no run yet.
    assert.equal((await contentsOf(threadId)).includes(said.content), false)
    const run = await prisma.run.create({ data: {
      agentId: fixture.agentId, threadId, status: 'running', triggerMessageId: said.id } })
    await prisma.message.update({ where: { id: said.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } })
    // Long after the grace, still held while the run that answers it works.
    assert.equal((await contentsOf(threadId)).includes(said.content), false)
    await prisma.run.update({ where: { id: run.id }, data: { status: 'completed', finishedAt: new Date() } })
    // Judged: readable.
    assert.equal((await contentsOf(threadId)).includes(said.content), true)
  })

  await t.test('held: a message no run answers is released when the grace ends', async () => {
    const threadId = rooms.group.threadId
    const said = await prisma.message.create({ data: {
      threadId, role: 'user', userId: users.child, content: `unanswered-${fixture.short}`,
      createdAt: new Date(Date.now() - 5 * 60_000) } })
    assert.equal((await contentsOf(threadId)).includes(said.content), true)
  })

  await t.test('files: served to the supervisors under the same arm, and nowhere else', async () => {
    const fileService = {
      opened: [] as string[],
      openDownload: async (id: string) => {
        fileService.opened.push(id)
        const attachment = await prisma.attachment.findUniqueOrThrow({ where: { id } })
        return { kind: 'stream' as const, attachment, stream: Readable.from([Buffer.from('bytes')]) }
      },
      openThumbnailStream: async () => null,
    } satisfies FakeFile & Record<string, unknown>
    const message = await prisma.message.create({ data: {
      threadId: rooms.childWithAgent.threadId, role: 'user', userId: users.child, content: `a photo ${fixture.short}`,
      createdAt: new Date(Date.now() - 30 * 60_000) } })
    const file = await prisma.attachment.create({ data: {
      organizationId: fixture.organizationId, messageId: message.id, uploaderId: users.child, kind: 'file',
      mime: 'text/plain', filename: 'homework.txt', sizeBytes: 5n, storageKey: `k-${suffix}` } })
    const peopleOnlyMessage = await prisma.message.create({ data: {
      threadId: rooms.peopleOnly.threadId, role: 'user', userId: users.sibling, content: 'secret file' } })
    const peopleOnlyFile = await prisma.attachment.create({ data: {
      organizationId: fixture.organizationId, messageId: peopleOnlyMessage.id, uploaderId: users.sibling, kind: 'file',
      mime: 'text/plain', filename: 'secret.txt', sizeBytes: 6n, storageKey: `p-${suffix}` } })
    const extra = { fileService }
    const listed = await get(prisma, actors.admin,
      `${base}/${rooms.childWithAgent.threadId}/messages/${message.id}/attachments`, extra)
    assert.equal(listed.status, 200)
    assert.deepEqual((listed.body?.data as Array<{ id: string }>).map((row) => row.id), [file.id])
    const fetched = await get(prisma, actors.admin, `${base}/${rooms.childWithAgent.threadId}/attachments/${file.id}`, extra)
    assert.equal(fetched.status, 200)
    assert.equal(fetched.raw, 'bytes')
    // A file of a people-only room, asked for through a readable conversation: not found.
    const crossed = await get(prisma, actors.admin,
      `${base}/${rooms.childWithAgent.threadId}/attachments/${peopleOnlyFile.id}`, extra)
    assert.equal(crossed.status, 404)
    // A member who is not an admin reads no file of the child's.
    const byMember = await get(prisma, actors.member, `${base}/${rooms.childWithAgent.threadId}/attachments/${file.id}`, extra)
    assert.equal(byMember.status, 403)
    assert.deepEqual(fileService.opened, [file.id])
  })

  await t.test('memories: the memory service is asked for shared records of the readable rooms only', async () => {
    const asked: Array<{ scopeKeys: string[]; scope: string }> = []
    const client = {
      human: async (_operation: string, input: { filters: { scopeKeys: string[] }; scope: string }) => {
        asked.push({ scopeKeys: input.filters.scopeKeys, scope: input.scope })
        const cohort = { organizationId: 'org_ext', teamId: 'team_ext', scope: 'shared', agentId: null, subject: null }
        return {
          descriptors: [
            { recordId: `rec-${suffix}`, revisionId: `rev-${suffix}`, descriptor: 'Likes to be shown a worked example',
              cohort, teamId: 'team_ext', state: 'active', role: 'fact', applicability: '' },
            { recordId: `nessie-thought:${fixture.memoryIds.memory}`, revisionId: `rev-t-${suffix}`,
              descriptor: 'copy of a thought', cohort, teamId: 'team_ext', state: 'active', role: 'fact', applicability: '' },
          ],
          nextOffset: null,
          retrieval: { mode: 'list', queryProfile: null, queryVector: 'not_requested' },
        }
      },
    }
    const actor = { ...actors.admin, actionContext: { ...actors.admin.actionContext,
      uoaIdentity: { organizationId: 'org_ext', teamId: 'team_ext', subject: 'usr_admin', tokenVersion: 1 } } } as AuthorizedActionContext
    const response = await get(prisma, actor, `/api/people/${users.child}/supervision/memories`,
      { memories: { client, connection: {} } })
    assert.equal(response.status, 200)
    const list = SupervisedMemoryListSchema.parse(response.body?.data)
    assert.equal(list.memoryService, 'read')
    const fromService = list.items.filter((item) => item.source === 'memory_service')
    assert.deepEqual(fromService.map((item) => item.text), ['Likes to be shown a worked example'])
    assert.ok(asked.length > 0)
    for (const request of asked) {
      assert.equal(request.scope, 'shared')
      assert.equal(request.scopeKeys.includes(`channel:${rooms.peopleOnly.channelId}`), false)
      assert.equal(request.scopeKeys.includes(`channel:${rooms.unsupervisedWithAgent.channelId}`), false)
      assert.ok(request.scopeKeys.includes(`channel:${rooms.childWithAgent.channelId}`))
    }
  })

  await t.test('memories: what was learned in a conversation is dropped when it becomes a case', async () => {
    const learned = await prisma.thought.create({ data: {
      content: `learned in the case ${fixture.short}`, contentHash: `case-${suffix}`, ownerId: fixture.agentId,
      ownerType: 'agent', organizationId: fixture.organizationId, teamId: fixture.teamOneId,
      channelId: rooms.childWithAgent.channelId, threadId: rooms.childWithAgent.threadId, userId: users.child } })
    const elsewhere = await prisma.thought.create({ data: {
      content: `learned elsewhere ${fixture.short}`, contentHash: `else-${suffix}`, ownerId: fixture.agentId,
      ownerType: 'agent', organizationId: fixture.organizationId, teamId: fixture.teamOneId,
      channelId: rooms.group.channelId, threadId: rooms.group.threadId, userId: users.child } })
    const run = await prisma.run.create({ data: { agentId: fixture.agentId, threadId: rooms.childWithAgent.threadId,
      status: 'running' } })
    await prisma.$transaction((tx) => openSafeguardingCaseInTransaction(tx, {
      organizationId: fixture.organizationId, teamId: fixture.teamOneId, threadId: rooms.childWithAgent.threadId,
      channelId: rooms.childWithAgent.channelId, memberUserId: users.child, runId: run.id,
      ageBand: '8-9', reason: 'A parent frightens them.' }))
    assert.ok((await prisma.thought.findUniqueOrThrow({ where: { id: learned.id } })).deletedAt)
    assert.equal((await prisma.thought.findUniqueOrThrow({ where: { id: elsewhere.id } })).deletedAt, null)
  })

  await t.test('reviewers: one in the family only in the sign-in service does not see its cases', async () => {
    await prisma.organization.update({ where: { id: fixture.organizationId }, data: { externalOrgId: `ext-${suffix}` } })
    const reviewer = await prisma.user.create({ data: { displayName: 'Reviewer', email: `rev-${suffix}@example.test`,
      superAdmin: true, safeguardingReviewer: true } })
    t.after(async () => { await prisma.user.deleteMany({ where: { id: reviewer.id } }) })
    const actor = { actor: { actorId: reviewer.id, actorType: 'user', roles: [] }, tenant: { organizationId: fixture.otherOrganizationId },
      actionContext: { requestId: `rev-${suffix}`, uoaIdentity: { organizationId: 'org_reviewer', teamId: 't',
        subject: 'usr_rev', tokenVersion: 1 } } } as unknown as AuthorizedActionContext
    const outsider = await requireOutsideSafeguardingReviewer(prisma, actor, async () => ({ entries: [] }))
    const visibleToOutsider = await listSafeguardingCases(prisma, outsider, 'open')
    assert.ok(visibleToOutsider.items.length >= 1)
    const insider = await requireOutsideSafeguardingReviewer(prisma, actor,
      async () => ({ entries: [{ organizationId: `ext-${suffix}` }] }))
    assert.ok(insider.ownOrganizationIds.includes(fixture.organizationId))
    const visibleToInsider = await listSafeguardingCases(prisma, insider, 'open')
    assert.equal(visibleToInsider.items.some((item) => item.teamName === `one-${suffix}`), false)
    await assert.rejects(requireOutsideSafeguardingReviewer(prisma, actor, async () => {
      throw new Error('directory unavailable')
    }))
  })
})
