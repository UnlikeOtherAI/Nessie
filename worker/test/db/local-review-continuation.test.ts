import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { openLocalInferenceAttempt, type ProviderMessage, type ToolSchemaDescriptor } from '@nessie/runtime'
import type { LocalInferenceAttemptRequest } from '@nessie/schemas'
import { initialGoalBudget } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { loadRunContext } from '../../src/run/execute/lifecycle.js'
import {
  coverProviderInputComponent, deriveProviderInputComponent,
} from '../../src/run/execute/provenanced-provider-input.js'
import type { ThinkingRecorder } from '../../src/run/execute/thinking-recorder.js'
import { reviewFollowUp } from '../../src/run/follow-up-review.js'
import { runDatabaseTest } from './support.js'

// The pipeline wires a model client, but every request in this file stays local.
process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-review-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-review-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }

runDatabaseTest('the local completion review seals the main request as its prefix, on the same tools, unthinking',
  async (t) => {
    const pipeline = await startMockPipeline({ workers: 0 })
    const { prisma } = pipeline
    const scope = await seedScope(prisma, 'local-review-continuation')
    const seeded = await seedRun(prisma, scope, 'Kolik máme místa na disku?')
    const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const modelName = 'fixture:local'
    const manifestDigest = 'b'.repeat(64)
    const host = await prisma.localInferenceHost.create({ data: {
      organizationId: scope.organizationId, custodianUserId: scope.userId, displayLabel: 'Review', transport: 'desktop',
      publicKey, publicKeyFingerprint: randomUUID(), lastSeenAt: new Date(), inventoryObservedAt: new Date(),
      inventory: [{ capabilities: ['text'], manifestDigest, name: modelName, numCtxCap: 8192,
        remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 100 }],
    } })
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: scope.agentId } })
    const editor = await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } })
    const stored = await prisma.agentLocalInferenceBinding.create({ data: {
      organizationId: scope.organizationId, agentId: scope.agentId, hostId: host.id, modelName, manifestDigest,
      numCtx: 8192, policyVersion: 0, capabilitySnapshot: {}, agentEditRevision: agent.updatedAt, status: 'active',
      preparedEditorUserId: editor.id, preparedEditorTokenVersion: editor.tokenVersion,
    } })
    await prisma.scopedSetting.create({ data: { organizationId: scope.organizationId, scope: 'organization',
      key: 'inference.localAgents.enabled', value: true, updatedByUserId: scope.userId } })
    await prisma.agent.update({ where: { id: agent.id },
      data: { provider: 'local/ollama', localInferenceBindingId: stored.id } })
    // Admission's technical accounting state, which every root reservation spends from.
    await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running', executorToken: randomUUID(),
      goalBudgetState: initialGoalBudget({ maxCalls: 20 }) } })
    t.after(async () => {
      await prisma.localInferenceAttempt.deleteMany({ where: { runId: seeded.runId } })
      await prisma.agentLocalInferenceBinding.delete({ where: { id: stored.id } })
      await prisma.localInferenceHost.delete({ where: { id: host.id } })
      try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
      finally { await pipeline.stop() }
    })
    const context = await loadRunContext(prisma, seeded.payload)
    assert(context)
    // A thinking agent: its main turn asks the host to think, its review must not.
    context.agent.effort = 'medium'
    const { createRunInference } = await import('../../src/run/execute/run-inference.js')
    const inference = createRunInference({ ...pipeline.deps, atRestEncryptionKeyRing: keyRing }, seeded.payload, context, {
      budgetModelOverride: null, subscription: null, utilityModel: null,
      local: { binding: { bindingId: stored.id, hostEpoch: host.connectionEpoch, hostId: host.id, manifestDigest,
        modelName, numCtx: stored.numCtx, revision: stored.revision }, runFence: randomUUID() },
      thinkingRecorder: { appendReasoning: async () => {} } as unknown as ThinkingRecorder,
    })
    assert.equal(inference.lane, 'local')

    const pictures = coverProviderInputComponent({ role: 'user', content: '[stored image reference]' }, 'tool_images')
    const transcript: ProviderMessage[] = [
      coverProviderInputComponent({ role: 'system', content: 'You are Disk Keeper.' }, 'prompt_system'),
      coverProviderInputComponent({ role: 'user', content: 'Kolik máme místa na disku?' }, 'direct_prompt'),
      pictures,
    ]
    const tools: ToolSchemaDescriptor[] = [
      { toolName: 'disk_read', description: 'Read the disk size.', inputSchema: { type: 'object', properties: {} } },
    ]
    // The main turn's image step renders a tool's pictures for a model that cannot see them.
    const imageStep = async (messages: ProviderMessage[]) => messages.map((message) => message === pictures
      ? deriveProviderInputComponent(message, { role: 'user', content: 'Rendered: 1 picture, not visible.' },
        'tool_images')
      : message)
    const sealedAfter = async (
      known: string[], call: Promise<unknown>,
    ): Promise<{ id: string; request: LocalInferenceAttemptRequest }> => {
      let settled: { value: unknown } | null = null
      void call.then((value) => { settled = { value } })
      for (let check = 0; check < 500 && !settled; check += 1) {
        const attempt = await prisma.localInferenceAttempt.findFirst({
          where: { runId: seeded.runId, id: { notIn: known } },
        })
        if (attempt?.encryptedRequest) {
          return { id: attempt.id, request: openLocalInferenceAttempt(keyRing, attempt.encryptedRequest) }
        }
        await delay(10)
      }
      throw new Error(`The local request was not persisted: ${String((settled as { value: unknown } | null)?.value)}`)
    }

    const mainAbort = new AbortController()
    const main = inference.runMain(transcript, tools, { prepareMessages: imageStep, signal: mainAbort.signal })
      .catch((error: unknown) => error)
    const sealedMain = await sealedAfter([], main)
    mainAbort.abort()
    await main
    // The aborted call leaves unknown usage that blocks further spend; this
    // test needs only the sealed requests, so the allowance starts afresh.
    await prisma.run.update({ where: { id: seeded.runId },
      data: { goalBudgetState: initialGoalBudget({ maxCalls: 20 }) } })

    const reviewAbort = new AbortController()
    const review = reviewFollowUp(
      (messages, offered, options) => inference.runUtility(messages, offered, { ...options, signal: reviewAbort.signal }),
      transcript, 'Na disku zbývá 1 TB.', [], inference.decide, { continuation: { tools } },
    ).catch((error: unknown) => error)
    const sealedReview = await sealedAfter([sealedMain.id], review)
    reviewAbort.abort()
    await review

    const sent = sealedMain.request.messages
    assert.equal(sent[2]!.content, 'Rendered: 1 picture, not visible.', 'the main turn went through its image step')
    assert.equal(sealedReview.request.messages.length, sent.length + 2)
    assert.deepEqual(sealedReview.request.messages.slice(0, sent.length), sent,
      'the review request begins with exactly what the main call sent')
    assert.deepEqual(sealedReview.request.messages.slice(sent.length).map((message) => message.role),
      ['assistant', 'user'])
    assert.equal(sealedReview.request.messages[sent.length]!.content, 'Na disku zbývá 1 TB.')
    assert.deepEqual(sealedReview.request.tools, sealedMain.request.tools)
    assert.equal(sealedMain.request.thinking, true)
    assert.equal(sealedReview.request.thinking, undefined, 'a silent review never asks the host to think')
    assert.equal(sealedReview.request.reasoningEffort, undefined)
  })
