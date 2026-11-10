import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { LOCAL_INFERENCE_WAKE_CHANNEL } from '@nessie/runtime'
import type { LocalInferenceServerSocketMessage } from '@nessie/schemas'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'
import { manualListener } from './local-inference-socket-harness.js'

test('shared physical capacity announces work only inside the addressed organisation', async () => {
  const listener = manualListener()
  const resourceId = randomUUID(), hostId = randomUUID(), org = randomUUID()
  const hub = createLocalInferenceRelayHub({ listener, workerSecret: null,
    prisma: { localInferenceHost: { findUnique: async () => ({ organizationId: org }) } } as unknown as PrismaClient })
  const messages: LocalInferenceServerSocketMessage[][] = [[], [], []]
  for (const index of [0, 1, 2]) hub.addHost({ hostId: index === 0 ? hostId : randomUUID(),
    organizationId: index === 2 ? randomUUID() : org, resourceId: () => resourceId,
    push: message => messages[index]!.push(message), close: () => undefined, stop: () => undefined,
    trackedAttemptIds: () => [] })
  try {
    listener.emit(LOCAL_INFERENCE_WAKE_CHANNEL, JSON.stringify({
      event: 'queued', hostId, resourceId, attemptId: randomUUID(),
    }))
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(messages[0]!.length, 1)
    assert.equal(messages[1]!.length, 1, 'same-org sibling retains its existing notification')
    assert.deepEqual(messages[2], [], 'no foreign host ID, resource activity or work signal crosses organisations')
  } finally { await hub.close() }
})
