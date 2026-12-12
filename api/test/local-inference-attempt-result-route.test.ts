import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test, { type TestContext } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { LocalInferenceAttemptResultReceipt, LocalInferenceResult } from '@nessie/schemas'

import { connectHost, socketApp } from './local-inference-socket-harness.js'

const attemptId = '00000000-0000-4000-8000-0000000000a1'
const hostId = '00000000-0000-4000-8000-0000000000a2'
const organizationId = '00000000-0000-4000-8000-0000000000a3'
const modelDigest = 'a'.repeat(64)
const keyPair = crypto.generateKeyPairSync('ed25519')
const machinePrivateKey = keyPair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')
const machinePublicKey = keyPair.publicKey.export({ format: 'pem', type: 'spki' }).toString()

type Attempt = {
  deadlineAt: Date
  dispatchFence: number
  modelDigest: string
  resultDigest: string | null
  state: 'accepted' | 'completed' | 'expired' | 'failed'
}

const result = (content: string, digest = modelDigest): LocalInferenceResult => ({
  capability: {
    discoveredAt: '2026-09-20T10:00:00.000Z',
    model: 'local:latest',
    provider: 'local_device',
    source: 'live',
    structuredOutputMode: 'text-only',
    supportsChat: true,
    supportsEmbeddings: false,
    supportsModelDiscovery: true,
    supportsStreaming: true,
    supportsVision: false,
    systemPromptMode: 'native',
    toolCallingMode: 'disabled',
    toolResultMode: 'native-tool-message',
    usageReporting: {
      cachedInputTokens: false,
      cachedOutputTokens: false,
      cacheReadTokens: false,
      cacheWriteTokens: false,
      inputTokens: true,
      outputTokens: true,
      providerReportedCost: false,
    },
  },
  content,
  finishReason: 'stop',
  modelDigest: digest,
  remoteHost: null,
  remoteModel: null,
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 1 },
})

const makeApp = async (t: TestContext, deadlineAt: Date) => {
  const attempt: Attempt = {
    deadlineAt,
    dispatchFence: 1,
    modelDigest,
    resultDigest: null,
    state: 'accepted',
  }
  const notified: string[] = []
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join('?').includes('pg_notify')) notified.push(String(values[1]))
      return 0
    },
    $queryRaw: async () => [],
    run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
    localInferenceChallenge: { updateMany: async () => ({ count: 1 }) },
    localInferenceHost: { findFirst: async () => ({ id: hostId }) },
    localInferenceAttempt: {
      findFirst: async ({ where }: { where: { dispatchFence?: number } }) =>
        where.dispatchFence === undefined || where.dispatchFence === attempt.dispatchFence
          ? { ...attempt, id: attemptId, runId: '00000000-0000-4000-8000-0000000000a5', leaseExpiresAt: deadlineAt } : null,
      updateMany: async ({ data, where }: {
        data: Partial<Attempt> & { encryptedResult?: Uint8Array; failureReason?: string; terminalAt?: Date }
        where: { state?: { in: string[] } }
      }) => {
        if (where.state && !where.state.in.includes(attempt.state)) return { count: 0 }
        Object.assign(attempt, data)
        return { count: 1 }
      },
    },
  }
  const host = {
    connectionEpoch: 1, custodianUserId: '00000000-0000-4000-8000-0000000000a4', executorId: null, id: hostId,
    organizationId, publicKey: machinePublicKey, transport: 'desktop',
  }
  const prisma = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    executor: { findFirst: async () => null },
    localInferenceHost: { findFirst: async () => host, findUnique: async () => ({ inferenceResourceId: null }) },
    localInferenceAttempt: { findMany: async () => [] },
  } as unknown as PrismaClient
  const { app } = await socketApp(t, { prisma })
  const socket = await connectHost(app, { challenge: 'c'.repeat(43), hostId, organizationId, privateKey: machinePrivateKey })
  const submit = async (receiptResult: LocalInferenceResult) => {
    const receipt: LocalInferenceAttemptResultReceipt = { attemptId, dispatchFence: 1, result: receiptResult }
    return socket.request('result', receipt)
  }
  return { attempt, notified, submit }
}

test('a late result is rejected and cannot resurrect the attempt', async (t) => {
  const state = await makeApp(t, new Date(Date.now() - 1_000))
  const response = await state.submit(result('too late'))
  assert.equal(response.type, 'error')
  assert.equal(response.code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(state.attempt.state, 'expired')
})

test('a result for a different model digest is rejected', async (t) => {
  const state = await makeApp(t, new Date(Date.now() + 60_000))
  const response = await state.submit(result('wrong model', 'b'.repeat(64)))
  assert.equal(response.code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(state.attempt.state, 'failed')
})

test('a receipt is sealed and announced in its transaction; an exact replay is acknowledged', async (t) => {
  const state = await makeApp(t, new Date(Date.now() + 60_000))
  const first = await state.submit(result('stable answer'))
  const replay = await state.submit(result('stable answer'))
  assert.equal(first.type, 'response')
  assert.equal(replay.type, 'response')
  assert.equal(state.attempt.state, 'completed')
  assert.equal(state.notified.length, 1)
  assert.deepEqual(JSON.parse(state.notified[0]!), { attemptId, hostId, resourceId: null, event: 'result' })
})

test('a conflicting terminal receipt replay is rejected', async (t) => {
  const state = await makeApp(t, new Date(Date.now() + 60_000))
  const first = await state.submit(result('first answer'))
  const conflict = await state.submit(result('changed answer'))
  assert.equal(first.type, 'response')
  assert.equal(conflict.code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(state.attempt.state, 'completed')
})
