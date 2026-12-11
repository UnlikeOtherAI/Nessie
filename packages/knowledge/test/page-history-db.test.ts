import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient, type Prisma } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { FOLDER_SYNC_RETENTION_DAYS, type DocumentActivityEntry } from '@nessie/schemas'

import { recordKnowledgeChange } from '../src/change-journal.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { PageHistoryError, readPageHistory, type ReadPageHistoryInput } from '../src/page-history.js'
import type { KnowledgePageRecord } from '../src/types.js'

/**
 * A document's history (docs/standards/history-reads.md): the page's creation,
 * every version saved with who saved it, and the change journal's renames,
 * moves, archive, restore and publish rows, on one newest-first timeline. Two
 * sources with two retentions, so the tests are about where the list may
 * honestly end: a version the viewer may not read is left out in the query, a
 * journal row older than the window is not told even while it is still there,
 * and a page that no longer exists answers as missing.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-10T12:00:00.000Z')
const WINDOW = FOLDER_SYNC_RETENTION_DAYS.journal * DAY
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY)
const day = (iso: string) => new Date(iso)

type Actor = { id: string; type: 'agent' | 'system' | 'user' }
type Page = NonNullable<Awaited<ReturnType<typeof readPageHistory>>>

const seed = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `page-history-${suffix}` } })
  const organizationId = organization.id
  const user = await prisma.user.create({
    data: { displayName: 'writer', email: `page-history-${suffix}@test.local` },
  })
  const agent = await prisma.agent.create({ data: { name: `scribe-${suffix}`, organizationId } })
  await prisma.organizationMember.create({ data: { organizationId, userId: user.id } })
  const project = await prisma.project.create({ data: { name: `page-history-${suffix}`, organizationId } })
  const space = await prisma.knowledgeSpace.create({ data: {
    createdBy: user.id, name: `page-history-${suffix}`, organizationId, projectId: project.id, visibility: 'project',
  } })
  const provider = createNativeKnowledgeProvider(prisma)
  t.after(async () => {
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const ada: Actor = { id: user.id, type: 'user' }

  /** A document created now, or at a given time. Its first version is created with it. */
  const createPage = async (createdAt?: Date) => {
    const page = await provider.createPage({ organizationId, spaceId: space.id, title: 'Pricing', kind: 'document',
      body: '<p>first</p>', authorId: user.id, authorType: 'user', createdBy: user.id })
    if (createdAt) {
      await prisma.knowledgePage.update({ where: { id: page.id }, data: { createdAt } })
      // The first version is saved with the page.
      await prisma.knowledgePageVersion.updateMany({ where: { pageId: page.id }, data: { createdAt } })
    }
    return page.id
  }
  /** A saved version at a fixed time; with a basis scope when `privateRoom` is named. */
  const version = (pageId: string, versionNumber: number, createdAt: Date, actor: Actor = ada, privateRoom?: string) =>
    prisma.knowledgePageVersion.create({ data: {
      pageId, versionNumber, body: `<p>version ${versionNumber}</p>`, authorType: actor.type, authorId: actor.id,
      createdAt, changeComment: versionNumber === 2 ? 'Quarterly prices' : null,
      ...(privateRoom ? { basisScopes: { create: { organizationId, scopeId: privateRoom, scopeType: 'channel' } } } : {}),
    }, select: { id: true } })
  /** One journal row at a fixed time. */
  const journal = async (change: { kind: 'page_moved' | 'page_published' | 'page_renamed' | 'version_created';
    pageId: string; versionId?: string }, createdAt: Date, actor: Actor = ada) => {
    const seq = await recordKnowledgeChange(prisma as unknown as Prisma.TransactionClient, {
      organizationId, spaceId: space.id, actor, ...(change.kind === 'version_created' ? { revision: 1 } : {}), ...change,
    })
    await prisma.knowledgeChangeJournal.update({ where: { seq }, data: { createdAt } })
    return seq
  }
  const reader = (...scopes: Array<{ scopeId: string; scopeType: string }>): DisclosureViewer =>
    ({ kind: 'user', userId: user.id, scopes: [{ scopeId: organizationId, scopeType: 'organization' }, ...scopes] })
  const read = (page: KnowledgePageRecord, options: Omit<ReadPageHistoryInput, 'disclosureViewer' | 'page' | 'query'>
    & { before?: string; limit?: number; viewer?: DisclosureViewer | null } = {}) => readPageHistory(prisma, {
    page,
    query: { limit: options.limit ?? 20, ...(options.before ? { before: options.before } : {}) },
    disclosureViewer: options.viewer === undefined ? reader() : options.viewer,
    ...(options.now ? { now: options.now } : {}),
    ...(options.presentAgents ? { presentAgents: options.presentAgents } : {}),
  })
  const refreshed = async (pageId: string) => {
    const page = await provider.getPage(organizationId, pageId)
    assert.ok(page)
    return page
  }
  /** Every page of a history, oldest last. */
  const walk = async (pageId: string, limit = 2) => {
    const page = await refreshed(pageId)
    const pages: Page[] = []
    let before: string | undefined
    for (;;) {
      const history = (await read(page, { before, limit, now: NOW }))!
      pages.push(history)
      if (!history.next) return pages
      assert.ok(pages.length < 50, 'a walk ends')
      before = history.next
    }
  }
  return { prisma, organizationId, user, agent, ada, createPage, version, journal, read, reader, refreshed, walk }
}

const lines = (entries: readonly DocumentActivityEntry[]) =>
  entries.map((entry) => `${entry.kind}${entry.versionNumber ?? ''}`)
const ids = (entries: readonly DocumentActivityEntry[]) => entries.map((entry) => entry.id)

dbTest('the creation, every saved version and the journal’s changes are one newest-first timeline, each with who made it', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-12-01T09:00:00.000Z'))
  await s.version(pageId, 2, day('2026-12-03T10:00:00.000Z'), { id: s.agent.id, type: 'agent' })
  await s.journal({ kind: 'page_renamed', pageId }, day('2026-12-04T08:00:00.000Z'))
  await s.journal({ kind: 'page_moved', pageId }, day('2026-12-05T08:00:00.000Z'), { id: 'system', type: 'system' })
  await s.version(pageId, 3, day('2026-12-06T11:00:00.000Z'))
  await s.journal({ kind: 'page_published', pageId }, day('2026-12-07T12:00:00.000Z'))

  const history = (await s.read(await s.refreshed(pageId), { now: NOW }))!
  assert.deepEqual(lines(history.entries), ['published', 'version_saved3', 'moved', 'renamed', 'version_saved2', 'version_saved1', 'created'])
  assert.deepEqual([history.end, history.more, history.next], ['history', false, null])
  assert.deepEqual(history.retention, { kind: 'with_thing' },
    'a page younger than the window has every row it ever wrote')
  const [published, saved3, moved, , saved2, , created] = history.entries
  assert.deepEqual([published.actor, published.versionNumber, published.note], [{ kind: 'user', userId: s.user.id }, null, null])
  assert.deepEqual([saved3.at, saved3.actor, saved3.note, saved3.versionNumber],
    ['2026-12-06T11:00:00.000Z', { kind: 'user', userId: s.user.id }, null, 3])
  assert.deepEqual([saved2.actor, saved2.note, saved2.versionNumber], [{ kind: 'agent', agentId: s.agent.id }, 'Quarterly prices', 2])
  assert.deepEqual([moved.actor, moved.versionNumber], [{ kind: 'system' }, null])
  assert.deepEqual([created.actor, created.at, created.kind, created.versionNumber],
    [{ kind: 'user', userId: s.user.id }, '2026-12-01T09:00:00.000Z', 'created', null])
  // Every id is unique across the page's two sources, so a key or a cursor cannot collide.
  assert.equal(new Set(ids(history.entries)).size, history.entries.length)
  assert.deepEqual(history.entries.map((entry) => entry.id.slice(0, 1)), ['j', 'v', 'j', 'j', 'v', 'v', 'p'])
})

dbTest('a page older than the window is not told journal rows from before it, even while they are still there, and says so', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(daysAgo(60))
  await s.version(pageId, 2, daysAgo(45))
  await s.journal({ kind: 'page_renamed', pageId }, daysAgo(40))
  await s.journal({ kind: 'page_moved', pageId }, daysAgo(WINDOW / DAY + 1))
  await s.journal({ kind: 'page_published', pageId }, daysAgo(5))
  await s.version(pageId, 3, daysAgo(2))
  const page = await s.refreshed(pageId)
  const cutoff = new Date(NOW.getTime() - WINDOW)
  const stored = await s.prisma.knowledgeChangeJournal.count({ where: { pageId, kind: { not: 'page_created' } } })
  assert.equal(stored, 3, 'the prune has not run: the old row is still stored')

  const history = (await s.read(page, { now: NOW }))!
  assert.deepEqual(lines(history.entries), ['version_saved3', 'published', 'version_saved2', 'version_saved1', 'created'])
  assert.deepEqual(history.retention, { kind: 'since', at: cutoff.toISOString() },
    'the page says from when on it can answer: a date that follows from the clock alone')
  // A version older than the window is kept with the document; only the journal is pruned.
  assert.deepEqual([history.end, history.more], ['history', false])

  // A request for older changes than the window: versions still answer, the journal does not.
  const first = (await s.read(page, { now: NOW, limit: 2 }))!
  assert.deepEqual([first.end, first.more], ['page', true])
  const rest = await s.read(page, { now: NOW, before: first.next! })
  assert.deepEqual([rest!.end, lines(rest!.entries)], ['history', ['version_saved2', 'version_saved1', 'created']])
})

dbTest('a walk over every page repeats nothing and loses nothing, across both sources and through one stored instant', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-11-20T09:00:00.000Z'))
  const same = day('2026-11-25T10:00:00.000Z')
  await s.version(pageId, 2, day('2026-11-21T10:00:00.000Z'))
  await s.journal({ kind: 'page_renamed', pageId }, day('2026-11-22T10:00:00.000Z'))
  await s.version(pageId, 3, same)
  await s.journal({ kind: 'page_moved', pageId }, same)
  await s.journal({ kind: 'page_published', pageId }, same)
  await s.version(pageId, 4, day('2026-11-26T10:00:00.000Z'))

  // A version and two journal rows share one instant: the version is the newer line, then the rows by seq.
  const pages = await s.walk(pageId, 3)
  assert.deepEqual(pages.map((history) => history.end), ['page', 'page', 'history'])
  assert.deepEqual(pages.slice(0, -1).map((history) => history.more), [true, true])
  assert.deepEqual(lines(pages.flatMap((history) => history.entries)), [
    'version_saved4', 'version_saved3', 'published', 'moved', 'renamed', 'version_saved2', 'version_saved1', 'created',
  ])
  // Walking in twos reaches the same lines in the same order.
  assert.deepEqual(lines((await s.walk(pageId, 2)).flatMap((history) => history.entries)),
    lines(pages.flatMap((history) => history.entries)))

  const page = await s.refreshed(pageId)
  for (const before of ['garbage', `${same.toISOString()}_x3`, `${same.toISOString()}_j`]) {
    await assert.rejects(s.read(page, { now: NOW, before }),
      (error: unknown) => error instanceof PageHistoryError, JSON.stringify(before))
  }
})

dbTest('a version the viewer may not read is left out in the query, before the limit, exactly as the version list leaves it', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-11-20T09:00:00.000Z'))
  const privateRoom = randomUUID()
  await s.version(pageId, 2, day('2026-11-22T10:00:00.000Z'), s.ada, privateRoom)
  await s.version(pageId, 3, day('2026-11-23T10:00:00.000Z'))
  await s.version(pageId, 4, day('2026-11-24T10:00:00.000Z'), s.ada, privateRoom)
  await s.journal({ kind: 'page_renamed', pageId }, day('2026-11-25T10:00:00.000Z'))
  const page = await s.refreshed(pageId)

  const restricted = (await s.read(page, { now: NOW }))!
  assert.deepEqual(lines(restricted.entries), ['renamed', 'version_saved3', 'version_saved1', 'created'])
  assert.equal(JSON.stringify(restricted).includes(privateRoom), false, 'the withheld version is not in the answer')
  // Both slots are filled with readable lines although two withheld rows sit among the next ones.
  const first = (await s.read(page, { now: NOW, limit: 2 }))!
  assert.deepEqual([first.end, first.more, lines(first.entries)], ['page', true, ['renamed', 'version_saved3']])

  // A reader who holds the room reads them; an autonomous run reads only what carries no basis; nobody denied reads a version.
  const holder = (await s.read(page, { now: NOW, viewer: s.reader({ scopeId: privateRoom, scopeType: 'channel' }) }))!
  assert.deepEqual(lines(holder.entries), ['renamed', 'version_saved4', 'version_saved3', 'version_saved2', 'version_saved1', 'created'])
  const autonomous = (await s.read(page, { now: NOW, viewer: { kind: 'autonomous' } }))!
  assert.deepEqual(lines(autonomous.entries), ['renamed', 'version_saved3', 'version_saved1', 'created'])
  const denied = (await s.read(page, { now: NOW, viewer: { kind: 'denied' } }))!
  // The page's own creation is the page's, not a version's; the gate before this read admits the page.
  assert.deepEqual(lines(denied.entries), ['renamed', 'created'])

  // With the withheld versions gone, the restricted reader is told exactly the same thing.
  await s.prisma.knowledgePageVersion.deleteMany({ where: { pageId, versionNumber: { in: [2, 4] } } })
  assert.deepEqual(lines((await s.read(page, { now: NOW }))!.entries), lines(restricted.entries))
  assert.deepEqual(lines((await s.read(page, { now: NOW, limit: 2 }))!.entries), lines(first.entries))
})

dbTest('withheld versions never crowd a page out: the limit counts only what the reader may be told', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-11-20T09:00:00.000Z'))
  const privateRoom = randomUUID()
  for (const [number, hour] of [[2, 10], [3, 11], [4, 12], [5, 13]] as const) {
    await s.version(pageId, number, day(`2026-11-22T${hour}:00:00.000Z`), s.ada, privateRoom)
  }
  const page = await s.refreshed(pageId)
  const first = (await s.read(page, { now: NOW, limit: 1 }))!
  assert.deepEqual([first.end, first.more, lines(first.entries)], ['page', true, ['version_saved1']],
    'four withheld versions are newer than the readable one and take no slot')
  const rest = (await s.read(page, { now: NOW, limit: 1, before: first.next! }))!
  assert.deepEqual([rest.end, rest.more, lines(rest.entries)], ['history', false, ['created']])
})

dbTest('a page that no longer exists answers as missing, whatever its journal rows still say', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage()
  const admitted = await s.refreshed(pageId)
  await s.prisma.knowledgePage.update({ where: { id: pageId }, data: { deletedAt: NOW } })
  assert.equal(await s.read(admitted), null, 'the record the caller admitted is asked again')
  assert.ok(await s.prisma.knowledgeChangeJournal.count({ where: { pageId } }) > 0, 'the journal outlives the page')
})

dbTest('a save is read from its version, never from a version_created row that outlived the version it named', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-11-20T09:00:00.000Z'))
  // An autosave that collapsed: its journal row names a version that is gone.
  await s.journal({ kind: 'version_created', pageId, versionId: randomUUID() }, day('2026-11-21T10:00:00.000Z'))
  await s.version(pageId, 2, day('2026-11-22T10:00:00.000Z'))
  const history = (await s.read(await s.refreshed(pageId), { now: NOW }))!
  assert.deepEqual(lines(history.entries), ['version_saved2', 'version_saved1', 'created'])
})

dbTest('an agent author is shown as the reader may see them, and only the authors on the page are asked about', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage(day('2026-11-20T09:00:00.000Z'))
  await s.version(pageId, 2, day('2026-11-21T10:00:00.000Z'), { id: s.agent.id, type: 'agent' })
  const page = await s.refreshed(pageId)
  assert.deepEqual((await s.read(page, { now: NOW }))!.entries[0]!.actor, { kind: 'agent', agentId: s.agent.id })

  const asked: string[][] = []
  const shown = (await s.read(page, { now: NOW, limit: 1, presentAgents: async (agentIds) => {
    asked.push([...agentIds])
    return new Map(agentIds.map((agentId) => [agentId, { kind: 'unavailable' as const }]))
  } }))!
  assert.deepEqual(asked, [[s.agent.id]])
  assert.deepEqual(shown.entries[0]!.actor, { kind: 'unavailable' })
})

dbTest('the limit is capped, and one line is a page when another follows', async (t) => {
  const s = await seed(t)
  const pageId = await s.createPage()
  const page = await s.refreshed(pageId)
  assert.deepEqual(lines((await s.read(page, { limit: Number.MAX_SAFE_INTEGER }))!.entries), ['version_saved1', 'created'])
  const one = (await s.read(page, { limit: 1 }))!
  assert.deepEqual([one.end, one.more, lines(one.entries)], ['page', true, ['version_saved1']])
})
