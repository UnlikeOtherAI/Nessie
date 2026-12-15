import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, Prisma, type VoiceSession } from '@prisma/client'
import { saveSystemToolFeedback, type ModelClient } from '@nessie/runtime'
import { AuthorizedActionContextSchema, EMBEDDING_DIMENSIONS, SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import {
  executeSystemToolFeedbackEmbed, recoverSystemToolFeedbackEmbedding,
} from '../../worker/src/control/system-tool-feedback-embed.js'
import { listSystemToolFeedback } from '../src/services/system-tool-feedback.js'
import { registerSystemToolFeedbackRoutes } from '../src/routes/system-tool-feedback.js'
import type { RouteDeps } from '../src/routes/types.js'
import { runVoiceTool } from '../src/services/voice/voice-tools.js'

const actor = () => AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: randomUUID() },
  tenant: { organizationId: randomUUID(), teamId: randomUUID() },
  actionContext: { requestId: randomUUID() },
  approval: { approvalProof: 'never-persist-this-proof' },
})
const report = {
  title: 'Connection procedure was unclear', expected: 'Name the next setup step.',
  discovered: 'Load the connection operation.', effort: 'Four unnecessary calls.',
  tools: ['app_search'], suggestedFix: 'Return the next operation name.',
}
const vector = (index = 0) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Number(i === index))

test('voice procedure feedback stays in the call owning team after the active team changes', async () => {
  const context = actor()
  const originalTeam = randomUUID()
  const hiddenTeam = randomUUID()
  const projectId = randomUUID()
  context.actionContext.uoaIdentity = { subject: 'voice-human', organizationId: 'external-org',
    teamId: 'external-active-team', tokenVersion: 4 }
  const session = { id: randomUUID(), organizationId: context.tenant.organizationId,
    userId: context.actor.actorId, agentId: randomUUID(), channelId: randomUUID(),
    uoaSubject: 'voice-human', uoaOrganizationId: 'external-org', uoaTeamId: 'external-original-team',
    uoaTokenVersion: 3 } as VoiceSession
  const statements: Array<{ values: unknown[] }> = []
  const prisma = {
    channel: {
      findUnique: async () => ({ teamId: hiddenTeam, projectId }),
      findFirst: async () => ({ projectId, project: { teamId: originalTeam } }),
    },
    $executeRaw: async (sql: { values: unknown[] }) => { statements.push(sql); return 1 },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(prisma),
  } as unknown as PrismaClient
  await runVoiceTool('system_tool_feedback', report, { prisma, session,
    actorContext: context, ledgerIdentity: null, providerCallId: 'voice-call-1' })
  const stored = JSON.stringify(statements[0]?.values)
  assert.ok(stored.includes(originalTeam))
  assert.ok(stored.includes(session.agentId))
  assert.ok(stored.includes(session.userId))
  assert.ok(stored.includes('external-original-team'))
  assert.ok(!stored.includes(context.tenant.teamId!))
  assert.ok(!stored.includes(hiddenTeam))
  assert.ok(!stored.includes('external-active-team'))
})

test('every operational feedback read rejects members, organisation owners and admins before database access', async () => {
  for (const role of ['member', 'owner', 'admin']) {
    const app = Fastify()
    registerSystemToolFeedbackRoutes(app, {
      requireActorContext: () => ({ ...actor(), actor: { actorType: 'user', actorId: randomUUID(), roles: [role] } }),
      requireSuperAdmin: async (_actor, reply) => { reply.code(403).send({ error: 'Super-admin required' }); return false },
      prisma: { $queryRaw: () => { throw new Error('Database must not be reached') } }, sharedModelClient: null,
    } as unknown as RouteDeps)
    for (const url of ['/api/v1/billing-platform/ops/tool-feedback', '/api/v1/billing-platform/ops/tool-feedback?query=connection&sort=similarity',
      `/api/v1/billing-platform/ops/tool-feedback?similarTo=${randomUUID()}`, `/api/v1/billing-platform/ops/tool-feedback/${randomUUID()}`]) {
      assert.equal((await app.inject({ method: 'GET', url })).statusCode, 403)
    }
    await app.close()
  }
})

test('report schema refuses model-authored provenance', async () => {
  await assert.rejects(() => saveSystemToolFeedback({} as PrismaClient,
    { ...report, userId: randomUUID() }, { ...actor(), organizationId: randomUUID(), teamId: null,
      agentId: randomUUID(), userId: null, runId: randomUUID(), callId: 'call', actorContext: actor() }), /unrecognized/i)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('procedure feedback persists redacted reports, replay identity, retry, model fences and usable semantic groups', async (t) => {
  const prisma = new PrismaClient()
  const context = actor()
  const source = { organizationId: context.tenant.organizationId, teamId: context.tenant.teamId ?? null,
    userId: context.actor.actorId, agentId: randomUUID(), runId: randomUUID(), callId: 'call_1', actorContext: context }
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'reportId' IN
      (SELECT id::text FROM system_tool_feedback WHERE organization_id = ${source.organizationId}::uuid)`)
    await prisma.$executeRaw(Prisma.sql`DELETE FROM system_tool_feedback WHERE organization_id = ${source.organizationId}::uuid`)
    await prisma.$disconnect()
  })
  const tool = `fixture.${randomUUID()}`
  const scopedReport = { ...report, tools: [tool] }
  const input = { ...scopedReport, discovered: 'The guide included api_key=abcdefghijklmnopqrstuv' }
  await saveSystemToolFeedback(prisma, input, source)
  await saveSystemToolFeedback(prisma, input, source)
  const otherRun = { ...source, runId: randomUUID() }
  await saveSystemToolFeedback(prisma, scopedReport, otherRun)
  const rows = await prisma.$queryRaw<Array<{ id: string; discovered: string; embeddingOrigin: unknown;
    teamId: string; userId: string; agentId: string; runId: string }>>(Prisma.sql`
    SELECT id, discovered, embedding_origin AS "embeddingOrigin", team_id AS "teamId",
      user_id AS "userId", agent_id AS "agentId", run_id AS "runId" FROM system_tool_feedback
    WHERE organization_id = ${source.organizationId}::uuid ORDER BY created_at, id
  `)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]?.teamId, source.teamId)
  assert.equal(rows[0]?.userId, source.userId)
  assert.equal(rows[0]?.agentId, source.agentId)
  assert.doesNotMatch(JSON.stringify(rows), /abcdefghijklmnopqrstuv|never-persist-this-proof/)
  const id = rows.find((row) => row.runId === source.runId)!.id
  let received = ''
  const client = { embeddingModel: 'feedback-test', embedMany: async (texts: string[]) => {
    received = texts[0] ?? ''; return [vector()]
  }, embed: async () => vector() } as unknown as ModelClient
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: { ...client, embedMany: async () => {
    throw new Error('api_key=secret-provider-error')
  } } }, { reportId: id })
  const failed = await prisma.$queryRaw<Array<{ status: string; error: string }>>(Prisma.sql`
    SELECT embedding_status AS status, embedding_error AS error FROM system_tool_feedback WHERE id = ${id}::uuid
  `)
  assert.equal(failed[0]?.status, 'failed')
  assert.equal(failed[0]?.error, 'embedding_unavailable')
  const retry = await prisma.queueJob.findFirst({ where: { topic: 'system-tool-feedback.embed',
    idempotencyKey: { startsWith: `system-tool-feedback:${id}:retry:` } } })
  assert.ok(retry)
  await prisma.$executeRaw(Prisma.sql`
    UPDATE system_tool_feedback SET next_embedding_at = now() - interval '1 second' WHERE id = ${id}::uuid
  `)
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: client }, {
    reportId: id, embeddingModel: client.embeddingModel,
  })
  assert.doesNotMatch(received, /abcdefghijklmnopqrstuv/)
  const a = id
  const b = rows.find((row) => row.runId === otherRun.runId)!.id
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: client }, { reportId: b })
  const indexed = await prisma.$queryRaw<Array<{ status: string; model: string; dims: number }>>(Prisma.sql`
    SELECT embedding_status AS status, embedding_model AS model, vector_dims(embedding) AS dims
    FROM system_tool_feedback WHERE id IN (${a}::uuid, ${b}::uuid)
  `)
  assert.deepEqual(indexed.map((row) => row.status), ['indexed', 'indexed'], JSON.stringify(indexed))
  await prisma.$executeRaw(Prisma.sql`UPDATE system_tool_feedback SET created_at = '2026-01-01' WHERE id = ${a}::uuid`)
  await prisma.$executeRaw(Prisma.sql`UPDATE system_tool_feedback SET created_at = '2026-01-02' WHERE id = ${b}::uuid`)
  const grouped = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ similarTo: a, tool, sort: 'similarity' }))
  assert.equal(grouped.semanticAvailable, true, 'Anchor must have a compatible vector')
  const membership = await prisma.$queryRaw<Array<{ tools: string[]; similarity: number }>>(Prisma.sql`
    SELECT tools, 1 - (embedding <=> ${`[${vector().join(',')}]`}::vector) AS similarity
    FROM system_tool_feedback WHERE id = ${b}::uuid
  `)
  assert.deepEqual(membership[0]?.tools, [tool])
  assert.equal(membership[0]?.similarity, 1)
  assert.equal(grouped.total, 1, 'Exactly the other seeded report should match the anchor')
  assert.ok(grouped.reports.some((item) => item.id === b && (item.similarity ?? 0) >= 0.7))
  assert.ok(!grouped.reports.some((item) => item.id === a))
  const oldest = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ query: 'setup procedure', tool, sort: 'oldest', limit: 1 }))
  assert.equal(oldest.reports[0]?.id, a)
  const newest = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ query: 'setup procedure', tool, sort: 'newest', limit: 1 }))
  assert.equal(newest.reports[0]?.id, b)
  const next = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ query: 'setup procedure', tool, sort: 'oldest', limit: 1, page: 2 }))
  assert.equal(next.reports[0]?.id, b)
  assert.equal(next.total, oldest.total)
  const narrowed = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ similarTo: a, query: 'no such procedural wording', tool }))
  assert.equal(narrowed.total, 0)
  const matched = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ similarTo: a, query: 'connection operation', tool }))
  assert.deepEqual(matched.reports.map((item) => item.id), [b])
  // A different vector should disappear from semantic grouping, not linger as a null match.
  await prisma.$executeRaw(Prisma.sql`UPDATE system_tool_feedback SET embedding = ${`[${vector(1).join(',')}]`}::vector WHERE id = ${b}::uuid`)
  const unrelated = await listSystemToolFeedback(prisma, client, context,
    SystemToolFeedbackQuerySchema.parse({ similarTo: a, tool }))
  assert.ok(!unrelated.reports.some((item) => item.id === b))
  // Model changes queue durable recovery and fence old workers out.
  await prisma.$executeRaw(Prisma.sql`
    UPDATE system_tool_feedback SET embedding_status = 'failed', next_embedding_at = now() - interval '1 second'
    WHERE id = ${a}::uuid
  `)
  let releaseOld: (() => void) | undefined
  let enteredOld: (() => void) | undefined
  const held = new Promise<void>((resolve) => { enteredOld = resolve })
  const release = new Promise<void>((resolve) => { releaseOld = resolve })
  let duplicateCalls = 0
  const delayed = { ...client, embedMany: async () => {
    duplicateCalls += 1
    enteredOld!()
    await release
    return [vector()]
  } }
  const oldAttempt = executeSystemToolFeedbackEmbed({ prisma, modelClient: delayed }, { reportId: a })
  await held
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: delayed }, { reportId: a })
  assert.equal(duplicateCalls, 1, 'A second replica must not duplicate the leased inference')
  const states = await prisma.$queryRaw<Array<{ id: string; attempt: number }>>(Prisma.sql`
    SELECT id, embedding_attempts AS attempt FROM system_tool_feedback WHERE id = ${a}::uuid
  `)
  await prisma.$transaction((tx) => recoverSystemToolFeedbackEmbedding(tx, states[0]!, 'feedback-new-model'))
  releaseOld!()
  await oldAttempt
  const fenced = await prisma.$queryRaw<Array<{ status: string; model: string; vector: string | null }>>(Prisma.sql`
    SELECT embedding_status AS status, embedding_model AS model, embedding::text AS vector
    FROM system_tool_feedback WHERE id = ${a}::uuid
  `)
  assert.deepEqual(fenced[0], { status: 'pending', model: 'feedback-new-model', vector: null })
  let staleCalled = false
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: { ...client, embedMany: async () => {
    staleCalled = true; return [vector()]
  } } }, { reportId: a, embeddingModel: client.embeddingModel })
  assert.equal(staleCalled, false)
  await executeSystemToolFeedbackEmbed({ prisma, modelClient: { ...client, embeddingModel: 'feedback-new-model' } },
    { reportId: a, embeddingModel: 'feedback-new-model' })
})
