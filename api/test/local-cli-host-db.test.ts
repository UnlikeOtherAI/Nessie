import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  createPgListener, LOCAL_CLI_RECONNECTED_BEFORE_PICKUP, LOCAL_INFERENCE_WAKE_CHANNEL,
  parseLocalInferenceWake, sealLocalInferenceAttempt,
} from '@nessie/runtime'

import { LocalInferenceHostListViewSchema } from '../src/contracts/local-inference.js'
import {
  authorizeLocalInferenceDaemon, executorLocalInferenceDaemonStillAuthorized,
} from '../src/services/local-inference-daemon-auth.js'
import { pollLocalInferenceAttempt } from '../src/services/local-inference-attempt-poll.js'
import { KEY_RING, machineKeys } from './local-inference-socket-harness.js'
import { codexModel, seedCliWorld } from './local-cli-host.fixture.js'

/**
 * Claude Code and Codex on a paired computer register through their own signed
 * route and then speak the unchanged host protocol
 * (executor docs/local-cli-engines.md §1; docs/standards/local-cli-engines.md).
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the computer offers, re-offers and withdraws an engine, and Nessie keeps one host for it', async t => {
  const w = await seedCliWorld(t)
  const offered = await w.register({})
  assert.equal(offered.statusCode, 200, offered.body)
  const host = offered.json().data as { connectionEpoch: string; hostId: string; organizationId: string }
  assert.deepEqual(Object.keys(host).sort(), ['connectionEpoch', 'hostId', 'organizationId'])
  assert.equal(host.organizationId, w.organizationId)
  const row = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([row.role, row.cliEngine, row.cliProfileId, row.custodianUserId, row.transport, row.publicKey],
    ['local_cli', 'codex', null, w.ownerId, 'executor', null])

  const again = await w.register({})
  assert.deepEqual(again.json().data, host, 'a re-offer is the same host and epoch')

  // Another engine, and another account of the same engine, are hosts of their own.
  const claude = (await w.register({ engine: 'claude-code' })).json().data.hostId
  const account = randomUUID()
  const added = (await w.register({ profileId: account })).json().data.hostId
  assert.equal(new Set([host.hostId, claude, added]).size, 3)

  for (const reason of ['switched_off', 'signed_out', 'not_installed'] as const) {
    const withdrawn = await w.register({ available: false, reason })
    assert.equal(withdrawn.statusCode, 200, withdrawn.body)
    assert.deepEqual(withdrawn.json().data, { withdrawn: true })
    const after = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
    assert.equal(after.cliWithdrawnReason, reason)
    assert.notEqual(after.cliWithdrawnAt, null)
    // Only the first withdrawal advances the epoch; repeating it keeps the old socket refused.
    assert.equal(after.connectionEpoch, row.connectionEpoch + 1)
    assert.equal(after.lastSeenAt, null)
  }
  const back = await w.register({})
  assert.equal(back.statusCode, 200, back.body)
  assert.deepEqual(back.json().data, { ...host, connectionEpoch: String(row.connectionEpoch + 1) })
  const cleared = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([cleared.cliWithdrawnReason, cleared.cliWithdrawnAt], [null, null])

  // Withdrawing an engine Nessie never had answers the same and creates nothing.
  const unknown = await w.register({ available: false, reason: 'not_installed', profileId: randomUUID() })
  assert.deepEqual(unknown.json().data, { withdrawn: true })
  assert.equal(await w.prisma.localInferenceHost.count({ where: { executorId: w.executor.id } }), 3)
})

dbTest('a revoked or drifted engine stays unavailable, and a bad proof is refused, never answered 404', async t => {
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  const reasonless = await w.register({ available: false })
  assert.equal(reasonless.statusCode, 400, 'a withdrawal names its reason')

  const forged = await w.register({ tamper: true })
  assert.equal(forged.statusCode, 401, forged.body)
  const stale = await w.register({ epoch: '6' })
  assert.equal(stale.statusCode, 409, stale.body)
  const old = await w.register({ observedAt: new Date(Date.now() - 60 * 60_000).toISOString() })
  assert.equal(old.statusCode, 409, old.body)

  await w.prisma.localInferenceHost.update({ where: { id: hostId }, data: { revokedAt: new Date() } })
  const revoked = await w.register({})
  assert.equal(revoked.statusCode, 409, revoked.body)
  assert.equal(revoked.json().error.code, 'LOCAL_HOST_UNAVAILABLE')
  assert.deepEqual((await w.register({ available: false, reason: 'switched_off' })).json().data, { withdrawn: true })
  const still = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
  assert.notEqual(still.revokedAt, null)
  assert.equal(still.cliWithdrawnReason, null, 'a revoked host is not touched by a withdrawal')

  // A host record in another organisation is never reached through this executor.
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { revokedAt: null, organizationId: w.otherOrganizationId } })
  const foreign = await w.register({})
  assert.equal(foreign.statusCode, 409, foreign.body)
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { organizationId: w.organizationId, custodianUserId: w.teammateId } })
  assert.equal((await w.register({})).statusCode, 409, 'custody cannot drift to another person')
})

dbTest('a CLI host authenticates with its executor key until it is withdrawn', async t => {
  const w = await seedCliWorld(t)
  const host = (await w.register({})).json().data as { connectionEpoch: string; hostId: string }
  const envelope = { hostId: host.hostId, organizationId: w.organizationId, connectionEpoch: host.connectionEpoch,
    executorConnectionEpoch: '7' }
  const authorized = await authorizeLocalInferenceDaemon(w.prisma, envelope)
  assert.ok(authorized, 'a local_cli host is a host')
  assert.equal(authorized.executorConnectionEpoch, '7')
  assert.equal(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, executorConnectionEpoch: '6' }), null)
  assert.equal(await w.prisma.$transaction(tx => executorLocalInferenceDaemonStillAuthorized(tx, authorized)), true)

  await w.register({ available: false, reason: 'signed_out' })
  // The socket opened before the withdrawal takes no more work; its receipts still settle.
  assert.equal(await w.prisma.$transaction(tx => executorLocalInferenceDaemonStillAuthorized(tx, authorized)), false)
  assert.equal(await w.prisma.$transaction(tx =>
    executorLocalInferenceDaemonStillAuthorized(tx, authorized, 'result')), true)
  const next = String(Number(host.connectionEpoch) + 1)
  assert.equal(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, connectionEpoch: next }), null,
    'a withdrawn engine opens no socket')
  await w.register({})
  assert.ok(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, connectionEpoch: next }))
})

dbTest('the owner\'s host list names the engine and why it is not offered', async t => {
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { inventory: [codexModel()], inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  const list = async () => {
    const response = await w.app.inject({ method: 'GET', url: '/api/v1/inference/local/hosts' })
    assert.equal(response.statusCode, 200, response.body)
    return LocalInferenceHostListViewSchema.parse({ ...response.json().data, meta: response.json().meta }).hosts
  }
  const [online] = await list()
  assert.equal(online?.role, 'local_cli')
  assert.deepEqual(online?.cli, { engine: 'codex', profileId: null, withdrawnReason: null })
  assert.deepEqual(online?.models.map(model => [model.name, model.cliEngineState]), [['cli:codex', 'ready']])
  assert.equal(online?.availability, 'online')

  await w.register({ available: false, reason: 'switched_off' })
  const [off] = await list()
  assert.equal(off?.cli?.withdrawnReason, 'switched_off')
  assert.equal(off?.availability, 'offline')

  w.actor.userId = w.teammateId
  assert.deepEqual(await list(), [], 'a host is listed to its owner only')
})

dbTest('a reconnect fences unissued CLI prompts before admission and leaves earlier claims alone', async t => {
  const w = await seedCliWorld(t)
  const { prisma, organizationId, ownerId, project, team } = w
  const offered = await w.register({})
  assert.equal(offered.statusCode, 200, offered.body)
  const hostId = offered.json().data.hostId as string
  const publicKey = machineKeys().publicKey
  const resource = await prisma.localInferenceResource.create({ data: {
    organizationId, custodianUserId: ownerId, capacity: 4,
    publicKey, publicKeyFingerprint: createHash('sha256').update(publicKey).digest('hex') } })
  w.uoa.cleanup = async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { hostId } })
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: resource.id } })
    await prisma.localInferenceHost.update({ where: { id: hostId }, data: { inferenceResourceId: null } })
    await prisma.localInferenceResource.delete({ where: { id: resource.id } })
  }
  const { connectionEpoch: original } = await prisma.localInferenceHost.update({ where: { id: hostId },
    data: { inferenceResourceId: resource.id } })
  const channel = await prisma.channel.create({ data: { label: 'CLI', slug: 'cli', organizationId,
    projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'CLI', ownerUserId: ownerId,
    organizationId, projectId: project.id, teamId: team.id } })
  const queue = async (hostEpoch: number, createdAt: Date) => {
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    const id = randomUUID()
    return prisma.localInferenceAttempt.create({ data: {
      id, hostEpoch, hostId, createdAt, organizationId, runId: run.id, runFence: randomUUID(),
      invocationId: randomUUID(), bindingId: randomUUID(), deadlineAt: new Date(Date.now() + 300_000),
      modelDigest: 'a'.repeat(64), requestDigest: 'b'.repeat(64),
      encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(KEY_RING, { attemptId: id, hostEpoch })),
    } })
  }
  const poll = (connectionEpoch: number, requestId: string) => prisma.$transaction(tx =>
    pollLocalInferenceAttempt(tx, { hostId, requestId, connectionEpoch, encryptionKeyRing: KEY_RING }))
  const old = await queue(original, new Date(Date.now() - 5_000))
  const listener = createPgListener(process.env.DATABASE_URL!)
  t.after(() => listener.close())
  let received!: () => void
  const notice = new Promise<void>(resolve => { received = resolve })
  const connected = new Promise<void>(resolve => {
    listener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, payload => {
      const wake = parseLocalInferenceWake(payload)
      if (wake?.attemptId === old.id && wake.hostId === hostId && wake.event === 'cancelled') received()
    }, { onReconnect: resolve })
  })
  const within = async (pending: Promise<void>) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([pending, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The PostgreSQL wake did not arrive')), 10_000)
      })])
    } finally { clearTimeout(timer) }
  }
  await within(connected)
  const current = original + 1
  const fresh = await queue(current, new Date())
  await prisma.localInferenceHost.update({ where: { id: hostId }, data: { connectionEpoch: current } })
  assert.equal(await poll(original, randomUUID()), null, 'a superseded socket cannot claim or fence')
  const get = (id: string) => prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id } })
  assert.equal((await get(old.id)).state, 'queued')
  const id = randomUUID()
  const claimed = await poll(current, id)
  assert.deepEqual(claimed?.request, { attemptId: fresh.id, hostEpoch: current })
  await within(notice)
  const ended = await get(old.id)
  assert.ok(ended.terminalAt)
  assert.deepEqual([ended.state, ended.failureReason, ended.resourceAdmissionId, ended.leasedAt, ended.pollRequestId],
    ['failed', LOCAL_CLI_RECONNECTED_BEFORE_PICKUP, null, null, null])
  assert.deepEqual(ended.encryptedRequest, old.encryptedRequest)
  assert.deepEqual(await poll(current, id), claimed, 'lost replies replay only to this connection')
  const other = await queue(current, new Date())
  const leasedId = randomUUID()
  assert.ok(await poll(current, leasedId))
  const leased = await get(other.id)
  assert.equal(leased.state, 'leased')
  const done = await queue(current, new Date())
  const completedId = randomUUID()
  assert.ok(await poll(current, completedId))
  const completed = await prisma.localInferenceAttempt.update({ where: { id: done.id },
    data: { state: 'completed', acceptedAt: new Date(), terminalAt: new Date(), resultDigest: 'c'.repeat(64),
      encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(KEY_RING, { attemptId: done.id })) } })
  const live = await prisma.localInferenceAttempt.update({ where: { id: fresh.id },
    data: { state: 'accepted', acceptedAt: new Date() } })
  await prisma.localInferenceHost.update({ where: { id: hostId }, data: { connectionEpoch: current + 1 } })
  assert.equal(await poll(current + 1, id), null)
  assert.equal(await poll(current + 1, leasedId), null)
  assert.equal(await poll(current + 1, completedId), null)
  assert.equal(await poll(current + 1, randomUUID()), null)
  assert.deepEqual(await get(other.id), leased)
  assert.deepEqual(await get(done.id), completed)
  assert.deepEqual(await get(fresh.id), live)
  assert.deepEqual(await get(old.id), ended)
  assert.equal(await prisma.inferenceResourceAdmission.count({ where: { resourceId: resource.id } }), 3)
  const waiting = await queue(current + 1, new Date())
  const withdraw = await w.register({ available: false, reason: 'signed_out' })
  assert.equal(withdraw.statusCode, 200)
  const host = await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
  assert.ok(host.cliWithdrawnAt)
  assert.equal(await poll(host.connectionEpoch, randomUUID()), null)
  assert.deepEqual(await get(waiting.id), waiting)
})
