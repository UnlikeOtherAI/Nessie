import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import {
  projectCommittedMessageAuthor, projectReadMessageAuthors,
  type MessageAuthorDisplayDeps,
} from '../src/services/message-author-display.js'
import { mapMessageRecord, messageInclude } from '../src/services/message-read-model.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const createHistory = async (prisma: PrismaClient, input: {
  organizationId: string; externalOrgId: string | null; authorId: string; tag: string
}) => {
  const project = await prisma.project.create({ data: { organizationId: input.organizationId, name: 'Product project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team reference',
    externalOrgId: input.externalOrgId, externalTeamId: input.externalOrgId ? `uoa-team-${input.tag}` : null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({ data: { organizationId: input.organizationId,
    teamId: team.id, projectId: project.id, slug: `history-${input.tag}`, label: 'History' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const saved = await prisma.message.create({ data: { threadId: thread.id, userId: input.authorId, role: 'user',
    content: 'A durable note mentioning Legacy Author' }, include: messageInclude })
  return { saved, team }
}

dbTest('real message history uses original-org canonical display without updating mirrors or rewriting content', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `author-${suffix}`, externalOrgId: `uoa-org-${suffix}` } })
  const viewer = await prisma.user.create({ data: { email: `viewer-${suffix}@test.local`, displayName: 'Legacy Viewer',
    uoaSub: `viewer-${suffix}` } })
  const author = await prisma.user.create({ data: { email: `author-${suffix}@test.local`, displayName: 'Legacy Author',
    avatarUrl: 'https://legacy.example.test/avatar', uoaSub: `author-${suffix}` } })
  const app = Fastify()
  try {
    const { saved, team } = await createHistory(prisma, {
      organizationId: org.id, externalOrgId: org.externalOrgId, authorId: author.id, tag: suffix,
    })
    assert.equal(Object.hasOwn(saved, 'user'), false, 'the shared message query must not join a stored profile')
    const record = mapMessageRecord(saved, 0)
    assert.equal(record.author?.id, author.id)
    assert.equal(record.author?.displayName, null)
    const identity = { subject: viewer.uoaSub!, organizationId: org.externalOrgId!,
      teamId: team.externalTeamId!, tokenVersion: 3 }
    const context = { organizationId: org.id, userId: viewer.id, uoaIdentity: identity }
    let state: 'current' | 'null' | 'missing' | 'revoked' | 'outage' = 'current'
    const deps: MessageAuthorDisplayDeps = { readDisplay: async (input) => {
      assert.deepEqual(input.identity, identity)
      assert.equal(input.externalOrgId, org.externalOrgId)
      assert.equal(input.subject, author.uoaSub)
      if (state === 'missing') throw new UoaRosterRejectedError('generic missing target', 404)
      if (state === 'revoked') throw new UoaRosterRejectedError('sensitive current viewer refusal', 403)
      if (state === 'outage') throw new Error('sensitive unavailable service')
      return { id: input.subject, name: state === 'null' ? null : 'Canonical renamed author',
        deleted: false, avatar_image_url: 'https://uoa.example.test/private-image' }
    } }
    registerApiErrorHandler(app)
    app.get('/history', async () => ({ data: await projectReadMessageAuthors(prisma, [record], context, deps) }))
    const read = () => app.inject({ url: '/history' })
    let response = await read()
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().data[0].author.displayName, 'Canonical renamed author')
    assert.equal(response.json().data[0].author.avatarAvailable, true)
    assert.equal(response.json().data[0].author.avatarUrl, null)
    state = 'null'
    response = await read()
    assert.equal(response.json().data[0].author.displayName, null)
    assert.equal(response.json().data[0].author.id, author.id)
    assert.equal(response.json().data[0].content, saved.content)
    state = 'missing'
    response = await read()
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().data[0].author.displayName, null)
    assert.equal(response.json().data[0].author.avatarAvailable, false)
    state = 'revoked'
    response = await read()
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'UOA_AUTHOR_ACCESS_REVOKED')
    assert.equal(response.body.includes(saved.content), false)
    state = 'outage'
    response = await read()
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'UOA_AUTHORS_UNAVAILABLE')
    assert.equal(response.body.includes('sensitive'), false)
    state = 'current'
    assert.equal((await read()).statusCode, 200)
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: author.id } })
    assert.equal(unchanged.displayName, 'Legacy Author')
    assert.equal(unchanged.avatarUrl, 'https://legacy.example.test/avatar')
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: saved.id } })).content, saved.content)
    assert.equal((await projectCommittedMessageAuthor(prisma, record, context)).author?.displayName, null)
  } finally {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [viewer.id, author.id] } } })
    await prisma.$disconnect()
  }
})

dbTest('real no-IdP message reads and committed responses retain locally owned names and images', async () => {
  const prisma = new PrismaClient()
  const tag = randomUUID()
  const org = await prisma.organization.create({ data: { name: `local-author-${tag}` } })
  const user = await prisma.user.create({ data: { email: `local-author-${tag}@test.local`, displayName: 'Local member',
    avatarUrl: 'https://local.example.test/photo' } })
  try {
    const { saved } = await createHistory(prisma, { organizationId: org.id, externalOrgId: null,
      authorId: user.id, tag })
    const record = mapMessageRecord(saved, 0)
    const [read] = await projectReadMessageAuthors(prisma, [record], { organizationId: org.id, userId: user.id }, {
      readDisplay: async () => { assert.fail('a genuine local profile must not call UOA') },
    })
    const committed = await projectCommittedMessageAuthor(prisma, record, { organizationId: org.id })
    assert.equal(read?.author?.displayName, 'Local member')
    assert.equal(read?.author?.avatarUrl, 'https://local.example.test/photo')
    assert.equal(read?.author?.avatarAvailable, undefined)
    assert.deepEqual(committed.author, read?.author)
    assert.equal(committed.content, saved.content)
    assert.equal(committed.userId, user.id)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
