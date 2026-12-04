import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseProjectId } from '@nessie/schemas'
import { assertRunAdmission } from '@nessie/db'
import { seedConsumedChatIngress } from '../../../packages/db/test/chat-launch-fixture.js'
import { runDatabaseTest } from './support.js'

// A chat/completions service: the mock provider speaks chat, and Ledger's
// `openai` service is reached over Responses (`ledgerAgentEndpoint`).
process.env['NESSIE_MODEL_PROVIDER'] = 'deepseek'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('physical channel projects reach paid headers and usage without replacing the actor authority', async (t) => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'nessie-billing-project-'))
  process.env['NESSIE_STORAGE_LOCAL_PATH'] = storageRoot
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: parseScenario({ name: 'billing-project-routing',
    turns: Array.from({ length: 12 }, () => ({ text: 'The request is complete.', latencyMs: 0 })) }) })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  process.env['LEDGER_PUBLIC_URL'] = server.url
  const { inferenceTransport, attributionFromActorContext } = await import('@nessie/runtime')
  const { loadRunBillingOrigin } = await import('../../../packages/runtime/src/run-billing-origin.js')
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'billing-project-routing')
  await prisma.agent.update({ where: { id: scope.agentId }, data: { provider: 'deepseek' } })
  const runIds: string[] = []
  const subject = `fixture-owner-${randomUUID()}`
  const uoaIdentity = { organizationId: `fixture-org-${randomUUID()}`,
    teamId: `fixture-team-${randomUUID()}`, subject, tokenVersion: 1 }
  const outgoing: Headers[] = []
  const wire = inferenceTransport.fetch.bind(inferenceTransport)
  t.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
    outgoing.push(new Headers(init.headers))
    // The real mock provider speaks OpenAI chat directly; this transport seam
    // removes only Ledger's service segment after recording the paid headers.
    const target = new URL(url)
    target.pathname = target.pathname.replace('/v1/deepseek/', '/v1/')
    return wire(target.toString(), init)
  })
  // Signing is the hermetic seam: the actual immutable origin check still runs
  // against PostgreSQL. UOA exchange itself has independent authority coverage.
  pipeline.deps.ledgerIdentity = { requestHeaders: async (attribution) => {
    const admitted = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: attribution.runId! } })
    assert.deepEqual({ organizationId: attribution.organizationId, teamId: attribution.teamId,
      projectId: attribution.projectId }, { organizationId: admitted.organizationId,
      teamId: admitted.teamId, projectId: admitted.projectId }, 'paid attribution matches the physical room')
    const proof = await loadRunBillingOrigin(prisma, { ...attribution, uoaIdentity }, subject)
    assert.equal(proof['run_owner_sub'], subject)
    return { 'X-Fixture-Run': attribution.runId!,
      'X-Fixture-Project': attribution.projectId ?? 'project-free' }
  } }
  try {
    const ambientProject = await prisma.project.create({ data: {
      organizationId: scope.organizationId, name: 'The session project is not the run project',
    } })
    for (const projectFree of [false, true]) {
      await prisma.channel.update({ where: { id: scope.channelId }, data: {
        projectId: projectFree ? null : scope.projectId,
        systemChannelType: projectFree ? 'client_channel' : null,
      } })
      const seeded = await seedRun(prisma, scope, 'Finish this authorized request.')
      runIds.push(seeded.runId)
      const actor = seeded.payload.actorContext
      const originalTenant = actor.tenant
      const receiptSymbols = Object.getOwnPropertySymbols(actor)
      const receipts = receiptSymbols.map(symbol => Reflect.get(actor, symbol))
      assert.ok(receiptSymbols.length > 0, 'the fixture carries a real opaque authority receipt')
      actor.tenant.projectId = parseProjectId(ambientProject.id)
      const expectedProject = projectFree ? null : scope.projectId
      const run = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
      await prisma.runBillingOrigin.create({ data: { runId: seeded.runId, budgetRunId: seeded.runId,
        admittedAt: run.createdAt, organizationId: scope.organizationId, teamId: scope.teamId,
        projectId: expectedProject, uoaOrgId: uoaIdentity.organizationId,
        uoaTeamId: uoaIdentity.teamId, ownerSubject: subject } })
      const origin = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: seeded.runId } })
      // Preserve the stale ambient project in the retained job to exercise worker-side routing.
      const job = await prisma.$transaction(async tx => {
        await tx.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
        const ingress = await seedConsumedChatIngress(tx, { ...seeded.payload, channelId: scope.channelId })
        await assertRunAdmission(tx, seeded.payload)
        await tx.queueJob.delete({ where: { id: ingress.id } })
        return tx.queueJob.create({ data: { topic: 'run.execute', payload: seeded.payload } })
      })
      const authorityOrigin = run.authorizationOrigin
      await assert.rejects(loadRunBillingOrigin(prisma,
        { ...attributionFromActorContext(actor, { runId: seeded.runId }), uoaIdentity }, subject),
      /does not match its captured billing origin/, 'the strict guard refuses the ambient project')
      const previousRequests = outgoing.length
      await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
      const finished = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
      assert.equal(finished.status, 'completed')
      assert.equal(seeded.payload.actorContext, actor)
      assert.notEqual(actor.tenant, originalTenant)
      assert.equal(actor.tenant.projectId, expectedProject ?? undefined)
      assert.deepEqual(Object.getOwnPropertySymbols(actor), receiptSymbols)
      assert.deepEqual(receiptSymbols.map(symbol => Reflect.get(actor, symbol)), receipts)
      assert.deepEqual(finished.authorizationOrigin, authorityOrigin)
      assert.deepEqual(await prisma.runBillingOrigin.findUnique({ where: { runId: seeded.runId } }), origin)
      const stored = await prisma.queueJob.findUniqueOrThrow({ where: { id: job.id } })
      assert.deepEqual(stored.payload, job.payload, 'normalizing routing never rewrites the admitted queue payload')
      const headers = outgoing.slice(previousRequests)
      assert.ok(headers.length > 0)
      for (const header of headers) {
        assert.equal(header.get('X-Fixture-Run'), seeded.runId)
        assert.equal(header.get('X-Fixture-Project'), expectedProject ?? 'project-free')
      }
      const usage = await prisma.tokenLedgerEvent.findMany({ where: { runId: seeded.runId } })
      assert.ok(usage.length > 0, 'the real pipeline persists inference usage')
      for (const row of usage) {
        assert.equal(row.projectId, expectedProject)
        assert.equal(row.organizationId, scope.organizationId)
        assert.equal(row.teamId, scope.teamId)
      }
    }
  } finally {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await pipeline.stop()
    await server.close()
    await rm(storageRoot, { recursive: true, force: true })
  }
})
