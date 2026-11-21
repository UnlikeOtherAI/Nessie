import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import type { AgenticLoopInput } from '../../src/run/agentic-loop-types.js'
import { runAgenticLoop } from '../../src/run/agentic-loop.js'
import { budget, finalAnswerInference, noopCallbacks, toolCallInference } from '../../src/run/agentic-loop.fixture.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { createCrashCheckpointWriter, loadCrashCheckpoint } from '../../src/run/execute/crash-checkpoint.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-context-recovery-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-context-recovery-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('context boundaries renew the captured human and still refuse revoked membership', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'context-authority-renewal')
  const request = 'Ulož otevírací dobu z fotky, pls.'
  const seeded = await seedRun(pipeline.prisma, scope, request)
  try {
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId,
        version: '1', hash: hashJsonValue(request) })
      // A serialized or expired carrier is unusable. Only the existing worker
      // admission path may renew it for this exact original actor and team.
      seeded.payload.actorContext = structuredClone(seeded.payload.actorContext)
      context.assertHumanAuthority = createWorkerHumanAuthority(pipeline.deps, seeded.payload.actorContext)
      const controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      const messages = await controller.prepare([cover({ role: 'user', content: request }, 'direct_prompt')])
      assert.equal(messages.at(-1)?.content, request)
      await controller.prepare(messages)
      const before = await readContextView(pipeline.prisma, seeded.runId)
      await pipeline.prisma.organizationMember.updateMany({ where: { organizationId: scope.organizationId,
        userId: scope.userId }, data: { deactivatedAt: new Date() } })
      await assert.rejects(controller.prepare(messages), HumanAuthorityDeferredError)
      assert.deepEqual(await readContextView(pipeline.prisma, seeded.runId), before)
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})

runDatabaseTest('a post-admission failure resumes the exact closed tool exchange without replaying its audit ID', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'context-closed-exchange-recovery')
  const request = 'Save the photo hours for the test café.'
  const seeded = await seedRun(pipeline.prisma, scope, request)
  try {
    await withRunExecutorFence(seeded.runId, async () => {
      const claim = await claimRunForExecution(pipeline.prisma, seeded.runId)
      assert(claim.claimed)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId,
        version: '1', hash: hashJsonValue(request) })
      context.assertHumanAuthority = createWorkerHumanAuthority(pipeline.deps, seeded.payload.actorContext)
      let controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      const writer = createCrashCheckpointWriter(pipeline.prisma, { agentId: scope.agentId,
        organizationId: scope.organizationId, rootMessageId: null, runId: seeded.runId,
        taskId: seeded.taskId, threadId: seeded.threadId }, claim.token, pipeline.deps.atRestEncryptionKeyRing)
      let executions = 0
      let inferences = 0
      let auditWrites = 0
      const failure = new Error('Lost authority/readback after the context commit')
      const input: AgenticLoopInput = {
        budget: budget({ maxIterations: 5 }), tools: [], toolCallReceipts: true,
        initialMessages: [cover({ role: 'user', content: request }, 'direct_prompt')],
        callbacks: { ...noopCallbacks(),
          onCheckpoint: async state => { assert.equal(await writer.write(state), true) },
          onToolCallEnd: async () => {
            auditWrites += 1
            return (await pipeline.prisma.toolCall.create({ data: { agentId: scope.agentId,
              runId: seeded.runId, toolName: 'crm_probe', success: true, inputSummary: 'Read catalog',
              outputPreview: 'Existing fields', startedAt: new Date() } })).id
          },
        },
        executeTool: async () => {
          executions += 1
          return { inputSummary: 'Read catalog', output: 'Existing fields', success: true }
        },
        runInference: async () => ++inferences === 1 ? { ...toolCallInference('Read the CRM first.'),
          toolCalls: [{ toolName: 'crm_probe', toolCallId: 'crm-probe-1', arguments: {} }] }
          : finalAnswerInference('The original task and CRM result survived.'),
        contextController: {
          prepare: async messages => {
            const prepared = await controller.prepare(messages)
            if (messages.some(message => message.role === 'tool')) throw failure
            return prepared
          },
          captureTerminal: messages => controller.captureTerminal(messages),
          maintain: async messages => messages,
        },
      }
      await assert.rejects(runAgenticLoop(input), error => error === failure)
      const admitted = await readContextView(pipeline.prisma, seeded.runId)
      assert(admitted?.manifest.blocks.some(block => block.messages.some(message => message.role === 'tool')))
      const resume = await loadCrashCheckpoint(pipeline.prisma, seeded.runId, pipeline.deps.atRestEncryptionKeyRing)
      assert(resume)
      assert.equal(resume.pendingToolCalls, null, 'the durable checkpoint resumes after the closed batch')
      const originalResult = resume.messages.find(message => message.role === 'tool')
      assert(originalResult?.content?.includes('[Persisted successful tool_call id:'))
      controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      const result = await runAgenticLoop({ ...input, resume, contextController: {
        ...input.contextController!, prepare: messages => controller.prepare(messages),
      } })
      assert.equal(result.finalText, 'The original task and CRM result survived.')
      assert.equal(executions, 1)
      assert.equal(auditWrites, 1)
      assert.equal(inferences, 2)
      assert.deepEqual(result.messages.find(message => message.role === 'tool'), originalResult)
      const tampered = structuredClone(result.messages)
      tampered[0]!.content = 'Changed original request'
      await assert.rejects(controller.prepare(tampered), /does not match its durable admitted revision/)
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})
