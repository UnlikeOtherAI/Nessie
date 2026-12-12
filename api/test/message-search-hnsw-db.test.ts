import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Finding 3 (ontology step 2 review): the vector arms materialise the admitted
 * candidate set before ordering by HNSW distance and limiting. Forty hidden
 * rows at exact cosine distance 0 (`[1, 0, …]`) ahead of readable rows at a
 * greater distance (`[1, 0.2, …]`) with `armLimit = 40` must still return every
 * readable row and report `more: false`.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const MODEL = 'hnsw-admission-test-embed'

const fixedVector = (second: number): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[0] = 1
  vector[1] = second
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
const NEAREST = fixedVector(0)
const READABLE = fixedVector(0.2)
const QUERY_VECTORS: Record<string, number[]> = { meaningonly: NEAREST }

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const [ben, dev] = await Promise.all(['Ben', 'Dev'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@hnsw.test` } })))
  const org = await prisma.organization.create({ data: { name: `hnsw-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [ben!, dev!].map((user) => ({
    organizationId: org.id, userId: user.id, role: 'member' as const })) })
  const teamWith = async (name: string, userId: string) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId } })
    return { team, home }
  }
  const a = await teamWith(`A ${suffix}`, ben!.id)
  const b = await teamWith(`B ${suffix}`, dev!.id)
  const work = await prisma.project.create({ data: { organizationId: org.id, teamId: a.team.id, name: 'Work' } })
  await prisma.projectMember.create({ data: { projectId: work.id, userId: ben!.id } })
  const room = async (team: typeof a, label: string, extra: Record<string, unknown> = {}) => {
    const channel = await prisma.channel.create({ data: {
      organizationId: org.id, teamId: team.team.id, projectId: team.home.id, label,
      slug: `${label}-${randomUUID()}`, visibility: 'public', ...extra,
    } })
    return { channel, thread: await prisma.thread.create({ data: { channelId: channel.id } }) }
  }
  const ops = await room(a, `ops-${suffix}`, { type: 'standard' })
  const sibling = await room(b, `sibling-${suffix}`, { type: 'standard' })
  const agent = await prisma.agent.create({ data: { name: 'Helper', organizationId: org.id, teamId: a.team.id } })
  const runIn = async (threadId: string) => prisma.run.create({ data: { agentId: agent.id, threadId, status: 'completed' } })
  const hiddenRun = await runIn(sibling.thread.id)
  const readableRun = await runIn(ops.thread.id)

  const embedAll = (table: 'task_embeddings' | 'message_embeddings', column: 'task_id' | 'message_id',
    ids: readonly string[], vector: number[]) => prisma.$executeRawUnsafe(
    `INSERT INTO ${table} (id, ${column}, content_hash, embedding, embedding_model, dims, status, updated_at)
     SELECT gen_random_uuid(), unnest($1::uuid[]), 'fixture', $2::vector, $3, $4, 'indexed', now()`,
    [...ids], `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)

  await prisma.task.createMany({ data: [
    ...Array.from({ length: 40 }, (_, i) => ({ organizationId: org.id, projectId: work.id,
      title: `Hidden ticket ${i}`, runId: hiddenRun.id })),
    ...Array.from({ length: 3 }, (_, i) => ({ organizationId: org.id, projectId: work.id,
      title: `Readable ticket ${i}`, runId: readableRun.id })),
  ] })
  const ticketRows = await prisma.task.findMany({ where: { projectId: work.id }, select: { id: true, title: true } })
  const hiddenTickets = ticketRows.filter((row) => row.title.startsWith('Hidden')).map((row) => row.id)
  const readableTickets = ticketRows.filter((row) => row.title.startsWith('Readable')).map((row) => row.id)
  await embedAll('task_embeddings', 'task_id', hiddenTickets, NEAREST)
  await embedAll('task_embeddings', 'task_id', readableTickets, READABLE)

  await prisma.message.createMany({ data: [
    ...Array.from({ length: 40 }, (_, i) => ({ threadId: sibling.thread.id, role: 'user' as const,
      userId: dev!.id, content: `hidden message ${i}` })),
    ...Array.from({ length: 3 }, (_, i) => ({ threadId: ops.thread.id, role: 'user' as const,
      userId: ben!.id, content: `readable message ${i}` })),
  ] })
  const messageRows = await prisma.message.findMany({
    where: { threadId: { in: [sibling.thread.id, ops.thread.id] } },
    select: { id: true, content: true },
  })
  const hiddenMessages = messageRows.filter((row) => row.content.startsWith('hidden')).map((row) => row.id)
  const readableMessages = messageRows.filter((row) => row.content.startsWith('readable')).map((row) => row.id)
  await embedAll('message_embeddings', 'message_id', hiddenMessages, NEAREST)
  await embedAll('message_embeddings', 'message_id', readableMessages, READABLE)

  // Enough hidden rows in the sibling room that the planner prefers the HNSW
  // index over a sequential scan, as it does on a production-sized table.
  const noiseVector = fixedVector(3)
  await prisma.$executeRawUnsafe(
    `INSERT INTO tasks (id, organization_id, project_id, title, status, priority, run_id, created_at, updated_at)
     SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'noise', 'inbox', 'medium', $3::uuid, now(), now()
     FROM generate_series(1, 5000)`, org.id, work.id, hiddenRun.id)
  await prisma.$executeRawUnsafe(
    `INSERT INTO task_embeddings (id, task_id, content_hash, embedding, embedding_model, dims, status, updated_at)
     SELECT gen_random_uuid(), t.id, 'noise', $1::vector, $2, $3, 'indexed', now()
     FROM tasks t WHERE t.project_id = $4::uuid AND t.title = 'noise'`,
    `[${noiseVector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS, work.id)
  await prisma.$executeRawUnsafe(
    `INSERT INTO messages (id, thread_id, role, user_id, content, created_at)
     SELECT gen_random_uuid(), $1::uuid, 'user', $2::uuid, 'noise', now()
     FROM generate_series(1, 5000)`, sibling.thread.id, dev!.id)
  await prisma.$executeRawUnsafe(
    `INSERT INTO message_embeddings (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
     SELECT gen_random_uuid(), m.id, 'noise', $1::vector, $2, $3, 'indexed', now()
     FROM messages m WHERE m.thread_id = $4::uuid AND m.content = 'noise'`,
    `[${noiseVector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS, sibling.thread.id)
  await prisma.$executeRawUnsafe('ANALYZE tasks')
  await prisma.$executeRawUnsafe('ANALYZE messages')

  const viewer = { organizationId: org.id, teamId: a.team.id, userId: ben!.id }
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ben!.id, dev!.id] } } })
  }
  return { org, viewer, hiddenTickets, readableTickets, hiddenMessages, readableMessages, cleanup }
}

// Explicit exception to the 5 s CI budget: the fixture seeds 10,000 noise rows
// so the embeddings table resembles a production-sized relation.
dbTest('40 nearer hidden rows never consume the 40-row HNSW arm limit for tickets or messages', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'hnsw-admission-test-secret',
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId: w.viewer.userId, roles: ['member'] },
      tenant: { organizationId: w.viewer.organizationId, projectId: null, teamId: w.viewer.teamId },
      actionContext: { requestId: randomUUID() },
    }) as AuthorizedActionContext,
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

  for (const kind of ['ticket', 'message'] as const) {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/search?${new URLSearchParams({ query: 'meaningonly', kinds: kind, mode: 'hybrid', limit: '10' })}`,
    })
    assert.equal(response.statusCode, 200, response.body)
    const result = (response.json() as { data: EntitySearchResponse }).data
    const expected = kind === 'ticket' ? w.readableTickets : w.readableMessages
    const hidden = kind === 'ticket' ? w.hiddenTickets : w.hiddenMessages
    assert.deepEqual(new Set(result.hits.map((hit) => hit.card.ref.id)), new Set(expected), kind)
    assert.ok(result.hits.every((hit) => !hidden.includes(hit.card.ref.id)), kind)
    assert.deepEqual(result.coverage.find((entry) => entry.kind === kind),
      { kind, state: 'searched', more: false }, kind)
    assert.equal(result.next, null)
  }
})
