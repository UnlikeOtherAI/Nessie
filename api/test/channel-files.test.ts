import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext, ChannelFileRecord } from '@nessie/schemas'

import { registerChannelFileRoutes } from '../src/routes/channel-files.js'
import { decodeChannelFileCursor, encodeChannelFileCursor } from '../src/services/channel-files.js'
import { registerUploadRoutes } from '../src/routes/uploads.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { actorContextFor, cleanup, seedTeam, storeFile, type Seed } from './message-attachment-harness.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type FilePage = {
  data: ChannelFileRecord[]
  meta: { hasMore: boolean; nextCursor: string | null; prevCursor: string | null }
}

type Harness = {
  /** Files route and the per-file routes it must agree with, read as `actor()`. */
  app: ReturnType<typeof Fastify>
  fileService: FileService
  prisma: PrismaClient
  seed: Seed
  /** Who the next request is made as. */
  actAs: (context: AuthorizedActionContext) => void
}

const withFiles = async (run: (harness: Harness) => Promise<void>) => {
  const prisma = new PrismaClient()
  const storagePath = `.tmp/channel-files-${randomUUID()}`
  const fileService = createFileService({
    prisma,
    storage: getStorage({ provider: 'filesystem', localPath: storagePath }),
    maxUploadBytes: 5_000_000,
  })
  const seed = await seedTeam(prisma)
  let acting = actorContextFor(seed, seed.senderId)
  const app = Fastify({ logger: false })
  const authority = createLocalHumanAuthorityFixture(prisma)
  const requireActorContext = authority.install(app, () => acting)
  const deps = {
    ...authority,
    fileService,
    prisma,
    requireActorContext,
    requireUserActor: () => true,
  } as unknown as Parameters<typeof registerChannelFileRoutes>[1]
  registerChannelFileRoutes(app, deps)
  registerUploadRoutes(app, deps as unknown as Parameters<typeof registerUploadRoutes>[1])
  try {
    await run({ actAs: (context) => { acting = context }, app, fileService, prisma, seed })
  } finally {
    await app.close()
    await cleanup(prisma, seed)
    await prisma.$disconnect()
    await rm(storagePath, { force: true, recursive: true })
  }
}

/** A message sent at a fixed minute, carrying the named files. */
const sendFiles = async (
  { fileService, prisma, seed }: Harness,
  input: {
    agentId?: string
    basisUserId?: string
    deleted?: boolean
    filenames: string[]
    minute: number
    rootMessageId?: string
    role?: 'assistant' | 'system' | 'user'
    threadId?: string
  },
): Promise<string> => {
  const message = await prisma.message.create({
    data: {
      content: '',
      createdAt: new Date(Date.UTC(2026, 0, 1, 9, input.minute)),
      deletedAt: input.deleted ? new Date() : null,
      role: input.role ?? 'user',
      rootMessageId: input.rootMessageId,
      threadId: input.threadId ?? seed.threadId,
      agentId: input.agentId,
      userId: input.agentId ? null : seed.senderId,
      ...(input.basisUserId ? {
        basisScopes: {
          create: { organizationId: seed.organizationId, scopeId: input.basisUserId, scopeType: 'user' },
        },
      } : {}),
    },
  })
  for (const filename of input.filenames) {
    const { attachment } = await storeFile(fileService, seed, seed.senderId, filename)
    await prisma.attachment.update({ where: { id: attachment.id }, data: { messageId: message.id } })
  }
  return message.id
}

const readPage = async (app: Harness['app'], channelId: string, query = ''): Promise<FilePage> => {
  const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${channelId}/files${query}` })
  assert.equal(response.statusCode, 200, response.body)
  return response.json() as FilePage
}

test('a files cursor round-trips and a damaged one is refused', () => {
  const cursor = { id: randomUUID(), sentAt: new Date('2026-01-01T09:30:00.123Z') }
  assert.deepEqual(decodeChannelFileCursor(encodeChannelFileCursor(cursor)), cursor)
  assert.equal(decodeChannelFileCursor('not-a-cursor'), null)
  assert.equal(decodeChannelFileCursor(Buffer.from('2026-01-01T09:30:00.000Z|nope').toString('base64url')), null)
})

runDatabaseTest('a conversation lists every thread\'s files newest first, a page at a time', async () => {
  await withFiles(async (harness) => {
    const { app, fileService, prisma, seed } = harness
    const second = await prisma.thread.create({ data: { channelId: seed.channelId, title: 'Second' } })
    await sendFiles(harness, { filenames: ['one.txt'], minute: 1 })
    const root = await sendFiles(harness, { filenames: ['two.txt'], minute: 2, threadId: second.id })
    const agent = await prisma.agent.create({ data: {
      name: 'Scout', organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId,
    } })
    await sendFiles(harness, { agentId: agent.id, filenames: ['three.txt'], minute: 3, role: 'assistant' })
    await sendFiles(harness, { filenames: ['four.txt'], minute: 4, threadId: second.id, rootMessageId: root })
    await sendFiles(harness, { filenames: ['five.txt'], minute: 5 })
    // None of these is a file of the conversation: a deleted message's, a
    // kickoff row the feed never shows, and an upload that was never sent.
    await sendFiles(harness, { deleted: true, filenames: ['deleted.txt'], minute: 6 })
    await sendFiles(harness, { filenames: ['kickoff.txt'], minute: 7, role: 'system' })
    await storeFile(fileService, seed, seed.senderId, 'unsent.txt')

    const names: string[] = []
    let query = '?limit=2'
    const pages: number[] = []
    for (;;) {
      const page = await readPage(app, seed.channelId, query)
      pages.push(page.data.length)
      names.push(...page.data.map((file) => file.filename))
      assert.equal(page.meta.prevCursor, null)
      if (!page.meta.nextCursor) {
        assert.equal(page.meta.hasMore, false)
        break
      }
      query = `?limit=2&cursor=${encodeURIComponent(page.meta.nextCursor)}`
    }

    assert.deepEqual(names, ['five.txt', 'four.txt', 'three.txt', 'two.txt', 'one.txt'])
    assert.deepEqual(pages, [2, 2, 1])
    const whole = await readPage(app, seed.channelId)
    assert.deepEqual(whole.data.map((file) => file.threadId),
      [seed.threadId, second.id, seed.threadId, second.id, seed.threadId])
    assert.deepEqual(whole.data[1]?.source, {
      threadTitle: 'Second', rootMessageId: root, sentAt: '2026-01-01T09:04:00.000Z', authorName: 'Sender',
    })
    assert.equal(whole.data[2]?.source?.authorName, 'Scout')
    assert.equal(whole.data[3]?.source?.rootMessageId, null)
    assert.equal(whole.meta.hasMore, false)
  })
})

runDatabaseTest('This chat narrows the entitled list before paging, including on later pages', async () => {
  await withFiles(async (harness) => {
    const { app, prisma, seed } = harness
    const chat = await prisma.thread.create({ data: { channelId: seed.channelId, title: 'Review' } })
    await sendFiles(harness, { filenames: ['older.txt'], minute: 1, threadId: chat.id })
    await sendFiles(harness, { filenames: ['other.txt'], minute: 2 })
    await sendFiles(harness, { filenames: ['newer.txt'], minute: 3, threadId: chat.id })
    await sendFiles(harness, { filenames: ['latest.txt'], minute: 4 })
    const filter = '?limit=1&threadId=' + chat.id
    const first = await readPage(app, seed.channelId, filter)
    assert.deepEqual(first.data.map(file => file.filename), ['newer.txt'])
    assert.ok(first.meta.nextCursor)
    const next = await readPage(app, seed.channelId, filter + '&cursor=' + encodeURIComponent(first.meta.nextCursor))
    assert.deepEqual(next.data.map(file => file.filename), ['older.txt'])
    assert.equal(next.meta.hasMore, false)
    const missing = await readPage(app, seed.channelId, '?threadId=' + randomUUID())
    assert.deepEqual(missing.data, [])
    assert.equal(missing.meta.hasMore, false)
    const invalid = await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${seed.channelId}/files?threadId=bad` })
    assert.equal(invalid.statusCode, 400)
  })
})

runDatabaseTest('a conversation with no files answers an empty page', async () => {
  await withFiles(async ({ app, seed }) => {
    const page = await readPage(app, seed.channelId)
    assert.deepEqual(page.data, [])
    assert.deepEqual(page.meta, { hasMore: false, nextCursor: null, prevCursor: null })
  })
})

runDatabaseTest('a damaged cursor is refused rather than read as the first page', async () => {
  await withFiles(async ({ app, seed }) => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${seed.channelId}/files?cursor=zzz` })
    assert.equal(response.statusCode, 400)
    assert.equal((response.json() as { error: { code: string } }).error.code, 'INVALID_CURSOR')
  })
})

runDatabaseTest('a person outside a private conversation is refused', async () => {
  await withFiles(async (harness) => {
    const { actAs, app, prisma, seed } = harness
    await sendFiles(harness, { filenames: ['private.txt'], minute: 1 })
    await prisma.channel.update({ where: { id: seed.channelId }, data: { visibility: 'private' } })
    const outsider = await prisma.user.create({
      data: { displayName: 'Outsider', email: `channel-files-${randomUUID()}@example.com` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: seed.organizationId, role: 'member', userId: outsider.id },
    })
    await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: outsider.id } })
    try {
      actAs(actorContextFor(seed, outsider.id))
      const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${seed.channelId}/files` })
      assert.equal(response.statusCode, 404)
      assert.equal((response.json() as { error: { code: string } }).error.code, 'CHANNEL_NOT_FOUND')

      actAs(actorContextFor(seed, seed.otherUserId))
      const member = await readPage(app, seed.channelId)
      assert.deepEqual(member.data.map((file) => file.filename), ['private.txt'])
    } finally {
      await prisma.user.delete({ where: { id: outsider.id } })
    }
  })
})

runDatabaseTest('another team\'s conversation is missing, for one of its own members too', async () => {
  await withFiles(async (harness) => {
    const { actAs, app, prisma, seed } = harness
    await sendFiles(harness, { filenames: ['team-one.txt'], minute: 1 })
    const project = await prisma.project.create({ data: { name: 'other', organizationId: seed.organizationId } })
    const team = await prisma.team.create({ data: { name: 'other', projectId: project.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: seed.senderId } })
    try {
      actAs({
        ...actorContextFor(seed, seed.senderId),
        tenant: { organizationId: seed.organizationId, projectId: project.id, teamId: team.id },
      })
      const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/channels/${seed.channelId}/files` })
      assert.equal(response.statusCode, 404)
    } finally {
      await prisma.team.delete({ where: { id: team.id } })
      await prisma.project.delete({ where: { id: project.id } })
    }
  })
})

runDatabaseTest('a file the download route refuses is not listed, and the page is still filled', async () => {
  await withFiles(async (harness) => {
    const { actAs, app, seed } = harness
    await sendFiles(harness, { filenames: ['old-one.txt'], minute: 1 })
    await sendFiles(harness, { filenames: ['old-two.txt'], minute: 2 })
    // Replies drawn from the sender's private material: theirs to read, withheld from the other member.
    await sendFiles(harness, { basisUserId: seed.senderId, filenames: ['private-a.txt'], minute: 3, role: 'assistant' })
    await sendFiles(harness, { basisUserId: seed.senderId, filenames: ['private-b.txt'], minute: 4, role: 'assistant' })
    await sendFiles(harness, { filenames: ['new.txt'], minute: 5 })

    const own = await readPage(app, seed.channelId)
    assert.deepEqual(own.data.map((file) => file.filename),
      ['new.txt', 'private-b.txt', 'private-a.txt', 'old-two.txt', 'old-one.txt'])
    const withheld = own.data.filter((file) => file.filename.startsWith('private-'))

    actAs(actorContextFor(seed, seed.otherUserId))
    const first = await readPage(app, seed.channelId, '?limit=2&threadId=' + seed.threadId)
    assert.deepEqual(first.data.map((file) => file.filename), ['new.txt', 'old-two.txt'])
    assert.ok(first.meta.nextCursor)
    const rest = await readPage(app, seed.channelId, `?limit=2&cursor=${encodeURIComponent(first.meta.nextCursor)}`)
    assert.deepEqual(rest.data.map((file) => file.filename), ['old-one.txt'])
    assert.equal(rest.meta.hasMore, false)

    // The list and the per-file route answer alike, file by file.
    for (const file of withheld) {
      const download = await app.inject({ method: 'GET', url: `/api/attachments/${file.id}` })
      assert.equal(download.statusCode, 404)
    }
    for (const file of [...first.data, ...rest.data]) {
      const download = await app.inject({ method: 'GET', url: `/api/attachments/${file.id}` })
      assert.equal(download.statusCode, 200)
    }
  })
})
