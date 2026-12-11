import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { listTicketTextMatches, searchProjectTasks } from '../src/index.js'

/**
 * The one ticket text matcher (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md,
 * tranche T1): what counts as a ticket's words, and that admission sits in
 * every arm's own query, so the structural list never meets a hidden row.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const allowAll = { isReadable: async () => true }

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Matcher', email: `matcher-${suffix}@test.local` } })
  const org = await prisma.organization.create({ data: { name: `matcher-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: home.id } })
  const project = async (name: string) =>
    (await prisma.project.create({ data: { organizationId: org.id, teamId: team.id, name } })).id
  const work = await project('Work')
  const other = await project('Other')
  const [text, area] = await Promise.all([
    prisma.taskFieldDefinition.create({ data: { organizationId: org.id, projectId: work, name: 'Customer',
      type: 'text', position: 0 } }),
    prisma.taskFieldDefinition.create({ data: { organizationId: org.id, projectId: work, name: 'Area',
      type: 'multi_select', position: 1, options: [{ id: 'o-1', label: 'Zahraničí' }, { id: 'o-2', label: 'Doma' }] } }),
  ])
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: home.id,
    label: 'Private', slug: `private-${suffix}`, visibility: 'private' } })
  const agent = await prisma.agent.create({ data: { name: 'Helper', organizationId: org.id, teamId: team.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running',
    threadId: (await prisma.thread.create({ data: { channelId: room.id } })).id } })
  const ticket = async (projectId: string, title: string, extra: Record<string, unknown> = {}, comment?: string,
    deletedAt?: Date) => {
    const created = await prisma.task.create({ data: { organizationId: org.id, projectId, title, ...extra } })
    if (comment) {
      await prisma.taskComment.create({ data: { organizationId: org.id, taskId: created.id, authorUserId: user.id,
        body: comment, ...(deletedAt ? { deletedAt } : {}) } })
    }
    return created.id
  }
  const ids = {
    comment: await ticket(work, 'One', {}, 'Faktura nesedí o korunu'),
    field: await ticket(work, 'Two', { fieldValues: { [text.id]: 'Faktura Grünwald' } }),
    option: await ticket(work, 'Three', { fieldValues: { [area.id]: ['o-2', 'o-1'] } }),
    archived: await ticket(work, 'Four', { archivedAt: new Date() }, 'faktura z archivu'),
    deleted: await ticket(work, 'Five', {}, 'faktura smazaná', new Date()),
    hiddenRun: await ticket(work, 'Six', { runId: run.id }, 'faktura z soukromé místnosti'),
    otherProject: await ticket(other, 'Seven', {}, 'faktura jinde'),
  }
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
  return { org, team, work, other, ids, cleanup }
}

runDatabaseTest('the matcher admits inside its own query, in every place a ticket has words', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const admission = { organizationId: s.org.id, teamId: s.team.id, projectIds: [s.work], includeArchived: false }
  const match = async (text: string, over: Partial<typeof admission> = {}) =>
    (await listTicketTextMatches(prisma, { ...admission, ...over }, text)).map((row) => row.id).sort()
  const sorted = (...list: string[]) => [...list].sort()

  await t.test('a comment, a text value and a chosen option are words of the ticket', async () => {
    assert.deepEqual(await match('faktura'), sorted(s.ids.comment, s.ids.field))
    assert.deepEqual(await match('zahraničí'), [s.ids.option], 'any chosen option of several')
    assert.deepEqual(await match('KORUNU'), [s.ids.comment], 'case folds in any script')
  })

  await t.test('deleted comments, private run tickets and other projects never match', async () => {
    assert.deepEqual(await match('smazaná'), [])
    assert.deepEqual(await match('soukromé'), [])
    assert.deepEqual(await match('jinde'), [])
    assert.deepEqual(await match('jinde', { projectIds: [s.other] }), [s.ids.otherProject])
    assert.deepEqual(await match('faktura', { projectIds: [] }), [])
  })

  await t.test('archived tickets only for a list that asks for them', async () => {
    assert.deepEqual(await match('archivu'), [])
    assert.deepEqual(await match('archivu', { includeArchived: true }), [s.ids.archived])
    const list = async (includeArchived: boolean) => (await searchProjectTasks(prisma, s.org.id,
      { text: 'faktura', includeArchived }, { ...allowAll, projectIds: [s.work] })).data.map((task) => task.id).sort()
    assert.deepEqual(await list(false), sorted(s.ids.comment, s.ids.field))
    assert.deepEqual(await list(true), sorted(s.ids.comment, s.ids.field, s.ids.archived))
  })

  await t.test('an exact id goes through the same admission', async () => {
    assert.deepEqual(await match(s.ids.comment), [s.ids.comment])
    assert.deepEqual(await match(`ticket:${s.ids.field}`), [s.ids.field])
    for (const hidden of [s.ids.hiddenRun, s.ids.otherProject, s.ids.archived, randomUUID()]) {
      assert.deepEqual(await match(hidden), [], hidden)
    }
  })

  await t.test('a hidden row never reaches the walk, so it never spends the scan budget', async () => {
    let asked = 0
    const page = await searchProjectTasks(prisma, s.org.id, { text: 'faktura' }, {
      projectIds: [s.work],
      isReadable: async () => { asked += 1; return true },
    })
    assert.deepEqual(page.data.map((task) => task.id).sort(), sorted(s.ids.comment, s.ids.field))
    assert.equal(asked, 2, 'only admitted matches are offered to the per-row check')
  })
})
