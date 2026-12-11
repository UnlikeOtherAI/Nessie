import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { buildLexicalTsQuery } from '@nessie/retrieval'

import type { SpaceViewer } from '../src/access.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { searchDocumentMatches } from '../src/native-search-hybrid.js'

/**
 * Words are any-of and ranked by coverage (docs/plans/2026-12-09-nessie-ontology/
 * step2-search-sweep.md §2, §9 Q1). The X4 baseline asked for "Harbor Lantern
 * readiness recovery brief", found nothing among nine "Harbor Lantern …" pages
 * because one word was absent, and answered "unknown".
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Coverage', email: `cov-${suffix}@test.local` } })
  const org = await prisma.organization.create({ data: { name: `cov-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const projectOf = async (name: string, creator: string) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId: org.id, projectId: project.id,
      name: `${name} space`, visibility: 'project', createdBy: creator } })
    return { project, space }
  }
  const mine = await projectOf('Mine', user.id)
  // Another team's project: a space the viewer neither created nor reaches through their team.
  const hiddenProject = await projectOf('Hidden', randomUUID())
  const provider = createNativeKnowledgeProvider(prisma)
  /** A page; creating it writes its chunks. */
  const page = async (home: typeof mine, title: string, body: string) => {
    const created = await provider.createPage({ organizationId: org.id, projectId: home.project.id,
      spaceId: home.space.id, title, kind: 'document', body, createdBy: user.id, authorId: user.id,
      authorType: 'user' })
    return created.id
  }
  return { org, user, mine, hiddenProject, page,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } }
}

runDatabaseTest('a page matches on any word and the one with every word leads', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const viewer: SpaceViewer = { bypass: false, baseEntitled: true, uoaMembershipVerified: true,
    organizationRole: 'member', userId: s.user.id, projectIds: new Set([s.mine.project.id]),
    visibleAgentIds: new Set<string>(),
    team: { teamId: randomUUID(), projectIds: new Set([s.mine.project.id]), agentIds: new Set<string>() } }
  const ask = async (text: string, take = 20) => (await searchDocumentMatches(prisma,
    { organizationId: s.org.id, viewer },
    { text, lexical: buildLexicalTsQuery(text), embedding: null, embeddingModel: null, exactIds: [] },
    take)).map((match) => match.page.id)

  const brief = await s.page(s.mine, 'Harbor Lantern — original brief',
    'Harbor Lantern original brief. Readiness criteria and the recovery plan.')
  // Rank bait: repeating two of the words would beat the brief on ts_rank_cd alone.
  const bait = await s.page(s.mine, 'Harbor Lantern — logbook',
    'Harbor lantern harbor lantern harbor lantern harbor lantern harbor lantern harbor lantern.')
  const others = [] as string[]
  for (const topic of ['budget', 'rota', 'minutes', 'contacts', 'checklist', 'timeline', 'risks']) {
    others.push(await s.page(s.mine, `Harbor Lantern — ${topic}`, `Harbor Lantern ${topic} for the quarter.`))
  }
  const czech = await s.page(s.mine, 'Přístav Lucerna', 'Přístav Lucerna: připravenost a obnova.')

  await t.test('X4: nine "Harbor Lantern" pages, and the brief is in the top three', async () => {
    const ids = await ask('Harbor Lantern readiness recovery brief')
    assert.equal(ids.length, 9)
    assert.equal(ids[0], brief)
    assert.ok(ids.indexOf(brief) < 3)
    assert.ok(ids.indexOf(bait) > 0, 'repetition of fewer words does not outrank a fuller match')
    assert.ok(others.every((id) => ids.includes(id)))
  })

  await t.test('an all-words match ranks above every partial one', async () => {
    const ids = await ask('lantern readiness recovery')
    assert.equal(ids[0], brief)
  })

  await t.test('a one-word query answers as before', async () => {
    assert.equal((await ask('budget'))[0], others[0])
  })

  await t.test('misspelt, slang and non-English words never exclude a page that matches another word', async () => {
    assert.equal((await ask('Harbor Lanturn readyness recovery'))[0], brief)
    assert.ok((await ask('yo pls where is the harbor thing lol')).length > 0)
    assert.deepEqual(await ask('přístav obnova nonsenseword'), [czech])
  })

  await t.test('O-H: pages the viewer cannot read, with more matching words, change nothing', async () => {
    const text = 'Harbor Lantern readiness recovery brief'
    // Scores carry a recency term that moves with the clock; the order and the passages are the answer.
    const read = async () => (await searchDocumentMatches(prisma, { organizationId: s.org.id, viewer },
      { text, lexical: buildLexicalTsQuery(text), embedding: null, embeddingModel: null, exactIds: [] }, 5))
      .map((match) => ({ id: match.page.id, passages: match.passages.map((passage) => passage.content),
        word: match.wordPassage?.content ?? null }))
    const before = await read()
    for (let index = 0; index < 6; index += 1) {
      await s.page(s.hiddenProject, `Harbor Lantern — hidden ${index}`,
        'Harbor Lantern readiness recovery brief, every word, hidden from this reader.')
    }
    assert.deepEqual(await read(), before)
  })
})
