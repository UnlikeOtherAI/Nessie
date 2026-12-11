import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { buildLexicalTsQuery, parseExactReferences } from '@nessie/retrieval'

import { createTicketSearchGenerator } from '../src/ticket-search-generator.js'

/**
 * Words are any-of and ranked by coverage (docs/plans/2026-12-09-nessie-ontology/
 * step2-search-sweep.md §2, §9 Q1): the X4 baseline lost a recovery because one
 * absent word excluded every page. A ticket with every word leads; a ticket with
 * some still answers; admission never moves with a hidden row.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Coverage', email: `coverage-${suffix}@test.local` } })
  const org = await prisma.organization.create({ data: { name: `coverage-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: home.id } })
  const otherTeam = await prisma.team.create({ data: { name: `Other ${suffix}`, projectId: home.id } })
  const project = (teamId: string, name: string) =>
    prisma.project.create({ data: { organizationId: org.id, teamId, name } }).then((row) => row.id)
  const work = await project(team.id, 'Work')
  const foreign = await project(otherTeam.id, 'Foreign')
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: home.id,
    label: 'Private', slug: `private-${suffix}`, visibility: 'private' } })
  const agent = await prisma.agent.create({ data: { name: 'Helper', organizationId: org.id, teamId: team.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running',
    threadId: (await prisma.thread.create({ data: { channelId: room.id } })).id } })
  const make = async (projectId: string, title: string, extra: Record<string, unknown> = {}) =>
    (await prisma.task.create({ data: { organizationId: org.id, projectId, title, ...extra } })).id
  return { org, team, work, foreign, run, make, user,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } }
}

runDatabaseTest('a ticket matches on any word and the one with every word leads', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const generator = createTicketSearchGenerator(prisma, { isOrganizationAdmin: true })
  const viewer = { organizationId: s.org.id, teamId: s.team.id, userId: s.user.id }
  const ask = async (text: string) => {
    const lexical = buildLexicalTsQuery(parseExactReferences(text).remainder)
    const outcome = await generator.search({ viewer, take: 20, signal: new AbortController().signal,
      query: { text, lexical, mode: 'lexical', embedding: null, embeddingModel: null, exactIds: [] } })
    assert.equal(outcome.state, 'searched')
    return outcome.hits.map((hit) => hit.card.ref.id)
  }

  const epic = await s.make(s.work, 'Harbor Lantern readiness recovery')
  // Rank bait: repeating two of the words would beat the epic on ts_rank_cd alone.
  const bait = await s.make(s.work, 'Harbor Lantern',
    { detail: 'harbor lantern harbor lantern harbor lantern harbor lantern' })
  const partial = await s.make(s.work, 'Harbor Lantern readiness')
  const odd = await s.make(s.work, 'Quarterly invoice run')
  const czech = await s.make(s.work, 'Přístav Lucerna připravenost obnova')

  await t.test('X4: the epic ranks first and the tickets short of a word still answer', async () => {
    const ids = await ask('Harbor Lantern readiness recovery brief')
    assert.deepEqual(ids.slice(0, 3), [epic, partial, bait])
    assert.ok(!ids.includes(odd))
  })

  await t.test('a one-word query answers as before', async () => {
    assert.deepEqual(await ask('invoice'), [odd])
  })

  await t.test('misspelt, slang and non-English words never exclude a ticket that matches another word', async () => {
    assert.ok((await ask('Harbor Lanturn readyness')).length > 0, 'a typo costs one word, not the answer')
    assert.ok((await ask('yo pls find the harbor thing lol')).length > 0)
    assert.deepEqual(await ask('přístav obnova nonsenseword'), [czech])
  })

  await t.test('the team boundary and hidden rows never move the answer', async () => {
    const before = await ask('Harbor Lantern readiness recovery brief')
    // Another team's ticket and a private run's ticket, each with more of the words than any visible one.
    await s.make(s.foreign, 'Harbor Lantern readiness recovery brief everything')
    await s.make(s.work, 'Harbor Lantern readiness recovery brief hidden run', { runId: s.run.id })
    assert.deepEqual(await ask('Harbor Lantern readiness recovery brief'), before)
  })
})
