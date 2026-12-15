import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { encodeKeysetCursor } from '@nessie/schemas'

import { searchProjectTasks, TicketSearchCursorError } from '../src/project-task-search.js'
import { encodeSearchAnchor } from '../src/ticket-search-cursor.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const SECRET = 'ticket-list-coverage-secret'

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Coverage', email: `list-coverage-${suffix}@test.local` } })
  const org = await prisma.organization.create({ data: { name: `list-coverage-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: home.id } })
  const otherTeam = await prisma.team.create({ data: { name: `Other ${suffix}`, projectId: home.id } })
  const work = (await prisma.project.create({ data: { organizationId: org.id, teamId: team.id, name: 'Work' } })).id
  const foreign = (await prisma.project.create({ data: { organizationId: org.id, teamId: otherTeam.id, name: 'Foreign' } })).id
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: home.id,
    label: 'Private', slug: `private-${suffix}`, visibility: 'private' } })
  const agent = await prisma.agent.create({ data: { name: 'Helper', organizationId: org.id, teamId: team.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running',
    threadId: (await prisma.thread.create({ data: { channelId: room.id } })).id } })
  return {
    org, team, work, foreign, run, user,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    },
  }
}

const optionsFor = (s: Awaited<ReturnType<typeof seed>>, textMode: 'any' | 'all', credentialId = 'cred-1') => ({
  projectIds: [s.work],
  teamId: s.team.id,
  textMode,
  continuation: { secret: SECRET, userId: s.user.id, credentialId },
  isReadable: async () => true,
})

runDatabaseTest('searchProjectTasks any-word coverage ranks the list while pickers keep all words', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const make = (projectId: string, title: string, extra: Record<string, unknown> = {}) =>
    prisma.task.create({ data: { organizationId: s.org.id, projectId, title, ...extra } }).then((row) => row.id)

  const older = new Date('2026-01-01T00:00:00.000Z')
  const newer = new Date('2026-06-01T00:00:00.000Z')
  const full = await make(s.work, 'Harbor Lantern readiness recovery brief', { updatedAt: older })
  const bait = await make(s.work, 'Harbor Lantern',
    { detail: 'harbor lantern harbor lantern harbor lantern harbor lantern', updatedAt: newer })
  const partial = await make(s.work, 'Harbor Lantern readiness', { updatedAt: new Date('2026-05-01T00:00:00.000Z') })
  const odd = await make(s.work, 'Quarterly invoice run', { updatedAt: newer })
  const czech = await make(s.work, 'Přístav Lucerna připravenost obnova', { updatedAt: older })
  const foreign = await make(s.foreign, 'Harbor Lantern readiness recovery brief foreign')
  const hidden = await make(s.work, 'Harbor Lantern readiness recovery brief hidden', { runId: s.run.id })
  const query = 'Harbor Lantern readiness recovery brief'

  await t.test('X4: any-word finds the partial rows and coverage beats recency and rank bait', async () => {
    const page = await searchProjectTasks(prisma, s.org.id, { text: query, limit: 20 }, optionsFor(s, 'any'))
    assert.deepEqual(page.data.map((row) => row.id), [full, partial, bait])
    assert.ok(!page.data.some((row) => row.id === odd || row.id === foreign || row.id === hidden))
  })

  await t.test('the picker all-words mode still requires every word', async () => {
    const page = await searchProjectTasks(prisma, s.org.id, { text: query, limit: 20 }, optionsFor(s, 'all'))
    assert.deepEqual(page.data.map((row) => row.id), [full])
    assert.deepEqual(await searchProjectTasks(prisma, s.org.id, { text: 'Harbor Lantern readyness', limit: 20 },
      optionsFor(s, 'all')), { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } })
  })

  await t.test('a one-word query is identical in both modes', async () => {
    const anyPage = await searchProjectTasks(prisma, s.org.id, { text: 'invoice', limit: 20 }, optionsFor(s, 'any'))
    const allPage = await searchProjectTasks(prisma, s.org.id, { text: 'invoice', limit: 20 }, optionsFor(s, 'all'))
    assert.deepEqual(anyPage, allPage)
    assert.deepEqual(anyPage.data.map((row) => row.id), [odd])
  })

  await t.test('Czech, misspelt and slang queries answer on the words they match', async () => {
    assert.deepEqual((await searchProjectTasks(prisma, s.org.id,
      { text: 'přístav obnova nonsenseword', limit: 20 }, optionsFor(s, 'any'))).data.map((row) => row.id), [czech])
    assert.ok((await searchProjectTasks(prisma, s.org.id,
      { text: 'Harbor Lanturn readyness', limit: 20 }, optionsFor(s, 'any'))).data.length > 0)
    assert.deepEqual((await searchProjectTasks(prisma, s.org.id,
      { text: 'yo pls find the harbor brief thing lol', limit: 20 }, optionsFor(s, 'any'))).data[0]?.id, full)
  })

  await t.test('sealed cursors page across coverage ties without repeats and refuse tampering or a foreign mode', async () => {
    const tieMid = await make(s.work, 'Harbor Lantern backup', { updatedAt: new Date('2026-04-01T00:00:00.000Z') })
    const tieOld = await make(s.work, 'Harbor Lantern retro', { updatedAt: new Date('2026-03-01T00:00:00.000Z') })
    const filters = { text: 'Harbor Lantern readiness recovery backup retro', limit: 2 }
    const first = await searchProjectTasks(prisma, s.org.id, filters, optionsFor(s, 'any'))
    assert.deepEqual(first.data.map((row) => row.id), [full, partial])
    assert.equal(first.meta.hasMore, true)
    assert.ok(first.meta.nextCursor)

    const second = await searchProjectTasks(prisma, s.org.id,
      { ...filters, cursor: first.meta.nextCursor }, optionsFor(s, 'any'))
    assert.deepEqual(second.data.map((row) => row.id), [tieMid, tieOld])
    assert.equal(second.meta.hasMore, true)

    const third = await searchProjectTasks(prisma, s.org.id,
      { ...filters, cursor: second.meta.nextCursor! }, optionsFor(s, 'any'))
    assert.deepEqual(third.data.map((row) => row.id), [bait])
    assert.equal(third.meta.hasMore, false)

    const back = await searchProjectTasks(prisma, s.org.id,
      { ...filters, direction: 'backward', cursor: second.meta.prevCursor! }, optionsFor(s, 'any'))
    assert.deepEqual(back.data.map((row) => row.id), [full, partial])

    const rejects = (nextFilters: Parameters<typeof searchProjectTasks>[2], options = optionsFor(s, 'any')) =>
      assert.rejects(searchProjectTasks(prisma, s.org.id, nextFilters, options), TicketSearchCursorError)
    await rejects({ ...filters, cursor: first.meta.nextCursor }, optionsFor(s, 'all'))
    await rejects({ ...filters, cursor: first.meta.nextCursor }, optionsFor(s, 'any', 'cred-2'))
    await rejects({ ...filters, cursor: first.meta.nextCursor }, { ...optionsFor(s, 'any'), projectIds: [s.foreign] })
    await rejects({ ...filters, cursor: first.meta.nextCursor, text: 'Harbor Lantern' })
    const mid = Math.floor(first.meta.nextCursor.length / 2)
    const tampered = `${first.meta.nextCursor.slice(0, mid)}${first.meta.nextCursor[mid] === 'A' ? 'B' : 'A'}${first.meta.nextCursor.slice(mid + 1)}`
    await rejects({ ...filters, cursor: tampered })
    await rejects({ ...filters, cursor: encodeKeysetCursor({ createdAt: newer, id: full }) })
    const unsealed = { projectIds: [s.work], teamId: s.team.id, textMode: 'any' as const, isReadable: async () => true }
    await rejects({ ...filters, cursor: encodeKeysetCursor({ createdAt: newer, id: full }) }, unsealed)
    const pageOneAnchor = first.data[1]!
    const unsealedPage = await searchProjectTasks(prisma, s.org.id,
      { ...filters, cursor: encodeSearchAnchor({
        createdAt: new Date(pageOneAnchor.updatedAt), id: pageOneAnchor.id, coverage: 3,
      }, false, true) }, unsealed)
    assert.deepEqual(unsealedPage.data.map((row) => row.id), [tieMid, tieOld])
    await rejects({ ...filters, cursor: encodeSearchAnchor({ createdAt: newer, id: full, coverage: -1 }, false, true) })
    await rejects({ ...filters, cursor: encodeSearchAnchor({ createdAt: newer, id: full }, false, true) },
      optionsFor(s, 'all'))
  })
})
