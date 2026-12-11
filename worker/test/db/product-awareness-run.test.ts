import assert from 'node:assert/strict'
import { runDatabaseTest } from './support.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../../src/run/inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

runDatabaseTest('the real conversation runner supplies concepts and conversation-scoped access to the provider', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: parseScenario({ name: 'product-awareness',
    turns: [{ text: 'Projects organize work in Nessie.', latencyMs: 0 }] }) })
  process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
  process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
  process.env['OPENAI_API_KEY'] = 'mock-token'
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL']
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'product-awareness')
  const originalFetch = globalThis.fetch
  const captured: Array<Array<{ role: string; content: unknown }>> = []
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    assert.ok(url.startsWith(server.url), 'this fixture never contacts a real provider')
    if (typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as { messages?: Array<{ role: string; content: unknown }> }
      if (body.messages?.some(message => String(message.content).includes('Nessie basics:'))) captured.push(body.messages)
    }
    return originalFetch(input, init)
  }
  let runId: string | undefined
  try {
    await pipeline.prisma.agent.update({ where: { id: scope.agentId }, data: { visibility: 'team' } })
    await pipeline.prisma.channel.update({ where: { id: scope.channelId }, data: { type: 'dm', visibility: 'private' } })
    const run = await seedRun(pipeline.prisma, scope, 'Co je projekt?')
    runId = run.runId
    await pipeline.prisma.run.update({ where: { id: runId }, data: { triggerMessageId: run.messageId } })
    await executeRunJob(pipeline.deps, run.payload, { attempt: 1, maxAttempts: 3 })
    const saved = await pipeline.prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(saved.status, 'completed')
    assert.ok(captured.length > 0, 'the actual main inference must carry product context')
    for (const messages of captured) {
      // The notification-summary instruction rides after the context, so the
      // context is found by what it says, not by its position.
      const context = messages.filter(message => String(message.content).includes('Current context:'))
      assert.equal(context.length, 1)
      assert.match(String(context[0]?.content), /agent=team \(shared agent\); conversation=private DM/)
      assert.match(String(context[0]?.content), /apps use=no/)
      assert.ok(messages.some(message => message.role === 'user' && String(message.content).includes('Co je projekt?')))
      assert.equal(messages.filter(message => String(message.content).includes('Nessie basics:')).length, 1)
    }
  } finally {
    globalThis.fetch = originalFetch
    await cleanupScope(pipeline.prisma, pipeline.pool, scope, runId ? [runId] : [])
    await pipeline.stop()
    await server.close()
  }
})
