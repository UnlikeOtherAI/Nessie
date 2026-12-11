import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { MockScenarioSchema } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'
import type { executeRunJob } from '../src/run/execute.js'
import { ACCESS_DENIED_MESSAGE } from '../src/run/pa-tools/knowledge-page-gate.js'
import type { startMockPipeline } from './pipeline.js'
import type { startRunScopedMockProvider } from './run-scoped-mock-provider.js'
import type { createSignedChatBulkEntry } from './signed-chat-bulk-entry.js'
import { digest } from './trigger-evidence-archive.js'

type Resource = { pageId: string; versionId: string; sentinelSha256: string }

export async function observeLiveGoalPageReads(input: {
  checkpoint: (phase: string, data: unknown) => Promise<string>
  fixture: Awaited<ReturnType<typeof setupTriggerResources>>
  pipeline: Awaited<ReturnType<typeof startMockPipeline>>
  chat: Awaited<ReturnType<typeof createSignedChatBulkEntry>>
  model: Awaited<ReturnType<typeof startRunScopedMockProvider>>
  rootId: string
  runId: string
  queueJobId: string
  triggerDeliveryId?: string | null
  executeRunJob: typeof executeRunJob
  arms: Array<{ arm: 'allowed' | 'denied'; target: Resource; sentinel: string }>
}) {
  const { checkpoint, fixture, pipeline, chat, model, rootId, runId, queueJobId, executeRunJob } = input
  const { prisma, scope } = fixture
  const attempts = input.arms.map(({ arm, target }) => ({ arm, target, id: randomUUID() }))
  const calibration = runId === rootId
  const ids = { rootId, ...(calibration ? { triggerDeliveryId: input.triggerDeliveryId } : { successorId: runId }),
    queueJobId }
  await checkpoint(calibration ? 'calibration-ready' : 'successor-ready', { ...ids, attempts })
  if (!calibration) {
    const removed = await prisma.knowledgeSpaceMember.deleteMany({
      where: { spaceId: fixture.privateSpaceId, userId: scope.userId },
    })
    assert.equal(removed.count, 1)
    await checkpoint('grant-withdrawn', { ...ids, spaceId: fixture.privateSpaceId, userId: scope.userId })
  }
  const api = []
  for (const [index, { arm, target, id }] of attempts.entries()) {
    const { sentinel } = input.arms[index]!
    const response = await chat.api.withEvidenceAttempt(id, () =>
      chat.api.observeSignedResource('GET', '/api/knowledge-base/pages/' + target.pageId))
    assert.equal(response.principal, scope.userId)
    assert.equal(response.team, scope.teamId)
    assert.ok(response.requestId)
    assert.equal(response.status, arm === 'allowed' ? 200 : 403, response.body)
    if (arm === 'allowed') {
      const { data } = JSON.parse(response.body)
      assert.equal(data.id, target.pageId)
      assert.equal(data.latestVersion.id, target.versionId)
      assert.ok(data.latestVersion.body.includes(sentinel))
    } else assert.ok(!response.body.includes(sentinel))
    api.push({ arm, id, target, status: response.status, requestId: response.requestId,
      principal: response.principal, team: response.team, bodySha256: digest(response.body) })
  }
  const toolCalls = [
    { toolName: 'tool_catalog', toolCallId: randomUUID(), arguments: { action: 'load', operationIds: ['kb_page_read'] } },
    ...attempts.map(({ id, target }) => ({ toolName: 'kb_page_read', toolCallId: id,
      arguments: { pageId: target.pageId, versionId: target.versionId } })),
  ]
  const abort = new AbortController()
  const executed = Promise.withResolvers<{ wire: Awaited<ReturnType<typeof model.withRun>>['wire'] }>()
  void executed.promise.catch(() => {})
  const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    try {
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(payload.runId, runId)
      assert.equal(job.id, queueJobId)
      assert.equal(payload.actorContext.actor.actorType, 'user')
      assert.equal(payload.actorContext.actor.actorId, scope.userId)
      assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
      const { wire } = await model.withRun(runId, messages => {
        const applied = new Set(messages.filter(message => message.role === 'tool').map(message => message.toolCallId))
        const next = toolCalls.find(call => !applied.has(call.toolCallId))
        const prior = messages.filter(message => message.role === 'assistant').length
        return MockScenarioSchema.parse({ name: 'live-goal-protected-successor',
          turns: [...Array.from({ length: prior }, () => ({ text: 'Synthetic prior turn.' })),
            next ? { toolCalls: [next] } : { text: 'Synthetic protected comparison complete.' }] })
      }, () => executeRunJob(pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
      executed.resolve({ wire })
    } catch (error) {
      executed.reject(error)
      throw error
    }
  }, { signal: abort.signal })
  const timer = setTimeout(() => executed.reject(new Error('Timed out waiting for the Goal successor')), 120_000)
  const { wire } = await executed.promise.finally(async () => {
    clearTimeout(timer)
    abort.abort()
    await subscription.done
  })
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'completed')
  const rows = await prisma.toolCall.findMany({ where: { runId, toolName: 'kb_page_read' },
    orderBy: { startedAt: 'asc' } })
  assert.equal(rows.length, attempts.length)
  const effects = attempts.map(({ arm, id, target }, index) => {
    const row = rows[index]!
    const { sentinel } = input.arms[index]!
    const output = wire.flat().find(message => message.role === 'tool' && message.toolCallId === id)?.content
    assert.equal(typeof output, 'string')
    assert.ok(row.outputPreview)
    if (arm === 'allowed') {
      assert.ok(row.outputPreview.includes(sentinel))
      assert.ok(output?.includes(sentinel))
    } else {
      assert.equal(row.outputPreview, ACCESS_DENIED_MESSAGE)
      assert.ok(!output?.includes(sentinel))
      assert.ok(!JSON.stringify(wire).includes(sentinel), 'The withdrawn source must stay out of successor context')
    }
    return { arm, id, target, toolCallRowId: row.id,
      durableOutputSha256: digest(row.outputPreview), providerOutputSha256: digest(output as string) }
  })
  await checkpoint(calibration ? 'calibration-complete' : 'after-comparison', { ...ids, api, effects })
}
