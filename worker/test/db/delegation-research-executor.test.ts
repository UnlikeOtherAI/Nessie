import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_NAME'] = 'fixture-parent'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// Three serial provider-backed worker runs exceed the unit-test time target.
// The real context and tool receipts are what this revocation test exercises.
runDatabaseTest('the real coordinator cannot write or publish after a source is revoked during inference', async t => {
  const spaceId = randomUUID()
  const secret = 'Private launch date 17 April.'
  const operation = 'kb_document_compose'
  const call = (toolName: string, args: Record<string, unknown>) => ({
    text: '', latencyMs: 0, toolCalls: [{ toolCallId: randomUUID(), toolName, arguments: args }],
  })
  const answer = (content: string) => Array.from({ length: 8 }, () => ({ text: content, latencyMs: 0 }))
  const load = (id: string) => call('tool_catalog', { action: 'load', operationIds: [id] })
  let scenario = parseScenario({ name: 'starting', turns: answer('Ready') })
  let returnStart: number | undefined
  let writing = false
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ isMain, messages }) => {
    if (scenario.name !== 'return' || !isMain) return scenario
    // The mock engine indexes by assistant turns, including the parent run.
    const turn = messages.filter(message => message.role === 'assistant').length
    returnStart ??= turn
    writing = turn === returnStart + 1
    return { ...scenario, turns: [...Array.from({ length: returnStart }, () => scenario.turns[2]!), ...scenario.turns] }
  } })
  t.after(() => server.close())
  let revoke: (() => Promise<void>) | undefined
  // Deliver the provider's write request only after revocation commits. This
  // exercises the worker's own source sink, tool authorizer and terminal write.
  const proxy = createServer(async (req, res) => {
    try {
      const body = await text(req)
      const response = await fetch(server.url + req.url, { body, method: 'POST',
        headers: { 'content-type': 'application/json' } })
      const bytes = await response.text()
      if (writing && revoke) {
        await revoke()
        revoke = undefined
      }
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type')! })
      res.end(bytes)
    } catch { res.writeHead(500).end() }
  })
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => { proxy.close() })
  const address = proxy.address()
  assert(address && typeof address !== 'string')
  process.env['NESSIE_MODEL_BASE_URL'] = `http://127.0.0.1:${address.port}/v1`
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const { startMockPipeline, seedScope, seedRun, cleanupScope } = await import('../../test-harness/pipeline.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'research-revoke')
  const { agentId, userId, projectId, organizationId, teamId } = scope
  t.after(async () => {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId } }, select: { id: true } })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map(run => run.id))
    await pipeline.stop()
  })
  await prisma.agent.update({ where: { id: agentId }, data: {
    agentKind: 'shared', delegationMode: 'none', visibility: 'team', toolPolicy: { kb_document_compose: true },
  } })
  const calendar = await prisma.channel.create({ data: { teamId, organizationId, projectId, visibility: 'private',
    slug: randomUUID(), label: 'Calendar', members: { create: [{ userId }] } } })
  await prisma.knowledgeSpace.create({ data: { id: spaceId, name: 'Project Docs', organizationId, projectId,
    teamId, createdBy: userId, visibility: 'team' } })
  const seeded = await seedRun(prisma, scope, 'Check the private launch calendar.')
  const { threadId } = seeded
  const execute = async (runId: string) => {
    const job = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: runId },
    } })
    await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(job.payload), { attempt: 1, maxAttempts: 3 })
  }
  await pipeline.enqueueRun(seeded.payload)
  scenario = parseScenario({ name: 'question', turns: [load('spawn_subtask'),
    call('spawn_subtask', { role: 'researcher', task: 'Check the calendar for April.' }), ...answer('Checking dates.')] })
  await execute(seeded.runId)
  await sweepAgentDelegations(prisma)
  const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: seeded.runId } })
  assert(assignment.targetRunId)
  scenario = parseScenario({ name: 'calendar', turns: answer(secret) })
  await execute(assignment.targetRunId)
  await prisma.agentDelegation.update({ where: { id: assignment.id }, data: {
    resultDisclosureBasis: [{ scopeType: 'channel', scopeId: calendar.id }],
    resultPrivateSources: [{ sourceAuthorUserId: userId, sourceChannelId: calendar.id }],
  } })
  await sweepAgentDelegations(prisma)
  scenario = parseScenario({ name: 'return', turns: [load(operation),
    call(operation, { spaceId, title: 'Restricted proposal', markdown: secret }), ...answer(secret)] })
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `specialist-return:${seeded.runId}` } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  revoke = async () => {
    const removed = await prisma.channelMember.deleteMany({ where: { channelId: calendar.id, userId } })
    assert.equal(removed.count, 1)
  }
  await assert.rejects(executeRunJob(pipeline.deps, payload, { attempt: 3, maxAttempts: 3 }),
    /A retained context source was revoked/)
  assert.equal(revoke, undefined, 'the model attempted a project write')
  assert(await prisma.auditLog.count({ where: { organizationId, outcome: 'denied', resourceId: operation,
    metadata: { path: ['source'], equals: 'conversation_return' } } }))
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId } }), 0)
  const replies = await prisma.message.findMany({ where: { role: 'assistant', threadId } })
  assert.equal(replies.length, 1)
  assert.equal(replies[0]!.rootMessageId, seeded.messageId)
  assert.match(replies[0]!.content, /access changed/)
  assert(!JSON.stringify(replies).includes(secret))
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:reply:${seeded.runId}` } }), 0)
})
