import assert from 'node:assert/strict'

import { inferenceTransport } from '@nessie/runtime'
import { MODEL_TIER_PLAN_SETTING_KEY, RunOrganisationModelPinSchema, type ModelTierPlan } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * Anywhere has one model, the European Union none. The installation plan is
 * the one global row this suite writes; it puts back whatever was there.
 */
const PLAN: ModelTierPlan = {
  creditsPerUsd: null,
  referenceCredits: 1000,
  ladders: {
    eu: [],
    us: [],
    global: [{ tier: 'medium', provider: 'openai', model: 'mock-tier-medium', effort: 'high', deepEffort: 'xhigh' }],
  },
}

runDatabaseTest('a run resolves its tier and Thinking in its team\'s place once, and a place with no model calls nothing',
  async (context) => {
    const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
    const server = await createMockLlmServer({ scenario: parseScenario({ name: 'organisation-model',
      defaults: { model: 'mock-tier-medium' },
      turns: Array.from({ length: 8 }, () => ({ text: 'Done.', latencyMs: 0 })) }) })
    const wire = inferenceTransport.fetch.bind(inferenceTransport)
    const requestedModels: unknown[] = []
    context.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
      assert.ok(url.startsWith(`${server.url}/`), 'this fixture never contacts a real provider')
      if (typeof init.body === 'string') {
        const body = JSON.parse(init.body) as { model?: unknown; tools?: unknown[] }
        if (body.tools?.length) requestedModels.push(body.model)
      }
      return wire(url, init)
    })
    process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
    const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
    const { executeRunJob } = await import('../../src/run/execute.js')
    const { loadRunContext } = await import('../../src/run/execute/run-context.js')
    const { admitRunOrganisationModel } = await import('../../src/run/execute/organisation-model.js')
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, 'organisation-model')
    const runIds: string[] = []
    const previous = await prisma.installationSetting.findUnique({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } })
    try {
      await prisma.installationSetting.upsert({
        where: { key: MODEL_TIER_PLAN_SETTING_KEY },
        create: { key: MODEL_TIER_PLAN_SETTING_KEY, updatedByUserId: scope.userId, value: PLAN },
        update: { updatedByUserId: scope.userId, value: PLAN },
      })
      // The harness agent carries a stale organisation-paid pair; its tier decides, and Quick
      // thinking runs one step below the level's Standard, never at the agent's own effort.
      await prisma.agent.update({ where: { id: scope.agentId }, data: { effort: 'low', modelTier: 'high',
        thinking: 'quick' } })

      const first = await seedRun(prisma, scope, 'Say done.')
      runIds.push(first.runId)
      await executeRunJob(pipeline.deps, first.payload, { attempt: 1, maxAttempts: 3 })
      const firstRun = await prisma.run.findUniqueOrThrow({ where: { id: first.runId } })
      assert.equal(firstRun.status, 'completed')
      assert.deepEqual(RunOrganisationModelPinSchema.parse(firstRun.organisationModelPin), {
        version: 1, tierRequested: 'high', tierUsed: 'medium', residency: 'global', deploymentDefault: false,
        provider: 'openai', model: 'mock-tier-medium', effort: 'medium',
      })
      const invocation = await prisma.tokenLedgerEvent.findFirst({ where: { runId: first.runId } })
      assert.deepEqual([...new Set(requestedModels)], ['mock-tier-medium'], 'main requests use the admitted tier')
      assert.equal(invocation?.model, 'mock-tier-medium', 'the call went to the tier\'s model')
      const requestsBefore = server.stats().requests
      assert.ok(requestsBefore > 0)

      // The team chooses European Union only, where nothing is set up.
      await prisma.scopedSetting.create({ data: {
        organizationId: scope.organizationId, scope: 'team', teamId: scope.teamId,
        key: 'inference.residency', value: 'eu', updatedByUserId: scope.userId,
      } })

      // A resume of the first run keeps its pin: the change reaches the next run.
      const resumed = await loadRunContext(prisma, first.payload)
      assert.ok(resumed)
      assert.deepEqual(await admitRunOrganisationModel(prisma, resumed), { kind: 'admitted' })
      assert.equal(resumed.agent.model, 'mock-tier-medium')

      const second = await seedRun(prisma, scope, 'Say done again.')
      runIds.push(second.runId)
      await executeRunJob(pipeline.deps, second.payload, { attempt: 1, maxAttempts: 3 })
      const secondRun = await prisma.run.findUniqueOrThrow({ where: { id: second.runId } })
      assert.equal(secondRun.status, 'failed')
      assert.equal(secondRun.organisationModelPin, null)
      assert.equal(server.stats().requests, requestsBefore, 'no inference call was started')
      const notices = await prisma.message.findMany({ where: { threadId: second.threadId, role: 'assistant' } })
      assert.equal(notices.length, 1)
      assert.deepEqual((notices[0]!.metadata as { organisationModelUnavailable?: unknown }).organisationModelUnavailable,
        { code: 'MODEL_RESIDENCY_HAS_NO_MODEL', residency: 'eu', teamId: scope.teamId })
    } finally {
      if (previous) {
        await prisma.installationSetting.update({ where: { key: MODEL_TIER_PLAN_SETTING_KEY }, data: {
          locked: previous.locked, updatedByUserId: previous.updatedByUserId,
          value: previous.value === null ? undefined : previous.value as Prisma.InputJsonValue,
        } })
      } else {
        await prisma.installationSetting.deleteMany({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } })
      }
      await cleanupScope(prisma, pipeline.pool, scope, runIds)
      await pipeline.stop()
      await server.close()
    }
  })
