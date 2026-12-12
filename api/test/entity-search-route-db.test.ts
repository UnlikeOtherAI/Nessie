import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'
import { seedDefaultBoard } from '@nessie/team-admin'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * `GET /api/v1/messaging/search` with tickets, the one kind wired end to end in step 2's
 * contract change (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * Team A holds Work (Ada and Ben) and Secret (Ada only); team B holds
 * Sibling (Dev). Owen is an organisation admin seated in both teams. Every
 * readable ticket has hidden twins that outscore it on words and on meaning:
 * in Secret, in Sibling, derived by a run in a private room, and archived.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'test-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers for a query: meaning, not words. */
const QUERY_VECTORS: Record<string, number[]> = {
  'rounding drift': unit([5, 1]),
  'rounding drfit': unit([0, 1], [1, 0.3]),
  'Rundungsfehler beim Export': unit([0, 1], [1, 0.2]),
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ada', 'Ben', 'Dev', 'Owen'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@entity-search.test` } })))
  const [ada, ben, dev, owen] = users as [typeof users[number], typeof users[number], typeof users[number],
    typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `entity-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    ...[ada, ben, dev].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' as const })),
    { organizationId: org.id, userId: owen.id, role: 'admin' as const },
  ] })
  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    return { team, home }
  }
  const a = await teamWith(`A ${suffix}`, [ada.id, ben.id, owen.id])
  const b = await teamWith(`B ${suffix}`, [dev.id, owen.id])
  const project = async (teamId: string, name: string, memberIds: string[]) => {
    const created = await prisma.project.create({ data: { organizationId: org.id, teamId, name } })
    await seedDefaultBoard(prisma, created)
    await prisma.projectMember.createMany({ data: memberIds.map((userId) => ({ projectId: created.id, userId })) })
    return created
  }
  const work = await project(a.team.id, 'Work', [ada.id, ben.id])
  const secret = await project(a.team.id, 'Secret', [ada.id])
  const sibling = await project(b.team.id, 'Sibling', [dev.id])

  // A run in a private room Ben is not in: what it derived is not his to find.
  const agent = await prisma.agent.create({ data: { name: 'Helper', visibility: 'team', organizationId: org.id,
    teamId: a.team.id } })
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: a.team.id, projectId: a.home.id,
    label: 'Private room', slug: `private-${suffix}`, visibility: 'private' } })
  const run = await prisma.run.create({ data: { agentId: agent.id,
    threadId: (await prisma.thread.create({ data: { channelId: room.id } })).id, status: 'running' } })

  const ticket = async (projectId: string, title: string, vector: number[] | null,
    extra: { runId?: string; archivedAt?: Date } = {}) => {
    const created = await prisma.task.create({ data: { organizationId: org.id, projectId, title, ...extra } })
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO task_embeddings
        (id, task_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }
  const loud = 'Rounding drift rounding drift rounding drift in the rounding drift export'
  const readable = []
  for (let i = 0; i < 5; i += 1) readable.push(await ticket(work.id, `Invoice rounding drift case ${i}`, unit([5, 1], [6, 1])))
  const twins = [
    ...await Promise.all(Array.from({ length: 6 }, () => ticket(secret.id, loud, unit([5, 1])))),
    ...await Promise.all(Array.from({ length: 6 }, () => ticket(sibling.id, loud, unit([5, 1])))),
    ...await Promise.all(Array.from({ length: 6 }, () => ticket(work.id, loud, unit([5, 1]), { runId: run.id }))),
    ...await Promise.all(Array.from({ length: 3 }, () => ticket(work.id, loud, unit([5, 1]),
      { archivedAt: new Date() }))),
  ]
  const czech = await ticket(work.id, 'Opravit zaokrouhlování faktur', null)
  const czechTwin = await ticket(secret.id, 'Opravit zaokrouhlování faktur', null)
  const meaning = await ticket(work.id, 'Totals are off by a cent after export', unit([0, 1]))
  const meaningTwin = await ticket(secret.id, 'Totals are off by a cent after export', unit([0, 1]))

  const actor = (userId: string, teamId: string, admin = false): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return { org, ada, ben, dev, owen, teamA: a.team, teamB: b.team, work, secret, sibling, readable, twins, czech,
    czechTwin, meaning, meaningTwin, actor, cleanup }
}

dbTest('the shared search admits every ticket inside its query, for the person and the team asking', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.ben.id, w.teamA.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'entity-search-route-test-secret',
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
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await w.cleanup()
    await prisma.$disconnect()
  })

  const search = async (as: AuthorizedActionContext, params: Record<string, string>) => {
    current = as
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/search?${new URLSearchParams(params)}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: EntitySearchResponse }).data
  }
  const ids = (result: EntitySearchResponse) => result.hits.map((hit) => hit.card.ref.id)
  const ticketCoverage = (result: EntitySearchResponse) => result.coverage.find((entry) => entry.kind === 'ticket')
  const ben = () => w.actor(w.ben.id, w.teamA.id)

  await t.test('hidden twins that outscore every readable ticket change nothing, and are not counted', async () => {
    for (const mode of ['lexical', 'hybrid']) {
      const params = { query: 'rounding drift', kinds: 'ticket', limit: '5', mode }
      const withTwins = await search(ben(), params)
      // Exactly one page of readable tickets: "more" must not light up for the hidden ones above them.
      assert.deepEqual(new Set(ids(withTwins)), new Set(w.readable), mode)
      assert.deepEqual(ticketCoverage(withTwins), { kind: 'ticket', state: 'searched', more: false })
      assert.equal(withTwins.next, null)
      const card = withTwins.hits[0]!.card
      assert.equal(card.destination, `/projects/${w.work.id}/board?task=${card.ref.id}`)
      assert.equal(withTwins.hits[0]!.passage?.field, 'title')
      assert.ok(withTwins.hits.every((hit) => !hit.card.title.startsWith('Rounding drift rounding')))
    }
  })

  await t.test('an exact id is admitted like any hit: hidden, other-team and missing ids answer alike', async () => {
    const answer = async (query: string) => {
      const { hits, coverage, next } = await search(ben(), { query, kinds: 'ticket' })
      return { hits, coverage, next }
    }
    const missing = await answer(randomUUID())
    assert.deepEqual(missing.hits, [])
    for (const hidden of [w.twins[0]!, w.twins[6]!, w.twins[12]!, w.twins[18]!]) {
      assert.deepEqual(await answer(hidden), missing)
      assert.deepEqual(await answer(`ticket:${hidden}`), missing)
    }
    // The matched allow on the same build: a readable id is found first, and marked exact.
    const allowed = await answer(`ticket:${w.readable[2]}`)
    assert.equal(allowed.hits[0]?.card.ref.id, w.readable[2])
    assert.equal(allowed.hits[0]?.exact, true)
  })

  await t.test('the selected team is the boundary in both directions, for an organisation admin too', async () => {
    const inA = await search(w.actor(w.owen.id, w.teamA.id, true), { query: 'rounding drift', kinds: 'ticket',
      limit: '50' })
    const projectsOf = async (result: EntitySearchResponse) => new Set((await prisma.task.findMany({
      where: { id: { in: ids(result) } }, select: { projectId: true } })).map((task) => task.projectId))
    assert.deepEqual(await projectsOf(inA), new Set([w.work.id, w.secret.id]))
    const inB = await search(w.actor(w.owen.id, w.teamB.id, true), { query: 'rounding drift', kinds: 'ticket',
      limit: '50' })
    assert.deepEqual(await projectsOf(inB), new Set([w.sibling.id]))
    const dev = await search(w.actor(w.dev.id, w.teamB.id), { query: 'zaokrouhlování', kinds: 'ticket' })
    assert.deepEqual(ids(dev), [])
    // A team A id asked from team B answers as missing.
    const crossing = await search(w.actor(w.owen.id, w.teamB.id, true), { query: w.readable[0]!, kinds: 'ticket' })
    assert.deepEqual(ids(crossing), [])
  })

  await t.test('a non-English query finds its ticket by its own words, with no language assumed', async () => {
    const result = await search(ben(), { query: 'zaokrouhlování faktur', kinds: 'ticket' })
    assert.deepEqual(ids(result), [w.czech])
    assert.equal(result.hits[0]?.passage?.text, 'Opravit zaokrouhlování faktur')
    const german = await search(ben(), { query: 'Rundungsfehler beim Export', kinds: 'ticket', mode: 'hybrid' })
    assert.equal(ids(german)[0], w.meaning)
    assert.ok(!ids(german).includes(w.meaningTwin))
  })

  await t.test('a misspelled query is carried by the meaning arm, and only for tickets the person may read',
    async () => {
      const words = await search(ben(), { query: 'rounding drfit', kinds: 'ticket', mode: 'lexical' })
      // Words are any-of: "rounding" still reaches the readable tickets; nothing hidden and no meaning-only
      // ticket appears, and the misspelt word costs only itself.
      assert.deepEqual(new Set(ids(words)), new Set(w.readable))
      assert.deepEqual(ticketCoverage(words), { kind: 'ticket', state: 'searched', more: false })
      const meaning = await search(ben(), { query: 'rounding drfit', kinds: 'ticket', mode: 'hybrid' })
      assert.equal(ids(meaning)[0], w.meaning)
      assert.equal(meaning.hits[0]?.passage, null)
      assert.ok(!ids(meaning).includes(w.meaningTwin))
    })

  await t.test('a continuation pages one kind for the person it was issued to, and nobody else', async () => {
    const first = await search(ben(), { query: 'rounding drift', kinds: 'ticket', limit: '2' })
    assert.equal(first.hits.length, 2)
    assert.ok(first.next)
    const second = await search(ben(), { query: 'rounding drift', kinds: 'ticket', limit: '2', cursor: first.next! })
    assert.equal(second.hits.length, 2)
    assert.equal(new Set([...ids(first), ...ids(second)]).size, 4)
    current = w.actor(w.ada.id, w.teamA.id)
    const replay = await app.inject({ method: 'GET', url: `/api/v1/messaging/search?${new URLSearchParams({
      query: 'rounding drift', kinds: 'ticket', limit: '2', cursor: first.next! })}` })
    assert.equal(replay.statusCode, 400)
    assert.equal((replay.json() as { error: { code: string } }).error.code, 'SEARCH_CURSOR_INVALID')
  })

  await t.test('removing every hidden twin leaves the answer byte for byte the same', async () => {
    const params = { query: 'rounding drift', kinds: 'ticket', limit: '5', mode: 'hybrid' }
    const before = await search(ben(), params)
    await prisma.task.deleteMany({ where: { id: { in: w.twins } } })
    const after = await search(ben(), params)
    assert.deepEqual(after, before)
  })
})
