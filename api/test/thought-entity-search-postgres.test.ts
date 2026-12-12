import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import { createThoughtService } from '../src/services/thoughts.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Memories in `GET /api/v1/messaging/search` (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md,
 * "Memory (T3)"; evals D9: the common card and coverage entry, and O-H).
 *
 * The unified search's receipts are its own: it returns the Thoughts API's
 * ranking with the selected team and the reader's audience inside the query,
 * and it writes nothing — no access update and no recall row for any memory,
 * returned or not, because the shared search cuts and merges kinds after the
 * generator answers. Ada is in both teams; every memory she may read in team
 * A has ineligible twins that outrank it on words and on meaning.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const QUERY = 'kestrel quota'
const FIXED_CLOCK = '2026-11-01 00:00:00'
const vectorFor = (cosine: number): string => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[0] = cosine
  vector[1] = Math.sqrt(1 - cosine * cosine)
  return `[${vector.join(',')}]`
}
const QUERY_VECTOR = new Array<number>(EMBEDDING_DIMENSIONS).fill(0).map((_, index) => (index === 0 ? 1 : 0))

dbTest('memories in the shared search are the selected team\'s, admitted before the limit, and read only', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID().slice(0, 8)
  const user = (name: string) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@thought-entity-search.test` } })
  const ada = await user('Ada')
  const ben = await user('Ben')
  const org = await prisma.organization.create({ data: { name: `thought-entity-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [ada, ben].map((member) => ({
    organizationId: org.id, userId: member.id, role: 'member' as const })) })
  const team = async (name: string) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name } })
    const created = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: created.id } })
    await prisma.teamMember.createMany({
      data: [ada, ben].map((member) => ({ teamId: created.id, userId: member.id })) })
    return { teamId: created.id, projectId: home.id }
  }
  const a = await team('A')
  const b = await team('B')

  // Repetitions and cosine give one total order with no ties; the X rows outrank every E row.
  const rows = [
    { label: 'X1', repeats: 9, cosine: 0.99, teamId: b.teamId, projectId: b.projectId, audience: ada.id },
    { label: 'X2', repeats: 8, cosine: 0.98, teamId: null, projectId: null, audience: ada.id },
    { label: 'X3', repeats: 7, cosine: 0.97, teamId: a.teamId, projectId: a.projectId, audience: ben.id },
    { label: 'E1', repeats: 4, cosine: 0.9, teamId: a.teamId, projectId: a.projectId, audience: ada.id },
    { label: 'E2', repeats: 3, cosine: 0.8, teamId: null, projectId: a.projectId, audience: ada.id },
    { label: 'E3', repeats: 2, cosine: 0.7, teamId: a.teamId, projectId: a.projectId, audience: ada.id },
  ]
  const ids = new Map<string, string>()
  for (const row of rows) {
    const id = randomUUID()
    await pool.query(
      `INSERT INTO thoughts (id, content, content_hash, owner_id, owner_type, organization_id, project_id, team_id,
         visibility, audience_type, audience_id, user_id, created_at, updated_at, embedding, embedding_model, dims)
       VALUES ($1, $2, $3, $4, 'user', $5, $6, $7, 'private', 'user', $8, $8, $9::timestamp, $9::timestamp,
         $10::vector, 'test-embed', $11)`,
      [id, `${row.label}: ${Array.from({ length: row.repeats }, () => QUERY).join(' and ')}`, `hash-${id}`, ada.id,
        org.id, row.projectId, row.teamId, row.audience, FIXED_CLOCK, vectorFor(row.cosine), EMBEDDING_DIMENSIONS],
    )
    ids.set(row.label, id)
  }

  let current: AuthorizedActionContext | null = null
  const actor = (teamId: string | null): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: ada.id, roles: ['member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const modelClient = { embeddingModel: 'test-embed', embed: async () => QUERY_VECTOR }
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'thought-entity-search-test-secret',
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: modelClient,
    thoughtService: createThoughtService({ pool, captureConfig: {} as never,
      searchConfig: { pool, modelClient: modelClient as never } }),
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await pool.query('DELETE FROM thought_recalls WHERE thought_id = ANY($1::uuid[])', [[...ids.values()]])
    await pool.query('DELETE FROM thoughts WHERE organization_id = $1', [org.id])
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, ben.id] } } })
    await pool.end()
    await prisma.$disconnect()
  })

  const search = async (teamId: string | null, params: Record<string, string>) => {
    current = actor(teamId)
    const response = await app.inject({ method: 'GET',
      url: `/api/v1/messaging/search?${new URLSearchParams({ kinds: 'memory', query: QUERY, ...params })}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: EntitySearchResponse }).data
  }
  const labels = (result: EntitySearchResponse) => {
    const labelOf = new Map([...ids].map(([label, id]) => [id, label]))
    return result.hits.map((hit) => labelOf.get(hit.card.ref.id))
  }
  const writes = async () => (await pool.query(
    `SELECT (SELECT count(*) FROM thought_recalls WHERE thought_id = ANY($1::uuid[]))::int AS recalls,
            (SELECT coalesce(sum(access_count), 0) FROM thoughts WHERE id = ANY($1::uuid[]))::int AS accesses,
            (SELECT count(*) FROM thoughts WHERE id = ANY($1::uuid[]) AND last_accessed_at IS NOT NULL)::int AS touched`,
    [[...ids.values()]])).rows[0] as { recalls: number; accesses: number; touched: number }

  await t.test('only the eligible memories, in the Thoughts order, with the common card and no writes', async () => {
    // The words lane keeps the Thoughts API's own rank floor, so it may return fewer; never another's.
    const words = labels(await search(a.teamId, { mode: 'lexical', limit: '3' }))
    assert.deepEqual(words, ['E1', 'E2', 'E3'].slice(0, words.length))
    for (const mode of ['hybrid']) {
      const page = await search(a.teamId, { mode, limit: '3' })
      // Exactly one page of eligible memories: the outranking twins light no "more".
      assert.deepEqual(labels(page), ['E1', 'E2', 'E3'], mode)
      assert.deepEqual(page.coverage.find((entry) => entry.kind === 'memory'),
        { kind: 'memory', state: 'searched', more: false })
      assert.deepEqual(page.hits[0], { card: { ref: { kind: 'memory', id: ids.get('E1') },
        title: `E1: ${Array.from({ length: 4 }, () => QUERY).join(' and ')}`, context: null, state: null,
        updatedAt: '2026-11-01T00:00:00.000Z', destination: null, visual: null }, passage: null, exact: false })
      const limited = await search(a.teamId, { mode, limit: '1' })
      assert.deepEqual(labels(limited), ['E1'])
      assert.ok(limited.next)
    }
    assert.deepEqual(await writes(), { recalls: 0, accesses: 0, touched: 0 })
  })

  await t.test('the selected team bounds both directions, and no team finds nothing', async () => {
    assert.deepEqual(labels(await search(b.teamId, { mode: 'hybrid' })), ['X1'])
    assert.deepEqual(labels(await search(null, { mode: 'hybrid' })), [])
    // An exact memory id is not an exact match: visible, hidden and missing ids answer alike.
    const asked = async (id: string) => (await search(a.teamId, { query: id, mode: 'lexical' })).hits
    assert.deepEqual(await asked(ids.get('E1')!), [])
    assert.deepEqual(await asked(ids.get('X1')!), [])
    assert.deepEqual(await asked(randomUUID()), [])
    assert.deepEqual(await writes(), { recalls: 0, accesses: 0, touched: 0 })
  })

  await t.test('removing every ineligible memory leaves the answer byte for byte the same', async () => {
    const before = await search(a.teamId, { mode: 'hybrid', limit: '3' })
    await pool.query('DELETE FROM thoughts WHERE id = ANY($1::uuid[])',
      [['X1', 'X2', 'X3'].map((label) => ids.get(label))])
    assert.deepEqual(await search(a.teamId, { mode: 'hybrid', limit: '3' }), before)
  })
})
