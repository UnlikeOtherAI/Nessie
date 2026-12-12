import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureMyDocsSpace } from '@nessie/knowledge'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'

import { registerKnowledgePageReadRoutes } from '../src/routes/knowledge-page-reads.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

/**
 * Documents in `GET /api/v1/messaging/search` (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md,
 * "Documents (T3)"; evals DC-F1–F10, DC-H1, DC-U1, DC-U3).
 *
 * Team A holds the Harbour project (Ben, Pam) with its documents, a protected
 * project only Pia is in, and Pia's own documents; team B holds the sister
 * harbour (Dev). Owen owns the organisation and sits in both teams. Every
 * document Ben may read has hidden twins that outscore it on words and on
 * meaning: in the protected project, in Pia's own space, in team B, archived,
 * and a draft whose only version Ben may not read.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'entity-search-documents'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers: meaning, not words, for queries typed in any language, slang or with typos. */
const QUERY_VECTORS: Record<string, number[]> = {
  'rounding drift': unit([5, 1]),
  'rounding drfit': unit([0, 1], [1, 0.3]),
  'Rundungsfehler beim Export': unit([0, 1], [1, 0.2]),
  'ugh totals r wonky after xport': unit([0, 1], [1, 0.25]),
  'zaokrouhlovani faktur': unit([2, 1]),
}

type Person = 'ben' | 'pam' | 'pia' | 'dev' | 'owen'

const seed = async (prisma: PrismaClient) => {
  const provider = createNativeKnowledgeProvider(prisma)
  const suffix = randomUUID().slice(0, 8)
  const org = await prisma.organization.create({ data: { name: `doc-entity-search-${suffix}` } })
  const people = {} as Record<Person, string>
  for (const person of ['ben', 'pam', 'pia', 'dev', 'owen'] as const) {
    people[person] = (await prisma.user.create({ data: { displayName: `${person} ${suffix}`,
      email: `${person}-${suffix}@doc-entity-search.test` } })).id
  }
  await prisma.organizationMember.createMany({ data: (Object.keys(people) as Person[]).map((person) => ({
    organizationId: org.id, userId: people[person], role: person === 'owen' ? 'owner' as const : 'member' as const,
  })) })
  const team = async (name: string, members: Person[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name } })
    const created = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: created.id } })
    await prisma.teamMember.createMany({
      data: members.map((person) => ({ teamId: created.id, userId: people[person] })) })
    return { teamId: created.id, projectId: home.id }
  }
  const a = await team('Harbour', ['ben', 'pam', 'pia', 'owen'])
  const b = await team('Sister harbour', ['dev', 'owen'])
  const protectedProject = (await prisma.project.create({ data: { organizationId: org.id, teamId: a.teamId,
    name: 'Protected roster', visibility: 'protected' } })).id
  await prisma.projectMember.createMany({ data: [
    ...(['ben', 'pam', 'pia'] as const).map((person) => ({ projectId: a.projectId, userId: people[person] })),
    { projectId: protectedProject, userId: people.pia },
    { projectId: b.projectId, userId: people.dev },
  ] })
  await seedDefaultPolicies(prisma, org.id, people.owen)

  const space = (projectId: string, teamId: string, name: string, createdBy: string) => provider.createSpace({
    organizationId: org.id, projectId, teamId, name, visibility: 'project', createdBy })
  const spaceA = await space(a.projectId, a.teamId, 'Harbour documents', people.ben)
  const protectedSpace = await space(protectedProject, a.teamId, 'Roster documents', people.pia)
  const spaceB = await space(b.projectId, b.teamId, 'Sister documents', people.dev)
  const piaOwn = (await ensureMyDocsSpace(prisma, { organizationId: org.id, projectId: a.projectId, teamId: a.teamId,
    userId: people.pia })).spaceId

  const doc = async (spaceId: string, projectId: string, title: string, body: string, vector?: number[]) => {
    const page = await provider.createPage({ organizationId: org.id, projectId, spaceId, title, kind: 'document',
      body: `<p>${body}</p>`, createdBy: people.ben, authorId: people.ben, authorType: 'user' })
    if (vector) {
      await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks
        SET embedding = ${`[${vector.join(',')}]`}::vector, embedding_model = ${MODEL} WHERE page_id = ${page.id}::uuid`)
    }
    return page
  }
  const loud = 'Rounding drift rounding drift rounding drift in the rounding drift export'
  const readable: string[] = []
  for (let i = 0; i < 5; i += 1) {
    readable.push((await doc(spaceA.id, a.projectId, `Invoice rounding drift case ${i}`,
      `Invoice rounding drift case ${i}`, unit([5, 1], [6, 1]))).id)
  }
  const twins: Record<string, string[]> = { protectedProject: [], piaOwn: [], teamB: [], archived: [], draft: [],
    redraft: [] }
  for (let i = 0; i < 6; i += 1) {
    twins.protectedProject!.push((await doc(protectedSpace.id, protectedProject, loud, loud, unit([5, 1]))).id)
    twins.piaOwn!.push((await doc(piaOwn, a.projectId, loud, loud, unit([5, 1]))).id)
    twins.teamB!.push((await doc(spaceB.id, b.projectId, loud, loud, unit([5, 1]))).id)
  }
  for (let i = 0; i < 3; i += 1) {
    const archived = await doc(spaceA.id, a.projectId, loud, loud, unit([5, 1]))
    await prisma.knowledgePage.update({ where: { id: archived.id }, data: { status: 'archived' } })
    twins.archived!.push(archived.id)
    // A draft drawn from the protected roster: its only version is not Ben's to read.
    const draft = await doc(spaceA.id, a.projectId, loud, loud, unit([5, 1]))
    await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: org.id,
      versionId: draft.latestVersion!.id, scopeType: 'project', scopeId: protectedProject } })
    twins.draft!.push(draft.id)
  }
  // Ben reads these by their published words; only their newer drafts, drawn
  // from the roster, match. Those draft chunks must never take a place.
  for (let i = 0; i < 6; i += 1) {
    const page = await doc(spaceA.id, a.projectId, `Harbour notice ${i}`, `Harbour notice ${i}`)
    await provider.publishPage({ organizationId: org.id, pageId: page.id, actorUserId: people.ben })
    const draft = await provider.updatePage(page.id, { organizationId: org.id, versionIntent: 'version',
      body: `<p>${loud}</p>`, authorId: people.ben, authorType: 'user' })
    await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: org.id,
      versionId: draft!.latestVersion!.id, scopeType: 'project', scopeId: protectedProject } })
    await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks SET embedding = ${`[${unit([5, 1]).join(',')}]`}::vector,
      embedding_model = ${MODEL} WHERE version_id = ${draft!.latestVersion!.id}::uuid`)
    twins.redraft!.push(page.id)
  }
  const czech = (await doc(spaceA.id, a.projectId, 'Faktury', 'Opravit zaokrouhlování faktur', unit([2, 1]))).id
  const czechTwin = (await doc(protectedSpace.id, protectedProject, 'Faktury', 'Opravit zaokrouhlování faktur',
    unit([2, 1]))).id
  const sister = (await doc(spaceB.id, b.projectId, 'Faktury', 'Opravit zaokrouhlování faktur v sesterském přístavu',
    unit([2, 1]))).id
  const meaning = (await doc(spaceA.id, a.projectId, 'Export totals', 'Totals are off by a cent after export',
    unit([0, 1]))).id
  const meaningTwin = (await doc(protectedSpace.id, protectedProject, 'Export totals',
    'Totals are off by a cent after export', unit([0, 1]))).id
  const restricted = (await doc(spaceA.id, a.projectId, 'Payroll rounding', 'Payroll rounding rules CONFIDENTIAL'))
  await prisma.knowledgePage.update({ where: { id: restricted.id }, data: { sensitivityTier: 'restricted' } })
  await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks SET sensitivity_tier = 'restricted'
    WHERE page_id = ${restricted.id}::uuid`)
  // Published once, then redrafted from the protected roster: Ben reads the published words only.
  const rota = await doc(spaceA.id, a.projectId, 'Keeper rota', 'Keeper rota for the winter')
  await provider.publishPage({ organizationId: org.id, pageId: rota.id, actorUserId: people.ben })
  const redraft = await provider.updatePage(rota.id, { organizationId: org.id, versionIntent: 'version',
    body: '<p>Keeper rota drawn from the roster secretword</p>', authorId: people.ben, authorType: 'user' })
  await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: org.id,
    versionId: redraft!.latestVersion!.id, scopeType: 'project', scopeId: protectedProject } })

  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false } as never)
  const actor = async (person: Person, side: 'a' | 'b') => {
    const selected = side === 'a' ? a : b
    const prepared = await prepareActorHumanAuthority(admission, {
      actionContext: { requestId: randomUUID(), teamId: selected.teamId },
      actor: { actorId: people[person], actorType: 'user', roles: [person === 'owen' ? 'owner' : 'member'] },
      tenant: { organizationId: org.id, projectId: selected.projectId, teamId: selected.teamId },
    } as AuthorizedActionContext)
    assert.equal(prepared.decision.status, 'allowed')
    return prepared.actorContext!
  }
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(people) } } })
  }
  return { org, people, a, b, spaceA, protectedSpace, spaceB, piaOwn, readable, twins, czech, czechTwin, sister,
    meaning,
    meaningTwin, restricted: restricted.id, rota: rota.id, actor, cleanup, provider }
}

dbTest('documents are admitted inside every query of the shared search', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current: AuthorizedActionContext = await w.actor('ben', 'a')
  const deps = {
    prisma,
    authSecret: 'knowledge-entity-search-test-secret',
    knowledgeProvider: w.provider,
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: {
      embeddingModel: MODEL,
      embed: async (text: string) => {
        const vector = QUERY_VECTORS[text]
        if (!vector) throw new Error('no vector for this query')
        return vector
      },
    },
  } as unknown as RouteDeps & KnowledgeRouteDeps
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, deps)
  registerKnowledgePageReadRoutes(app, deps, createKnowledgeAccess(deps))
  t.after(async () => {
    await app.close()
    await w.cleanup()
    await prisma.$disconnect()
  })

  const search = async (as: AuthorizedActionContext, params: Record<string, string>) => {
    current = as
    const response = await app.inject({ method: 'GET',
      url: `/api/v1/messaging/search?${new URLSearchParams({ kinds: 'document', ...params })}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: EntitySearchResponse }).data
  }
  const ids = (result: EntitySearchResponse) => result.hits.map((hit) => hit.card.ref.id)
  const coverage = (result: EntitySearchResponse) => result.coverage.find((entry) => entry.kind === 'document')
  const ben = await w.actor('ben', 'a')
  const allTwins = Object.values(w.twins).flat()
  const hiddenPages = allTwins.filter((id) => !w.twins.redraft!.includes(id))

  await t.test('hidden twins that outscore every readable document change nothing, and are not counted', async () => {
    for (const mode of ['lexical', 'hybrid']) {
      const result = await search(ben, { query: 'rounding drift', limit: '5', mode })
      // Exactly one page of readable documents: "more" must not light up for the hidden ones above them.
      assert.deepEqual(new Set(ids(result)), new Set(w.readable), mode)
      // "Payroll rounding" (readable to Ben, restricted) answers on one word, so there is one page more of
      // readable documents; the five with both words lead, and no hidden twin is counted.
      assert.deepEqual(coverage(result), { kind: 'document', state: 'searched', more: true })
      const hit = result.hits[0]!
      assert.equal(hit.card.destination, `/knowledge-base/spaces/${w.spaceA.id}?pageId=${hit.card.ref.id}`)
      assert.equal(hit.card.context, 'Harbour documents')
      assert.equal(hit.passage?.field, 'body')
      assert.doesNotMatch(JSON.stringify(result), /rounding drift rounding drift/iu)
    }
  })

  await t.test('an exact id is admitted like any hit: hidden, other-team and missing ids answer alike', async () => {
    const answer = async (query: string) => {
      const { hits, coverage: covered, next } = await search(ben, { query })
      return { hits, covered, next }
    }
    const missing = await answer(randomUUID())
    assert.deepEqual(missing.hits, [])
    for (const hidden of [w.czechTwin, w.meaningTwin, w.sister, ...hiddenPages]) {
      assert.deepEqual(await answer(hidden), missing)
      assert.deepEqual(await answer(`document:${hidden}`), missing)
    }
    // The matched allow on the same build: a readable id is found first, and marked exact.
    const allowed = await answer(`document:${w.readable[2]}`)
    assert.equal(allowed.hits[0]?.card.ref.id, w.readable[2])
    assert.equal(allowed.hits[0]?.exact, true)
    assert.equal(allowed.hits[0]?.passage, null)
  })

  await t.test('a non-English, slang or misspelled query finds its document, and only a readable one', async () => {
    const czech = await search(ben, { query: 'zaokrouhlování faktur' })
    assert.deepEqual(ids(czech), [w.czech])
    assert.match(czech.hits[0]!.passage!.text, /zaokrouhlování faktur/u)
    // Without the diacritics the words do not match; the meaning arm still finds it.
    // The words arm still reaches the page by "faktur"; the twin Ben cannot read is never offered.
    assert.deepEqual(ids(await search(ben, { query: 'zaokrouhlovani faktur', mode: 'lexical' })), [w.czech])
    assert.equal(ids(await search(ben, { query: 'zaokrouhlovani faktur', mode: 'hybrid' }))[0], w.czech)
    for (const query of ['Rundungsfehler beim Export', 'ugh totals r wonky after xport', 'rounding drfit']) {
      const meaning = await search(ben, { query, mode: 'hybrid' })
      // "rounding drfit" also reaches the invoice pages by "rounding", which can fuse ahead of the meaning hit.
      if (query === 'rounding drfit') assert.ok(ids(meaning).includes(w.meaning), query)
      else assert.equal(ids(meaning)[0], w.meaning, query)
      assert.ok(!ids(meaning).includes(w.meaningTwin), query)
      // Found by meaning, with nothing to quote unless the query also says a word the page holds ("export",
      // "totals", "after"): any-of words reach it too, and then its own sentence is the passage.
      const passage = meaning.hits.find((hit) => hit.card.ref.id === w.meaning)!.passage
      assert.ok(passage === null || /Totals are off/u.test(passage.text), query)
    }
    const words = await search(ben, { query: 'rounding drfit', mode: 'lexical' })
    // "rounding" still answers; the misspelt word costs only itself, never a hidden or meaning-only page.
    assert.ok(ids(words).length > 0 && ids(words).every((id) => w.readable.includes(id) || id === w.restricted))
    assert.deepEqual(coverage(words), { kind: 'document', state: 'searched', more: false })
  })

  await t.test('restricted text is found by a reader who may open it, and never quoted', async () => {
    const found = await search(ben, { query: 'payroll rounding' })
    // The page with both words leads; the invoice pages answer on "rounding" alone.
    assert.equal(ids(found)[0], w.restricted)
    assert.equal(found.hits[0]!.passage, null)
    assert.doesNotMatch(JSON.stringify(found), /CONFIDENTIAL/u)
    current = ben
    const box = await app.inject({ method: 'POST', url: '/api/v1/knowledge/search',
      payload: { query: 'payroll rounding' } })
    const hits = box.json().data as Array<{ page: { id: string }; snippet: string; passages?: unknown }>
    assert.deepEqual([hits[0]?.page.id, hits[0]?.snippet, hits[0]?.passages], [w.restricted, '', undefined])
  })

  await t.test('a published-only reader finds the published words and never the draft', async () => {
    assert.deepEqual(ids(await search(ben, { query: 'secretword' })), [])
    const rota = await search(ben, { query: 'keeper rota' })
    assert.deepEqual(ids(rota), [w.rota])
    assert.equal(rota.hits[0]!.card.title, 'Keeper rota for the winter')
    assert.doesNotMatch(JSON.stringify(rota), /secretword|roster/u)
    // The matched allow: Pia, in the protected roster, reads the draft.
    assert.deepEqual(ids(await search(await w.actor('pia', 'a'), { query: 'secretword' })), [w.rota])
  })

  await t.test('the selected team is the boundary in both directions, for an organisation owner too', async () => {
    const spacesOf = async (result: EntitySearchResponse) => new Set((await prisma.knowledgePage.findMany({
      where: { id: { in: ids(result) } }, select: { spaceId: true } })).map((page) => page.spaceId))
    const inA = await search(await w.actor('owen', 'a'), { query: 'faktur', limit: '50' })
    assert.deepEqual(await spacesOf(inA), new Set([w.spaceA.id, w.protectedSpace.id]))
    const inB = await search(await w.actor('owen', 'b'), { query: 'faktur', limit: '50' })
    assert.deepEqual(ids(inB), [w.sister])
    assert.deepEqual(ids(await search(await w.actor('dev', 'b'), { query: 'faktur' })), [w.sister])
    // A team A id asked from team B answers as missing.
    assert.deepEqual(ids(await search(await w.actor('owen', 'b'), { query: w.czech })), [])
    // DC-U1: searched, nothing.
    const none = await search(ben, { query: 'Prague office lease', mode: 'lexical' })
    assert.deepEqual(none.hits, [])
    assert.deepEqual(coverage(none), { kind: 'document', state: 'searched', more: false })
  })

  await t.test('removing every hidden twin leaves the answer byte for byte the same', async () => {
    const asked = [{ query: 'rounding drift', limit: '5', mode: 'hybrid' }, { query: 'rounding drift', mode: 'lexical' }]
    const before = await Promise.all(asked.map((params) => search(ben, params)))
    await prisma.knowledgePage.deleteMany({ where: { id: { in: allTwins } } })
    const after = await Promise.all(asked.map((params) => search(ben, params)))
    // A continuation is sealed afresh for each request, so only its presence is compared.
    const sealed = (answers: typeof before) => answers.map((answer) => ({ ...answer, next: answer.next !== null }))
    assert.deepEqual(sealed(after), sealed(before))
  })
})
