import assert from 'node:assert/strict'
import test from 'node:test'

import {
  dispatchLocalInference,
  LocalInferenceDispatchError,
  localInferenceFrameEvent,
  localInferenceInvocationId,
  localInferenceRequestDigest,
} from './local-inference-dispatch.js'
import {
  coverProviderInputComponent,
  finalizeProvenancedProviderInput,
} from './provenanced-provider-input.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { createLocalInferenceFrameRelay, type PgListener } from '@nessie/runtime'

const listener: PgListener = { subscribe: () => () => undefined, close: async () => undefined }

test('one omitted coverage token returns unclassified_input before attempt or frame bytes', async () => {
  let attemptBytes = 0
  let frameBytes = 0
  const deps = {
    atRestEncryptionKeyRing: { current: { id: 'test', key: Buffer.alloc(32) } },
    localInferenceFrames: { watch: () => {
      frameBytes += 1
      throw new Error('must not watch frames for an unclassified request')
    } },
    pgListener: listener,
    prisma: {
      localInferenceAttempt: {
        create: async () => {
          attemptBytes += 1
          throw new Error('must not persist an unclassified request')
        },
      },
    },
  } as unknown as ExecutionDependencies
  const context = {
    run: { id: 'run-1' },
  } as unknown as RunContext

  await assert.rejects(
    dispatchLocalInference({
      binding: {
        bindingId: 'binding', hostEpoch: 1, hostId: 'host', manifestDigest: 'a'.repeat(64),
        modelName: 'local-only', numCtx: 8192, revision: 1,
      },
      context,
      deps,
      maxOutputTokens: 16,
      providerInput: finalizeProvenancedProviderInput([
        coverProviderInputComponent(
          { content: 'covered system block', role: 'system' },
          'prompt_system',
        ),
        // Deliberately model the adapter that forgot to issue its token.
        { content: 'unclassified reader output', role: 'user' },
      ]),
      runFence: 'run-fence',
      thinking: false,
      tools: [],
    }),
    (error: unknown) => error instanceof LocalInferenceDispatchError
      && error.message === 'unclassified_input',
  )
  assert.equal(attemptBytes, 0)
  assert.equal(frameBytes, 0)
})

test('reclaiming a local call ignores a fresh deadline and worker claim fence', () => {
  const first = {
    deadlineAt: '2026-09-20T10:05:00.000Z', model: 'local:latest', prompt: 'same', runFence: 'claim-a', runId: 'run-1',
  }
  const reclaimed = { ...first, deadlineAt: '2026-09-20T10:06:00.000Z', runFence: 'claim-b' }
  assert.equal(localInferenceRequestDigest(first), localInferenceRequestDigest(reclaimed))
  assert.equal(localInferenceInvocationId(first), localInferenceInvocationId(reclaimed))
})

test('a host thinking frame is read in the shared reasoning vocabulary', () => {
  assert.deepEqual(localInferenceFrameEvent({ text: 'Weighing it.', type: 'reasoning_text.delta' }), {
    reasoning: 'Weighing it.',
  })
  assert.deepEqual(localInferenceFrameEvent({ text: 'Answer.', type: 'output_text.delta' }), { text: 'Answer.' })
})

test('an error frame cannot become an empty successful local answer', () => {
  assert.deepEqual(localInferenceFrameEvent({ message: 'ollama_unreachable', retryable: false, type: 'response.error' }), {
    error: 'ollama_unreachable',
  })
  assert.throws(() => localInferenceFrameEvent({ type: 'response.error' }), LocalInferenceDispatchError)
})

test('the effort of a thinking turn is part of the sealed request identity; a silent turn carries none', () => {
  const base = {
    bindingId: 'b', bindingRevision: 1, hostEpoch: 1, hostId: 'h', messages: [], modelDigest: 'd', modelName: 'm',
    numCtx: 8192, protocolVersion: 1, runId: 'r', tools: [], deadlineAt: '2026-01-01T00:00:00.000Z', runFence: 'f',
  }
  const low = localInferenceRequestDigest({ ...base, thinking: true, reasoningEffort: 'low' })
  const high = localInferenceRequestDigest({ ...base, thinking: true, reasoningEffort: 'high' })
  assert.notEqual(low, high)
  assert.equal(localInferenceRequestDigest({ ...base, thinking: true, reasoningEffort: 'low', runFence: 'other' }), low)
})

test('a timed-out local attempt says whether the computer never took it or took it and did not finish', () => {
  const never = new LocalInferenceDispatchError('The local inference attempt timed out.', {
    notice: 'Your computer did not pick up this request within five minutes.' })
  assert.equal(never.retryable, false)
  assert.match(never.notice, /did not pick up/)
  assert.match(new LocalInferenceDispatchError('local_inference_delivery_failed').notice, /local model on your computer/)
  assert.equal(new LocalInferenceDispatchError('local_inference_delivery_failed').retryable, true)
})

test('local dispatch overlaps live recipient and binding reads without persisting a refused admission', async () => {
  const reads: string[] = []
  let persisted = false
  const deps = {
    atRestEncryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } },
    localInferenceFrames: createLocalInferenceFrameRelay(),
    pgListener: listener,
    prisma: {
      agentLocalInferenceBinding: { findFirst: async () => {
        reads.push('binding')
        await Promise.resolve()
        assert.deepEqual(reads, ['binding', 'recipient'], 'independent authorization reads overlap')
        return null
      } },
      organization: { findUnique: async () => { reads.push('recipient'); return null } },
      localInferenceAttempt: { create: async () => { persisted = true } },
    },
  } as unknown as ExecutionDependencies
  const context = { agent: { localInferenceBindingId: 'binding', provider: 'local/ollama', ownerUserId: 'owner' },
    channel: { organizationId: 'org' }, run: { id: 'run' } } as unknown as RunContext
  await assert.rejects(dispatchLocalInference({ deps, context,
    binding: { bindingId: 'binding', hostEpoch: 1, hostId: 'host', manifestDigest: 'a'.repeat(64),
      modelName: 'local-only', numCtx: 8192, revision: 1 },
    providerInput: finalizeProvenancedProviderInput([
      coverProviderInputComponent({ content: 'Read the page.', role: 'user' }, 'direct_prompt'),
    ]), runFence: 'fence', thinking: false, tools: [],
  }), /selected local host needs repair/)
  assert.deepEqual(reads, ['binding', 'recipient'])
  assert.equal(persisted, false)
})

test('a process that cannot hear its attempt refuses before any read or write', async () => {
  let touched = false
  const deps = {
    atRestEncryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } },
    prisma: new Proxy({}, { get: () => { touched = true; return undefined } }),
  } as unknown as ExecutionDependencies
  await assert.rejects(dispatchLocalInference({ deps, context: { run: { id: 'run' } } as unknown as RunContext,
    binding: { bindingId: 'binding', hostEpoch: 1, hostId: 'host', manifestDigest: 'a'.repeat(64),
      modelName: 'local-only', numCtx: 8192, revision: 1 },
    providerInput: finalizeProvenancedProviderInput([
      coverProviderInputComponent({ content: 'Hello', role: 'user' }, 'direct_prompt'),
    ]), runFence: 'fence', thinking: false, tools: [],
  }), /delivery is unavailable/)
  assert.equal(touched, false)
})
