import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type RunStatus } from '@prisma/client'
import Fastify from 'fastify'
import { sealLocalInferenceAttempt } from '@nessie/runtime'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import type { LocalInferenceResult } from '@nessie/schemas'
import { registerLocalInferenceAttemptRoutes } from '../src/routes/local-inference-attempt-routes.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const second = new PrismaClient()
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
  // Local-mode identities only; no UOA membership is manufactured.
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@lifecycle-fixture.test`, displayName: 'Lifecycle' } })
  const org = await prisma.organization.create({ data: { name: `local-lifecycle-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Lifecycle', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Lifecycle', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'Lifecycle', slug: 'lifecycle', organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const agent = await prisma.agent.create({ data: { name: 'Lifecycle', organizationId: org.id, ownerUserId: user.id,
    projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
  const resource = await prisma.localInferenceResource.create({ data: {
    organizationId: org.id, custodianUserId: user.id, publicKey,
    publicKeyFingerprint: createHash('sha256').update(publicKey).digest('hex'),
  } })
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId: org.id, custodianUserId: user.id, displayLabel: 'Lifecycle', transport: 'desktop',
    publicKey, publicKeyFingerprint: resource.publicKeyFingerprint, inferenceResourceId: resource.id,
  } })
  const attemptId = randomUUID()
  const request = {
    attemptId, bindingId: randomUUID(), bindingRevision: 1, deadlineAt: new Date(Date.now() + 300_000).toISOString(),
    hostEpoch: 1, hostId: host.id, invocationId: randomUUID(), modelDigest: 'a'.repeat(64), modelName: 'fixture:local',
    numCtx: 8192, protocolVersion: 1, runFence: randomUUID(), runId: run.id,
    messages: [{ role: 'user', content: 'Teď odpověz CURRENT_Ω, pls.' }], tools: [],
  }
  await prisma.localInferenceAttempt.create({ data: {
    id: attemptId, bindingId: request.bindingId, deadlineAt: new Date(request.deadlineAt), hostEpoch: 1, hostId: host.id,
    invocationId: request.invocationId, modelDigest: request.modelDigest, organizationId: org.id,
    requestDigest: 'b'.repeat(64), runFence: request.runFence, runId: run.id,
    encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(keyRing, request)),
  } })
  const app = Fastify()
  registerLocalInferenceAttemptRoutes(app, { prisma, encryptionKeyRing: keyRing } as never)
  t.after(async () => {
    await app.close()
    await prisma.localInferenceFrame.deleteMany({ where: { attemptId } })
    await prisma.localInferenceAttempt.deleteMany({ where: { id: attemptId } })
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: resource.id } })
    await prisma.localInferenceHost.delete({ where: { id: host.id } })
    await prisma.localInferenceResource.delete({ where: { id: resource.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await Promise.all([prisma.$disconnect(), second.$disconnect()])
  })
  const sequences = new Map<string, number>()
  const send = (lane: 'poll' | 'control' | 'frame' | 'result', body: unknown) => {
    const purpose = lane === 'frame' ? 'frames' : lane
    const sequence = (sequences.get(purpose) ?? 0) + 1
    sequences.set(purpose, sequence)
    return app.inject({ method: 'POST', url: `/api/local-inference/daemon/attempts/${lane}`, payload: {
      [lane === 'result' ? 'receipt' : lane]: body,
      envelope: signLocalInferenceEnvelope({ body, machinePrivateKey: privateKey, header: {
        connectionEpoch: '1', hostId: host.id, organizationId: org.id, protocolVersion: 1,
        purpose, sentAt: new Date().toISOString(), sequence,
      } }),
    } })
  }
  const requestId = randomUUID()
  return { prisma, second, run, request, resource,
    poll: () => send('poll', { requestId }),
    control: () => send('control', { attemptId, dispatchFence: 1 }),
    frame: () => send('frame', { attemptId, dispatchFence: 1, sequence: 1,
      data: Buffer.from(JSON.stringify({ type: 'output_text.delta', text: 'late' })).toString('base64url') }),
    result: (value: LocalInferenceResult, dispatchFence = 1) => send('result', { attemptId, dispatchFence, result: value }),
    attempt: () => prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attemptId } }),
  }
}

const result = (): LocalInferenceResult => ({
  capability: { discoveredAt: new Date().toISOString(), model: 'fixture:local', provider: 'local_device', source: 'live',
    structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false, supportsModelDiscovery: true,
    supportsStreaming: true, supportsVision: false, systemPromptMode: 'native', toolCallingMode: 'disabled',
    toolResultMode: 'native-tool-message', usageReporting: { inputTokens: true, outputTokens: true,
      cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
      providerReportedCost: false } },
  content: 'CURRENT_Ω', finishReason: 'stop', modelDigest: 'a'.repeat(64), remoteHost: null, remoteModel: null,
  toolCalls: [], usage: { inputTokens: 2, outputTokens: 3 },
})

for (const status of ['failed', 'cancelled', 'completed', 'waiting_approval', 'waiting_input'] satisfies RunStatus[]) {
  databaseTest(`a ${status} run cannot start queued local inference before its five-minute deadline`, async (t) => {
    const f = await fixture(t)
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status } })
    assert.equal((await f.poll()).json().data.attempt, null)
    assert.equal((await f.attempt()).acceptedAt, null)
    assert.equal(await f.prisma.inferenceResourceAdmission.count({ where: { resourceId: f.resource.id } }), 0)
  })
}

databaseTest('terminal run commit serializes with poll on two independent Prisma clients', async (t) => {
  const f = await fixture(t)
  let release!: () => void
  let locked!: () => void
  let writerPid = 0
  const releaseCommit = new Promise<void>(resolve => { release = resolve })
  const runLocked = new Promise<void>(resolve => { locked = resolve })
  const terminal = f.second.$transaction(async tx => {
    writerPid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    await tx.run.update({ where: { id: f.run.id }, data: { status: 'failed' } })
    locked()
    await releaseCommit
  })
  await runLocked
  let settled = false
  const poll = f.poll().then(response => { settled = true; return response })
  let blocked = false
  try {
    for (let check = 0; check < 250 && !settled; check += 1) {
      blocked = (await f.prisma.$queryRaw<{ blocked: boolean }[]>`
        SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE ${writerPid} = ANY(pg_blocking_pids(pid))) AS blocked
      `)[0]!.blocked
      if (blocked) break
      await delay(10)
    }
  } finally { release() }
  await terminal
  assert.equal(blocked, true, 'poll waits for the owning run status transaction before admitting a request')
  assert.equal((await poll).json().data.attempt, null)
  assert.equal(await f.prisma.inferenceResourceAdmission.count({ where: { resourceId: f.resource.id } }), 0)
})

databaseTest('a leased request cannot be accepted after run failure, including exact poll replay', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.poll()).json().data.dispatchFence, 1)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'failed' } })
  assert.equal((await f.poll()).json().data.dispatchFence, null)
  assert.equal((await f.control()).json().data.state, 'fenced')
  assert.equal((await f.attempt()).acceptedAt, null)
  assert.equal((await f.prisma.inferenceResourceAdmission.findFirstOrThrow({
    where: { resourceId: f.resource.id },
  })).state, 'running', 'server fencing does not claim physical termination')
})

databaseTest('cancellation stops accepted control, frames and new results without freeing physical capacity', async (t) => {
  const f = await fixture(t)
  await f.poll()
  assert.equal((await f.control()).json().data.state, 'active')
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
  assert.equal((await f.control()).json().data.state, 'cancelled')
  assert.equal((await f.frame()).statusCode, 409)
  assert.equal((await f.result(result())).statusCode, 409)
  assert.equal((await f.attempt()).state, 'cancelled')
  assert.equal((await f.prisma.inferenceResourceAdmission.findFirstOrThrow({
    where: { resourceId: f.resource.id },
  })).state, 'running')
})

databaseTest('an expired delivery lease cannot be replayed for invocation or accepted late', async (t) => {
  const f = await fixture(t)
  await f.poll()
  await f.prisma.localInferenceAttempt.update({ where: { id: f.request.attemptId },
    data: { leaseExpiresAt: new Date(Date.now() - 1000) } })
  assert.equal((await f.poll()).json().data.dispatchFence, null)
  assert.equal((await f.control()).json().data.state, 'expired')
  assert.equal((await f.attempt()).acceptedAt, null)
})

databaseTest('an exact completed receipt survives terminal run and deadline while its dispatch fence remains exact', async (t) => {
  const f = await fixture(t)
  await f.poll()
  await f.control()
  const value = result()
  assert.equal((await f.result(value)).statusCode, 200)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  await f.prisma.localInferenceAttempt.update({ where: { id: f.request.attemptId },
    data: { deadlineAt: new Date(Date.now() - 1000) } })
  assert.equal((await f.result(value)).statusCode, 200)
  assert.equal((await f.result(value, 2)).statusCode, 409)
  assert.equal((await f.poll()).json().data.dispatchFence, null)
  assert.equal((await f.attempt()).state, 'completed')
})
