import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type RunStatus } from '@prisma/client'
import { createPgListener, notifyLocalInferenceAttempt, sealLocalInferenceAttempt } from '@nessie/runtime'
import type { LocalInferenceResult } from '@nessie/schemas'

import { announceLocalInferenceRunCancelled } from '../src/services/local-inference-attempt-cancel.js'
import { connectHost, socketApp } from './local-inference-socket-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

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
    id: attemptId, bindingId: request.bindingId, deadlineAt: new Date(request.deadlineAt), hostEpoch: 1,
    hostId: host.id,
    invocationId: request.invocationId, modelDigest: request.modelDigest, organizationId: org.id,
    requestDigest: 'b'.repeat(64), runFence: request.runFence, runId: run.id,
    encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt({ activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }, request)),
  } })
  const siblingKeys = generateKeyPairSync('ed25519')
  const siblingPublicKey = siblingKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const siblingKey = siblingKeys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
  const sibling = await prisma.localInferenceHost.create({ data: {
    organizationId: org.id, custodianUserId: user.id, displayLabel: 'Sibling', transport: 'desktop',
    publicKey: siblingPublicKey, publicKeyFingerprint: createHash('sha256').update(siblingPublicKey).digest('hex'),
    inferenceResourceId: resource.id,
  } })
  const listener = createPgListener(process.env.DATABASE_URL!)
  const { app } = await socketApp(t, { prisma, listener })
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { hostId: { in: [host.id, sibling.id] } } })
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: resource.id } })
    await prisma.localInferenceChallenge.deleteMany({ where: { hostId: { in: [host.id, sibling.id] } } })
    await prisma.localInferenceHost.deleteMany({ where: { id: { in: [host.id, sibling.id] } } })
    await prisma.localInferenceResource.delete({ where: { id: resource.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await Promise.all([prisma.$disconnect(), second.$disconnect()])
  })
  const connect = async (hostId: string, key: string, targetApp = app) => {
    const { connectionEpoch } = await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
    const challenge = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '')
    await prisma.localInferenceChallenge.create({ data: {
      connectionEpoch, digest: createHash('sha256').update(challenge).digest('hex'), expiresAt: new Date(Date.now() + 60_000),
      hostId, organizationId: org.id, purpose: 'daemon', subjectDigest: 'fixture',
    } })
    return connectHost(targetApp, { challenge, hostId, connectionEpoch: String(connectionEpoch),
      organizationId: org.id, privateKey: key })
  }
  const socket = await connect(host.id, privateKey)
  const requestId = randomUUID()
  const frame = () => socket.send(socket.frameMessage({ attemptId, dispatchFence: 1, final: false, sequence: 1,
    data: Buffer.from(JSON.stringify({ type: 'output_text.delta', text: 'late' })).toString('base64url') }))
  return { prisma, second, run, request, resource, host, sibling, siblingKey, privateKey, socket, connect, frame,
    poll: () => socket.request('claim', { requestId }),
    control: () => socket.request('accept', { attemptId, dispatchFence: 1 }),
    result: (value: LocalInferenceResult, dispatchFence = 1) => socket.request('result', { attemptId, dispatchFence, result: value }),
    attempt: () => prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attemptId } }),
  }
}

for (const change of ['replacement', 'revocation'] as const) {
  databaseTest(`a retained socket cannot renew, receive or accept work after host ${change} on another replica`, async t => {
    const f = await fixture(t)
    await f.poll()
    assert.equal(((await f.control()).data as { state: string }).state, 'active')
    const lease = (await f.attempt()).leaseExpiresAt
    const replica = await socketApp(t, { prisma: f.second })
    await f.second.localInferenceHost.update({ where: { id: f.host.id }, data: change === 'replacement'
      ? { connectionEpoch: { increment: 1 } } : { revokedAt: new Date() } })
    if (change === 'replacement') {
      const replacement = await f.connect(f.host.id, f.privateKey, replica.app)
      assert.equal(((await replacement.request('claim', { requestId: randomUUID() })).data as { attempt: unknown }).attempt,
        null, 'new host epoch cannot acquire an earlier epoch attempt')
    }
    // The old client never sends a heartbeat. A pong alone must not retain its lease.
    f.socket.socket.pong()
    const stop = await f.socket.box.next(message => message.type === 'control')
    assert.equal(stop.state, 'fenced')
    assert.deepEqual((await f.attempt()).leaseExpiresAt, lease)
    assert.equal(((await f.poll()).data as { attempt: unknown }).attempt, null)
    assert.equal(((await f.control()).data as { state: string }).state, 'fenced')
    f.frame()
    // A following response drains the frame lane's refusal without a timing assertion.
    await f.poll()
    assert.equal((await f.attempt()).firstFrameAt, null)
    assert.equal((await f.prisma.inferenceResourceAdmission.findFirstOrThrow({
      where: { resourceId: f.resource.id },
    })).state, 'running', 'fencing alone never proves that the physical process stopped')
  })
}

for (const fence of ['paused', 'cancelled', 'lease_expired'] as const) {
  databaseTest(`a ${fence} poll replay returns only settlement identity without opening ciphertext`, async t => {
    const f = await fixture(t)
    const original = (await f.poll()).data as { admission: unknown }
    await f.prisma.localInferenceAttempt.update({ where: { id: f.request.attemptId }, data: {
      encryptedRequest: new Uint8Array([0]),
      ...(fence === 'lease_expired' ? { leaseExpiresAt: new Date(Date.now() - 1000) } : {}),
    } })
    if (fence === 'paused') await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
      data: { pausedAt: new Date() } })
    if (fence === 'cancelled') await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'cancelled' } })
    assert.deepEqual((await f.poll()).data, {
      admission: original.admission, attempt: { attemptId: f.request.attemptId }, dispatchFence: null,
    })
    assert.equal((await f.prisma.inferenceResourceAdmission.findFirstOrThrow({
      where: { resourceId: f.resource.id },
    })).state, 'running')
  })
}

databaseTest('a pong cannot renew a replacement dispatch fence on the same host epoch', async t => {
  const f = await fixture(t)
  await f.poll()
  await f.control()
  const lease = (await f.attempt()).leaseExpiresAt
  await f.second.localInferenceAttempt.update({ where: { id: f.request.attemptId },
    data: { dispatchFence: { increment: 1 } } })
  f.socket.socket.pong()
  assert.equal((await f.socket.box.next(message => message.type === 'control')).state, 'fenced')
  assert.deepEqual((await f.attempt()).leaseExpiresAt, lease)
})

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
    assert.equal(((await f.poll()).data as { attempt: unknown }).attempt, null)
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
  assert.equal(((await poll).data as { attempt: unknown }).attempt, null)
  assert.equal(await f.prisma.inferenceResourceAdmission.count({ where: { resourceId: f.resource.id } }), 0)
})

databaseTest('a leased request cannot be accepted after run failure, including exact poll replay', async (t) => {
  const f = await fixture(t)
  assert.equal(((await f.poll()).data as { dispatchFence: unknown }).dispatchFence, 1)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'failed' } })
  assert.equal(((await f.poll()).data as { dispatchFence: unknown }).dispatchFence, null)
  assert.equal(((await f.control()).data as { state: string }).state, 'fenced')
  assert.equal((await f.attempt()).acceptedAt, null)
  assert.equal((await f.prisma.inferenceResourceAdmission.findFirstOrThrow({
    where: { resourceId: f.resource.id },
  })).state, 'running', 'server fencing does not claim physical termination')
})

databaseTest('cancellation stops accepted control, frames and new results without freeing physical capacity', async (t) => {
  const f = await fixture(t)
  await f.poll()
  assert.equal(((await f.control()).data as { state: string }).state, 'active')
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
  assert.equal(((await f.control()).data as { state: string }).state, 'cancelled')
  f.frame()
  const stop = await f.socket.box.next((message) => message.type === 'control')
  assert.equal(stop.state, 'fenced', 'A frame for an attempt that is no longer live is dropped and the host told.')
    assert.equal((await f.result(result())).code, 'LOCAL_ATTEMPT_FENCED')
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
  assert.equal(((await f.poll()).data as { dispatchFence: unknown }).dispatchFence, null)
  assert.equal(((await f.control()).data as { state: string }).state, 'expired')
  assert.equal((await f.attempt()).acceptedAt, null)
})

databaseTest('an exact completed receipt survives terminal run and deadline while its dispatch fence remains exact', async (t) => {
  const f = await fixture(t)
  await f.poll()
  await f.control()
  const value = result()
  assert.equal((await f.result(value)).type, 'response')
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  await f.prisma.localInferenceAttempt.update({ where: { id: f.request.attemptId },
    data: { deadlineAt: new Date(Date.now() - 1000) } })
  assert.equal((await f.result(value)).type, 'response')
  assert.equal((await f.result(value, 2)).code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(((await f.poll()).data as { dispatchFence: unknown }).dispatchFence, null)
  assert.equal((await f.attempt()).state, 'completed')
})

databaseTest('a queued attempt reaches its host and its sibling within 100 ms; only the stamp of the lease follows', async (t) => {
  const f = await fixture(t)
  const sibling = await f.connect(f.sibling.id, f.siblingKey)
  await delay(200) // the LISTEN connection is established on the first subscription
  const notifiedAt = Date.now()
  await f.prisma.$transaction((tx) => notifyLocalInferenceAttempt(tx, {
    attemptId: f.request.attemptId, event: 'queued', hostId: f.host.id,
  }))
  const own = await f.socket.box.next((message) => message.type === 'attempt_available')
  const heard = await sibling.box.next((message) => message.type === 'attempt_available')
  assert.ok(Number(own.at) - notifiedAt < 100, `host heard after ${Number(own.at) - notifiedAt} ms`)
  assert.ok(Number(heard.at) - notifiedAt < 100, `sibling heard after ${Number(heard.at) - notifiedAt} ms`)
  assert.equal(own.hostId, f.host.id)
  assert.equal(heard.hostId, f.host.id, 'The sibling learns the work is not its own.')
  assert.equal(((await f.poll()).data as { dispatchFence: unknown }).dispatchFence, 1)
  assert.ok((await f.attempt()).leasedAt, 'The lease is stamped for stage timing.')
})

databaseTest('a run cancel is pushed to the host holding its attempt as control', async (t) => {
  const f = await fixture(t)
  await delay(200)
  await f.poll()
  await f.control()
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
  const announcedAt = Date.now()
  await announceLocalInferenceRunCancelled(f.prisma, f.run.id)
  const control = await f.socket.box.next((message) => message.type === 'control')
  assert.deepEqual({ attemptId: control.attemptId, state: control.state }, { attemptId: f.request.attemptId, state: 'cancelled' })
  assert.ok(Number(control.at) - announcedAt < 100)
})
