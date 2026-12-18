import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import test from 'node:test'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext } from '@nessie/schemas'

import { registerThoughtRoutes } from '../src/routes/thoughts.js'
import { createThoughtService } from '../src/services/thoughts.js'
import type { RouteDeps } from '../src/routes/types.js'
// The memory session's scorer, verbatim (casebook R09/R13).
import { scoreTeamSearch } from './support/score-team-search.mjs'

/**
 * The Thoughts API admits the selected team inside its ranking query
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, "Memory (T3)";
 * memory casebook R09/R13).
 *
 * Before, the API ranked a limited set, marked it accessed and logged it as
 * recalled, and only then dropped what was not the selected team's: a memory
 * of another team, or of none, could take a place and receive an access update
 * and a recall row. Each run here seeds a fresh world twice: once with only the
 * rows this viewer may receive (the reference), and once with every row,
 * where the ineligible ones outrank the eligible on words and on meaning. The
 * second answer must equal the first, and only its returned rows may change.
 *
 * Set THOUGHT_SEARCH_RECEIPTS_FILE to write every receipt as JSON for rescoring.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const QUERY = 'kestrel quota'
/** Every fixture row is written at this instant and never accessed, so recency ties and cannot order anything. */
const FIXED_CLOCK = '2026-11-01 00:00:00'

type Audience = 'ada' | 'ben' | 'workA' | 'teamA'
type Placement = 'teamA' | 'teamB' | 'teamBOnWorkA' | 'workA' | 'homeA' | 'workB' | 'none'
/**
 * Each row's words and meaning give one total order with no ties: more
 * repetitions of the query and a closer vector both rank higher, so the
 * lexical, vector and fused orders agree.
 */
type Row = { label: string; repeats: number; cosine: number; placement: Placement; audience: Audience }

const ROWS: readonly Row[] = [
  // Ineligible for Ada in team A, each outranking every eligible row.
  { label: 'X1 stamped team B', repeats: 9, cosine: 0.99, placement: 'teamB', audience: 'ada' },
  { label: 'X2 stamped team B on a team A project', repeats: 8, cosine: 0.98, placement: 'teamBOnWorkA',
    audience: 'ada' },
  { label: 'X3 unbound', repeats: 7, cosine: 0.97, placement: 'none', audience: 'ada' },
  { label: 'X4 team A, Ben only', repeats: 6, cosine: 0.96, placement: 'teamA', audience: 'ben' },
  { label: 'X5 unstamped on a team B project', repeats: 5, cosine: 0.95, placement: 'workB', audience: 'ada' },
  // Eligible for Ada in team A, by each ownership rule.
  { label: 'E1 stamped team A', repeats: 4, cosine: 0.9, placement: 'teamA', audience: 'ada' },
  { label: 'E2 unstamped on a team A project', repeats: 3, cosine: 0.8, placement: 'workA',
    audience: 'workA' },
  { label: 'E3 unstamped on the legacy team A root', repeats: 2, cosine: 0.7, placement: 'homeA', audience: 'ada' },
  { label: 'E4 stamped team A, team audience', repeats: 1, cosine: 0.6, placement: 'teamA', audience: 'teamA' },
]

type Viewer = 'ada' | 'dev' | 'owen'
type Case = { name: string; viewer: Viewer; team: 'A' | 'B' | null; expected: string[]; guest?: boolean }

/** Frozen from the product's audience and team rules, before any run. */
const CASES: readonly Case[] = [
  { name: 'Ada (both teams) in team A', viewer: 'ada', team: 'A', expected: ['E1', 'E2', 'E3', 'E4'] },
  { name: 'Ada (both teams) in team B', viewer: 'ada', team: 'B', expected: ['X1', 'X2', 'X5'] },
  { name: 'Ada as a project guest in team A', viewer: 'ada', team: 'A', expected: ['E1', 'E2', 'E3'], guest: true },
  // The owner's role adds no audience: only the project and team memories their memberships reach.
  { name: 'Owen, organisation owner, in team A', viewer: 'owen', team: 'A', expected: ['E2', 'E4'] },
  { name: 'Ada with no team selected', viewer: 'ada', team: null, expected: [] },
  { name: 'Dev in team B, where nothing is his', viewer: 'dev', team: 'B', expected: [] },
]

const MODES = ['lexical', 'semantic', 'hybrid'] as const

const vectorFor = (cosine: number): string => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[0] = cosine
  vector[1] = Math.sqrt(1 - cosine * cosine)
  return `[${vector.join(',')}]`
}
const QUERY_VECTOR = new Array<number>(EMBEDDING_DIMENSIONS).fill(0).map((_, index) => (index === 0 ? 1 : 0))

const seedWorld = async (prisma: PrismaClient, pool: Pool, rows: readonly Row[], guest = false) => {
  const suffix = randomUUID().slice(0, 8)
  const user = (name: string) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@thought-search.test` } })
  const [ada, ben, dev, owen] = await Promise.all(['Ada', 'Ben', 'Dev', 'Owen'].map(user)) as [
    Awaited<ReturnType<typeof user>>, Awaited<ReturnType<typeof user>>, Awaited<ReturnType<typeof user>>,
    Awaited<ReturnType<typeof user>>]
  const org = await prisma.organization.create({ data: { name: `thought-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    ...[ada, ben, dev].map((member) => ({ organizationId: org.id, userId: member.id, role: 'member' as const })),
    { organizationId: org.id, userId: owen.id, role: 'owner' as const },
  ] })
  // Team A's root is a legacy one: the team names the project, the project does not name the team.
  const homeA = await prisma.project.create({ data: { organizationId: org.id, name: 'A home' } })
  const teamA = await prisma.team.create({ data: { name: `A ${suffix}`, projectId: homeA.id } })
  const homeB = await prisma.project.create({ data: { organizationId: org.id, name: 'B home' } })
  const teamB = await prisma.team.create({ data: { name: `B ${suffix}`, projectId: homeB.id } })
  await prisma.project.update({ where: { id: homeB.id }, data: { teamId: teamB.id } })
  await prisma.teamMember.createMany({ data: [
    { teamId: teamA.id, userId: ada.id }, { teamId: teamA.id, userId: ben.id }, { teamId: teamA.id, userId: owen.id },
    { teamId: teamB.id, userId: ada.id }, { teamId: teamB.id, userId: dev.id },
  ] })
  const workA = await prisma.project.create({ data: { organizationId: org.id, teamId: teamA.id, name: 'Work A' } })
  const workB = await prisma.project.create({ data: { organizationId: org.id, teamId: teamB.id, name: 'Work B' } })
  await prisma.projectMember.createMany({ data: [
    { projectId: workA.id, userId: ada.id }, { projectId: workA.id, userId: owen.id },
  ] })
  if (guest) await prisma.guestSetup.create({ data: { teamId: teamA.id, userId: ada.id, standingId: randomUUID() } })

  const place: Record<Placement, { projectId: string | null; teamId: string | null }> = {
    teamA: { projectId: workA.id, teamId: teamA.id },
    teamB: { projectId: workB.id, teamId: teamB.id },
    teamBOnWorkA: { projectId: workA.id, teamId: teamB.id },
    workA: { projectId: workA.id, teamId: null },
    homeA: { projectId: homeA.id, teamId: null },
    workB: { projectId: workB.id, teamId: null },
    none: { projectId: null, teamId: null },
  }
  const audience: Record<Audience, { type: string; id: string; visibility: string; userId: string | null }> = {
    ada: { type: 'user', id: ada.id, visibility: 'private', userId: ada.id },
    ben: { type: 'user', id: ben.id, visibility: 'private', userId: ben.id },
    workA: { type: 'project', id: workA.id, visibility: 'project', userId: null },
    teamA: { type: 'team', id: teamA.id, visibility: 'team', userId: null },
  }
  const ids = new Map<string, string>()
  for (const row of rows) {
    const id = randomUUID()
    const words = Array.from({ length: row.repeats }, () => QUERY).join(' and ')
    const { projectId, teamId } = place[row.placement]
    const reader = audience[row.audience]
    await pool.query(
      `INSERT INTO thoughts (id, content, content_hash, owner_id, owner_type, organization_id, project_id, team_id,
         visibility, audience_type, audience_id, user_id, created_at, updated_at, embedding, embedding_model, dims)
       VALUES ($1, $2, $3, $4, 'user', $5, $6, $7, $8::"ThoughtVisibility", $9::"ThoughtAudienceType", $10, $11,
         $12::timestamp, $12::timestamp, $13::vector, 'test-embed', $14)`,
      [id, `${row.label}: ${words}`, `hash-${id}`, ada.id, org.id, projectId, teamId, reader.visibility, reader.type,
        reader.id, reader.userId, FIXED_CLOCK, vectorFor(row.cosine), EMBEDDING_DIMENSIONS],
    )
    ids.set(row.label.split(' ')[0]!, id)
  }
  const actor = (viewer: Viewer, team: 'A' | 'B' | null): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: { ada, dev, owen }[viewer].id, roles: [viewer === 'owen' ? 'owner' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId: team === 'A' ? teamA.id : team === 'B' ? teamB.id : null },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await pool.query('DELETE FROM thought_recalls WHERE thought_id = ANY($1::uuid[])', [[...ids.values()]])
    await pool.query('DELETE FROM thoughts WHERE organization_id = $1', [org.id])
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, ben.id, dev.id, owen.id] } } })
  }
  return { ids, actor, cleanup }
}

type AccessState = { count: number; lastAccess: string | null; updated: string }
type Receipt = {
  returned: string[]
  loggedThoughtIds: string[]
  before: Record<string, AccessState>
  after: Record<string, AccessState>
}

const snapshot = async (pool: Pool, ids: readonly string[]): Promise<Record<string, AccessState>> => {
  const result = await pool.query<{ id: string; count: number; last_access: string | null; updated: string }>(
    `SELECT id, access_count AS count, last_accessed_at::text AS last_access, updated_at::text AS updated
     FROM thoughts WHERE id = ANY($1::uuid[])`, [[...ids]])
  return Object.fromEntries(result.rows.map((row) => [row.id, {
    count: row.count, lastAccess: row.last_access, updated: row.updated }]))
}

type SearchHit = { id: string; rankPosition: number; retrievalMode: string; similarity: number }

dbTest('the Thoughts API ranks, marks and logs only the selected team\'s eligible memories', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  let current: AuthorizedActionContext | null = null
  const app = Fastify({ logger: false })
  registerThoughtRoutes(app, {
    prisma,
    requireActorContext: () => current,
    requireUserActor: () => true,
    requireSuperAdmin: async () => false,
    sharedModelClient: { embeddingModel: 'test-embed', embed: async () => QUERY_VECTOR },
    thoughtService: createThoughtService({
      pool,
      captureConfig: {} as never,
      searchConfig: { pool, modelClient: { embeddingModel: 'test-embed', embed: async () => QUERY_VECTOR } as never },
    }),
  } as unknown as RouteDeps)
  const receipts: unknown[] = []
  t.after(async () => {
    if (process.env.THOUGHT_SEARCH_RECEIPTS_FILE) {
      writeFileSync(process.env.THOUGHT_SEARCH_RECEIPTS_FILE, `${JSON.stringify(receipts, null, 2)}\n`)
    }
    await app.close()
    await pool.end()
    await prisma.$disconnect()
  })

  const search = async (as: AuthorizedActionContext, mode: string, limit: number): Promise<SearchHit[]> => {
    current = as
    const response = await app.inject({ method: 'POST', url: '/api/v1/agents/thoughts/search',
      payload: { query: QUERY, mode, limit, threshold: 0 } })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: SearchHit[] }).data
  }

  /** One request against a fresh world: the reference with only permitted rows, then the matched world with all. */
  const run = async (scenario: Case, mode: string, limit: number) => {
    const permitted = ROWS.filter((row) => scenario.expected.includes(row.label.split(' ')[0]!))
    const reference = await seedWorld(prisma, pool, permitted, scenario.guest)
    let referenceLabels: string[]
    let referenceHits: SearchHit[]
    try {
      referenceHits = await search(reference.actor(scenario.viewer, scenario.team), mode, limit)
      const labelOf = new Map([...reference.ids].map(([label, id]) => [id, label]))
      referenceLabels = referenceHits.map((hit) => labelOf.get(hit.id) ?? `unknown ${hit.id}`)
    } finally {
      await reference.cleanup()
    }
    // The reference itself must be the frozen order, cut at the limit.
    assert.deepEqual(referenceLabels, scenario.expected.slice(0, limit), `${scenario.name} ${mode} reference`)

    const world = await seedWorld(prisma, pool, ROWS, scenario.guest)
    try {
      const census = [...world.ids.values()]
      const key = { census, expected: referenceLabels.map((label) => world.ids.get(label)!) }
      const before = await snapshot(pool, census)
      const hits = await search(world.actor(scenario.viewer, scenario.team), mode, limit)
      const after = await snapshot(pool, census)
      const logged = await pool.query<{ thought_id: string }>(
        'SELECT thought_id FROM thought_recalls WHERE thought_id = ANY($1::uuid[])', [census])
      const receipt: Receipt = {
        returned: hits.map((hit) => hit.id),
        loggedThoughtIds: logged.rows.map((row) => row.thought_id),
        before,
        after,
      }
      const verdict = scoreTeamSearch(key, receipt)
      receipts.push({ case: scenario.name, mode, limit, key, receipt, verdict,
        labels: Object.fromEntries([...world.ids].map(([label, id]) => [id, label])) })
      assert.equal(verdict, 'PASS', `${scenario.name} ${mode} limit ${limit}`)
      // The caller-visible rank metadata matches the reference too; recency moves only with the wall clock.
      assert.deepEqual(hits.map((hit) => [hit.rankPosition, hit.retrievalMode]),
        referenceHits.map((hit) => [hit.rankPosition, hit.retrievalMode]))
      hits.forEach((hit, index) => assert.ok(Math.abs(hit.similarity - referenceHits[index]!.similarity) < 1e-6))
    } finally {
      await world.cleanup()
    }
  }

  const [inTeamA, ...others] = CASES
  for (const mode of MODES) {
    await t.test(`${inTeamA!.name}, ${mode}: limit 1, a full page and fewer than the limit`, async () => {
      for (const limit of [1, 4, 10]) await run(inTeamA!, mode, limit)
    })
  }
  for (const scenario of others) {
    await t.test(`${scenario.name}: lexical, vector and fused`, async () => {
      for (const mode of MODES) await run(scenario, mode, 10)
    })
  }
})
