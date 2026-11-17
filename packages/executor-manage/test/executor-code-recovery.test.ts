import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type ExecutorStatus } from '@prisma/client'
import { ExecutorPairingPollRequestSchema, ExecutorPairingStartRequestSchema } from '@nessie/schemas'

import {
  decideExecutorCodePairing, pollExecutorCodePairing, readExecutorPairingConnection, type PairingNames,
} from '../src/executor-code-confirmation.js'
import { EXECUTOR_PAIRING_CODE_RETENTION_MS, sweepExecutorPairingCodes } from '../src/executor-code-expiry.js'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'
import { pairingDigest } from '../src/executor-code-proof.js'
import { startExecutorCodePairing } from '../src/executor-code-pairing.js'
import { executorSessionPairingSource } from '../src/executor-session-pairing-source.js'
import { ExecutorError } from '../src/executor-errors.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const noAudit = async () => {}
const machine = () => {
  const keys = generateKeyPairSync('ed25519')
  return { key: keys.privateKey,
    publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') }
}
const signature = (key: KeyObject, domain: string, payload: unknown): string =>
  sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url')
const poll = (pairingId: string, device: ReturnType<typeof machine>, key: KeyObject = device.key) => {
  const payload = { pairingId, timestamp: new Date().toISOString(), machinePublicKey: device.publicKey }
  return ExecutorPairingPollRequestSchema.parse({ ...payload,
    signature: signature(key, 'nessie.executor.pairing.poll.v1', payload) })
}

const start = (requestId: string, device: ReturnType<typeof machine>) => {
  const descriptor = { protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 }, supervisor: 'service',
    sandboxBackend: 'none', operationKeys: ['file.list'], localPolicyDigest: pairingDigest('test policy'),
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 1 } }
  const payload = { requestId, timestamp: new Date().toISOString(), machineName: 'Still pairing',
    machinePublicKey: device.publicKey,
    descriptor: { descriptor, signature: signature(device.key, 'nessie.executor.descriptor.v1', descriptor) } }
  return ExecutorPairingStartRequestSchema.parse({ ...payload,
    signature: signature(device.key, 'nessie.executor.pairing.start.v1', payload) })
}

const fixture = async (status?: ExecutorStatus) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const device = machine()
  const fingerprint = pairingDigest(device.publicKey)
  const pairingId = randomUUID()
  const expiresAt = new Date(Date.now() - EXECUTOR_PAIRING_CODE_RETENTION_MS - 60_000)
  const extraCodeIds: string[] = []
  await prisma.organization.create({ data: { id: organizationId, name: 'Pairing recovery test' } })
  await prisma.user.create({ data: { id: userId, displayName: 'Pairing owner', email: `${userId}@example.test` } })
  const executor = status ? await prisma.executor.create({ data: { organizationId,
    pairingOwnerUserId: userId, pairingTeamId: 'exact-team', label: 'Exact computer', status,
    scopeKind: 'private', profiles: ['workspace_sandbox'], machinePublicKey: device.publicKey,
    machineKeyFingerprint: fingerprint } }) : null
  await prisma.executorPairingCode.create({ data: { id: pairingId, machineName: 'Exact computer',
    codeVerifier: randomUUID(), requestDigest: randomUUID(), machinePublicKey: device.publicKey, fingerprint,
    descriptor: {}, expiresAt, ...(executor ? { executorId: executor.id, claimedAt: expiresAt,
      confirmedAt: status === 'pending_pairing' ? null : expiresAt, claimDigest: pairingDigest(pairingId) } : {}) } })
  const names: PairingNames = async current => {
    assert.equal(current.id, executor?.id, 'recovery must never select another registration')
    return { organization: { id: organizationId, name: 'Live organisation' },
      team: { id: current.pairingTeamId!, name: 'Live team' } }
  }
  const sweep = async () => {
    await sweepExecutorPairingCodes(prisma, async () => {})
    const retained = status !== undefined && status !== 'pending_pairing'
    assert.equal(await prisma.executorPairingCode.count({ where: { id: pairingId } }), retained ? 1 : 0)
    // Older releases deleted accepted receipts. Reproduce that historical loss only in this fixture.
    if (retained) await prisma.executorPairingCode.delete({ where: { id: pairingId } })
  }
  const cleanup = async () => {
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: [pairingId, ...extraCodeIds] } } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
  return { prisma, organizationId, userId, device, fingerprint, pairingId, executor, names, sweep,
    extraCodeIds, cleanup }
}

dbTest('signed polling recovers an unclaimed attempt after the real retention sweep without creating an executor', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  await s.sweep()
  const outcome = await pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), s.names)
  assert.equal(outcome.status, 'expired')
  assert.equal(outcome.fingerprint, s.fingerprint)
  assert.equal(outcome.claim, undefined)
  assert.equal(await s.prisma.executor.count({ where: { organizationId: s.organizationId } }), 0)
  assert.equal(await s.prisma.executorPairingCode.count({ where: { id: s.pairingId } }), 0)
})

dbTest('signed polling recovers a missing legacy receipt without changing either registration or recreating authority', async t => {
  const s = await fixture('offline')
  t.after(s.cleanup)
  const unrelated = machine()
  const sibling = await s.prisma.executor.create({ data: { organizationId: s.organizationId,
    pairingOwnerUserId: s.userId, pairingTeamId: 'another-team', label: 'Other team computer',
    status: 'online', scopeKind: 'private', profiles: ['workspace_sandbox'],
    machinePublicKey: unrelated.publicKey, machineKeyFingerprint: pairingDigest(unrelated.publicKey) } })
  await s.sweep()
  const original = await s.prisma.executor.findUniqueOrThrow({ where: { id: s.executor!.id } })
  const outcome = await pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), s.names)
  assert.equal(outcome.status, 'confirmed')
  assert.equal(outcome.claim?.executorId, original.id)
  assert.equal(outcome.claim?.organization.name, 'Live organisation')
  assert.deepEqual(outcome.claim?.team, { id: 'exact-team', name: 'Live team' })
  assert.deepEqual(await s.prisma.executor.findUniqueOrThrow({ where: { id: original.id } }), original)
  assert.deepEqual(await s.prisma.executor.findUniqueOrThrow({ where: { id: sibling.id } }), sibling)
  assert.equal(await s.prisma.executor.count({ where: { organizationId: s.organizationId } }), 2)
  assert.equal(await s.prisma.executorPrivateAssignment.count({ where: { executorId: original.id } }), 0)
  assert.equal(await s.prisma.$transaction(tx => executorSessionPairingSource(tx, original.id)), undefined,
    'poll recovery must not reconstruct immutable source authority from current ownership')
})

dbTest('a missing legacy receipt requires its machine proof and never discloses another key or stale live names', async t => {
  const s = await fixture('offline')
  t.after(s.cleanup)
  await s.sweep()
  const attacker = machine()
  let nameReads = 0
  const forbiddenNames: PairingNames = async () => { nameReads++; throw new Error('Names must stay private') }
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device, attacker.key), forbiddenNames),
    /proof is invalid/)
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(s.pairingId, attacker, s.device.key), forbiddenNames),
    /proof is invalid/)
  const otherKey = await pollExecutorCodePairing(s.prisma, poll(s.pairingId, attacker), forbiddenNames)
  assert.equal(otherKey.status, 'expired')
  assert.equal(otherKey.claim, undefined)
  assert.notEqual(otherKey.fingerprint, s.fingerprint)
  assert.equal(nameReads, 0)
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), async () => {
    throw new Error('Live membership revoked')
  }), /membership revoked/)
  assert.deepEqual(await s.prisma.executor.findUniqueOrThrow({ where: { id: s.executor!.id } }), s.executor)
})

dbTest('revoked or never-activated executors cannot regain authority through a missing legacy receipt', async t => {
  for (const status of ['revoked', 'pending_pairing'] as const) {
    const s = await fixture(status)
    t.after(s.cleanup)
    await s.sweep()
    const before = await s.prisma.executor.findUniqueOrThrow({ where: { id: s.executor!.id } })
    assert.equal(before.status, 'revoked', 'the normal sweep retires an expired legacy pairing')
    const outcome = await pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), async () => {
      throw new Error('Rejected connections must not disclose names')
    })
    assert.equal(outcome.status, 'rejected')
    assert.equal(outcome.claim, undefined)
    assert.deepEqual(await s.prisma.executor.findUniqueOrThrow({ where: { id: before.id } }), before)
  }
})

dbTest('a live attempt with the same key is preserved and a supplied key cannot replace retained authority', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  await s.sweep()
  const currentId = randomUUID()
  s.extraCodeIds.push(currentId)
  const current = await s.prisma.executorPairingCode.create({ data: { id: currentId,
    machineName: 'Still pairing', codeVerifier: randomUUID(), requestDigest: randomUUID(),
    machinePublicKey: s.device.publicKey, fingerprint: s.fingerprint, descriptor: {},
    expiresAt: new Date(Date.now() + 60_000) } })
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), s.names), /no longer available/)
  assert.equal((await pollExecutorCodePairing(s.prisma, poll(currentId, s.device), s.names)).status, 'waiting')
  const attacker = machine()
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(currentId, attacker), s.names), /no longer available/)
  const legacy = { pairingId: currentId, timestamp: new Date().toISOString() }
  const oldPoll = { ...legacy,
    signature: signature(s.device.key, 'nessie.executor.pairing.poll.v1', legacy) }
  assert.equal((await pollExecutorCodePairing(s.prisma, oldPoll, s.names)).status, 'waiting')
  await assert.rejects(pollExecutorCodePairing(s.prisma, { ...oldPoll, pairingId: s.pairingId }, s.names),
    /no longer available/)
  assert.deepEqual(await s.prisma.executorPairingCode.findUniqueOrThrow({ where: { id: currentId } }), current)
})

for (const sameId of [true, false]) {
  dbTest(`recovery rechecks the ${sameId ? 'same' : 'other'} attempt admitted by an actual concurrent mint`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    await s.sweep()
    let observedMissing!: () => void
    const observed = new Promise<void>(resolve => { observedMissing = resolve })
    let proceed!: () => void
    const release = new Promise<void>(resolve => { proceed = resolve })
    let first = true
    const racing = s.prisma.$extends({ query: { executorPairingCode: {
      async findUnique({ args, query }) {
        const result = await query(args)
        if (first && args.where.id === s.pairingId) {
          first = false
          assert.equal(result, null)
          observedMissing()
          await release
        }
        return result
      },
    } } }) as unknown as PrismaClient
    const recovery = pollExecutorCodePairing(racing, poll(s.pairingId, s.device), s.names)
    t.after(async () => { proceed(); await recovery.catch(() => {}) })
    await observed
    const requestId = sameId ? s.pairingId : randomUUID()
    if (!sameId) s.extraCodeIds.push(requestId)
    const minted = await startExecutorCodePairing(s.prisma, randomUUID(), start(requestId, s.device), async () => {})
    proceed()
    if (sameId) {
      const outcome = await recovery
      assert.equal(outcome.status, 'waiting')
      assert.equal(outcome.expiresAt, minted.expiresAt)
    } else await assert.rejects(recovery, /no longer available/)
    assert.equal(await s.prisma.executorPairingCode.count({ where: { id: requestId } }), 1)
    assert.equal(await s.prisma.executor.count({ where: { organizationId: s.organizationId } }), 0)
  })
}

dbTest('a fingerprint match with a different stored public key refuses recovery before reading identities', async t => {
  const s = await fixture('offline')
  t.after(s.cleanup)
  await s.sweep()
  const attacker = machine()
  await s.prisma.executor.update({ where: { id: s.executor!.id }, data: { machinePublicKey: attacker.publicKey } })
  await assert.rejects(pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), async () => {
    throw new Error('Inconsistent machine must not disclose identity')
  }), /no longer available/)
})

dbTest('a revoked connection returns a definitive inactive outcome only to its key, without reading names', async t => {
  const s = await fixture('revoked')
  t.after(s.cleanup)
  const payload = { executorId: s.executor!.id, timestamp: new Date().toISOString() }
  const input = (key: KeyObject) => ({ ...payload,
    signature: signature(key, 'nessie.executor.pairing.connection.v1', payload) })
  let namesRead = 0
  const names: PairingNames = async () => { namesRead++; throw new Error('Names must not be read') }
  await assert.rejects(readExecutorPairingConnection(s.prisma, input(machine().key), names),
    (error: unknown) => error instanceof ExecutorError && error.code === 'ENROLLMENT_PROOF_INVALID')
  await assert.rejects(readExecutorPairingConnection(s.prisma, input(s.device.key), names),
    (error: unknown) => error instanceof ExecutorError && error.code === 'EXECUTOR_PAIRING_CONNECTION_INACTIVE')
  assert.equal(namesRead, 0)
  assert.deepEqual(await s.prisma.executor.findUniqueOrThrow({ where: { id: s.executor!.id } }), s.executor)
})

const cancel = (pairingId: string, device: ReturnType<typeof machine>) => {
  const payload = { pairingId, timestamp: new Date().toISOString(), machinePublicKey: device.publicKey }
  return { ...payload, signature: signature(device.key, 'nessie.executor.pairing.cancel.v1', payload) }
}

dbTest('cancellation before a lost mint arrives persists a terminal outcome and rejects the delayed mint', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  await s.sweep()
  const lateStart = start(s.pairingId, s.device)
  const reply = await decideExecutorCodePairing(s.prisma, cancel(s.pairingId, s.device), 'cancel', s.names, noAudit)
  assert.equal(reply.response.status, 'rejected')
  assert.equal(reply.changedExecutorId, null)
  const tombstone = await s.prisma.executorPairingCode.findUniqueOrThrow({ where: { id: s.pairingId } })
  assert.ok(tombstone.rejectedAt)
  assert.equal(tombstone.confirmedAt, null)
  assert.equal(tombstone.executorId, null)
  assert.equal(tombstone.claimDigest, null)
  await assert.rejects(startExecutorCodePairing(s.prisma, 'test secret', lateStart, noAudit), /no longer available/u)
  assert.equal((await decideExecutorCodePairing(s.prisma, cancel(s.pairingId, s.device),
    'cancel', s.names, noAudit)).response.status, 'rejected')
  assert.equal(await s.prisma.executor.count({ where: { organizationId: s.organizationId } }), 0)
})

dbTest('cancellation of a missing legacy receipt revokes only its exact key and never reconstructs acceptance', async t => {
  const s = await fixture('offline')
  t.after(s.cleanup)
  await s.sweep()
  const reply = await decideExecutorCodePairing(s.prisma, cancel(s.pairingId, s.device), 'cancel', s.names, noAudit)
  assert.equal(reply.changedExecutorId, s.executor!.id)
  assert.equal((await s.prisma.executor.findUniqueOrThrow({ where: { id: s.executor!.id } })).status, 'revoked')
  const retained = await s.prisma.executorPairingCode.findUniqueOrThrow({ where: { id: s.pairingId } })
  assert.equal(retained.executorId, null)
  assert.equal(retained.confirmedAt, null)
  assert.equal(retained.claimDigest, null)
  assert.equal((await pollExecutorCodePairing(s.prisma, poll(s.pairingId, s.device), s.names)).status, 'rejected')
})
