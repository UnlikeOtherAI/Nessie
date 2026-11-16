import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { ExecutorPairingReuseRequestSchema } from '@nessie/schemas'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'
import { pairingDigest } from '../src/executor-code-proof.js'
import { decideExecutorCodePairing, pollExecutorCodePairing } from '../src/executor-code-confirmation.js'
import { readExecutorPairingOutcome, reuseExecutorCodePairing } from '../src/executor-code-reuse.js'
import { executorSessionPairingSource } from '../src/executor-session-pairing-source.js'
import { sweepExecutorPairingCodes } from '../src/executor-code-expiry.js'
import { listVisibleExecutors } from '../src/executor-index.js'
import { privateAssignmentFixture } from './private-assignment-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const machine = () => {
  const keys = generateKeyPairSync('ed25519')
  return { key: keys.privateKey,
    publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') }
}
const signed = (device: ReturnType<typeof machine>, action: string, payload: unknown) =>
  sign(null, Buffer.from(canonicalExecutorPayload(`nessie.executor.pairing.${action}.v1`, payload)), device.key)
    .toString('base64url')

const fixture = async () => {
  const f = await privateAssignmentFixture()
  const original = machine(), attempt = machine()
  const originalPairingId = randomUUID(), pairingId = randomUUID()
  const acceptedAt = new Date(Date.now() - 2 * 86400_000)
  await f.raw.executor.update({ where: { id: f.executorId }, data: {
    status: 'online', machinePublicKey: original.publicKey, machineKeyFingerprint: pairingDigest(original.publicKey),
    pairingOwnerUserId: f.ownerId, pairingTeamId: f.externalTeamId,
  } })
  const redundant = await f.raw.executor.create({ data: {
    organizationId: f.organizationId, scopeKind: 'private', pairingOwnerUserId: f.ownerId,
    pairingTeamId: f.externalTeamId, label: 'Redundant connection', status: 'offline',
    profiles: ['workspace_sandbox'], machinePublicKey: attempt.publicKey,
    machineKeyFingerprint: pairingDigest(attempt.publicKey),
  } })
  await f.raw.executorPrivateAssignment.create({ data: { executorId: redundant.id,
    principalKind: 'user', userId: f.ownerId, userUoaSubject: f.subjects.get(f.ownerId), role: 'admin' } })
  for (const [id, executorId, device] of [
    [originalPairingId, f.executorId, original], [pairingId, redundant.id, attempt],
  ] as const) await f.raw.executorPairingCode.create({ data: {
    id, executorId, codeVerifier: randomUUID(), requestDigest: randomUUID(), descriptor: {},
    machineName: 'Test computer', machinePublicKey: device.publicKey, fingerprint: pairingDigest(device.publicKey),
    expiresAt: acceptedAt, claimedAt: acceptedAt, confirmedAt: acceptedAt, claimDigest: pairingDigest(id),
  } })
  const names = async () => ({ organization: { id: f.organizationId, name: 'Fixture organisation' },
    team: { id: f.externalTeamId, name: 'Fixture team' } })
  const request = (retainedExecutorId = f.executorId, retainedMachine = original) => {
    const payload = { pairingId, executorId: redundant.id, claimDigest: pairingDigest(pairingId),
      timestamp: new Date().toISOString(), retainedExecutorId, machinePublicKey: attempt.publicKey }
    return ExecutorPairingReuseRequestSchema.parse({ ...payload, signature: signed(attempt, 'reuse', payload),
      retainedSignature: signed(retainedMachine, 'reuse', payload) })
  }
  const poll = () => {
    const payload = { pairingId, timestamp: new Date().toISOString(), machinePublicKey: attempt.publicKey }
    return { ...payload, signature: signed(attempt, 'poll', payload) }
  }
  const events: string[] = []
  const audit = async (_tx: unknown, event: { action: string }) => { events.push(event.action) }
  return { ...f, original, attempt, originalPairingId, pairingId, redundant, names, request, poll, events, audit }
}

dbTest('duplicate reuse preserves accepted authority and grants across retries and retention', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const original = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
  const grants = await f.raw.executorPrivateAssignment.findMany({ where: { executorId: f.executorId } })
  const accepted = await f.raw.executorPairingCode.findUniqueOrThrow({ where: { id: f.pairingId } })
  const source = await f.raw.$transaction(tx => executorSessionPairingSource(tx, f.executorId))
  assert.ok(source, 'the retained connection has original accepted authority before reuse')
  const results = await Promise.all([1, 2].map(() =>
    reuseExecutorCodePairing(f.prisma, f.request(), f.names, f.audit)))
  assert.equal(results.filter(result => result.changedExecutorId).length, 1)
  assert.deepEqual(f.events, ['executor.pairing.reused'])
  assert.deepEqual(await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } }), original)
  assert.deepEqual(await f.raw.executorPrivateAssignment.findMany({ where: { executorId: f.executorId } }), grants)
  const receipt = await f.raw.executorPairingCode.findUniqueOrThrow({ where: { id: f.pairingId } })
  assert.equal(receipt.executorId, accepted.executorId)
  assert.equal(receipt.claimDigest, accepted.claimDigest)
  assert.deepEqual(receipt.confirmedAt, accepted.confirmedAt)
  assert.equal(receipt.retainedExecutorId, f.executorId)
  assert.deepEqual(await f.raw.$transaction(tx => executorSessionPairingSource(tx, f.executorId)), source)
  assert.equal(await f.raw.$transaction(tx => executorSessionPairingSource(tx, f.redundant.id)), undefined)
  // The redundant attempt never became a computer: revoked, and gone from every list.
  const discarded = await f.raw.executor.findUniqueOrThrow({ where: { id: f.redundant.id } })
  assert.equal(discarded.status, 'revoked')
  assert.ok(discarded.removedAt)
  const listed = (await listVisibleExecutors(f.prisma, f.owner)).map(executor => executor.id)
  assert.ok(listed.includes(f.executorId))
  assert.ok(!listed.includes(f.redundant.id))
  await sweepExecutorPairingCodes(f.prisma, f.audit)
  const recovered = await pollExecutorCodePairing(f.prisma, f.poll(), f.names)
  assert.equal(recovered.status, 'reused')
  assert.equal(recovered.claim, undefined)
  assert.equal(recovered.reusedConnection?.executorId, f.executorId)
  assert.deepEqual(await readExecutorPairingOutcome(f.prisma, f.owner, f.pairingId),
    { status: 'reused', retainedExecutorId: f.executorId })
})

dbTest('reuse requires both exact machine proofs and the same owner and team', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const before = await f.raw.executorPairingCode.findUniqueOrThrow({ where: { id: f.pairingId } })
  const input = f.request()
  await assert.rejects(reuseExecutorCodePairing(f.prisma,
    { ...input, retainedSignature: input.signature }, f.names, f.audit), /proof is invalid/)
  await assert.rejects(reuseExecutorCodePairing(f.prisma,
    { ...input, claimDigest: pairingDigest('changed') }, f.names, f.audit))
  // Original accepted scope is immutable. Create separate connections for the
  // other team/person instead of rewriting the retained connection's authority.
  for (const scope of [
    { pairingTeamId: randomUUID(), pairingOwnerUserId: f.ownerId },
    { pairingTeamId: f.externalTeamId, pairingOwnerUserId: f.memberId },
  ]) {
    const device = machine()
    const foreign = await f.raw.executor.create({ data: { ...scope, organizationId: f.organizationId,
      scopeKind: 'private', label: 'Other connection', status: 'online', profiles: ['workspace_sandbox'],
      machinePublicKey: device.publicKey, machineKeyFingerprint: pairingDigest(device.publicKey) } })
    await assert.rejects(reuseExecutorCodePairing(f.prisma, f.request(foreign.id, device), f.names, f.audit))
  }
  assert.deepEqual(await f.raw.executorPairingCode.findUniqueOrThrow({ where: { id: f.pairingId } }), before)
  assert.deepEqual(f.events, [])
})

dbTest('explicit cancellation cannot become duplicate reuse', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const payload = { pairingId: f.pairingId, timestamp: new Date().toISOString(), machinePublicKey: f.attempt.publicKey }
  await decideExecutorCodePairing(f.prisma, { ...payload, signature: signed(f.attempt, 'cancel', payload) },
    'cancel', f.names, f.audit)
  await assert.rejects(reuseExecutorCodePairing(f.prisma, f.request(), f.names, f.audit))
  assert.deepEqual(await readExecutorPairingOutcome(f.prisma, f.owner, f.pairingId), { status: 'cancelled' })
  assert.equal((await pollExecutorCodePairing(f.prisma, f.poll(), f.names)).status, 'rejected')
  assert.equal((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).status, 'online')
  // Cancelled before any daemon was heard from: no disconnected twin is left in the list.
  assert.ok((await f.raw.executor.findUniqueOrThrow({ where: { id: f.redundant.id } })).removedAt)
  assert.ok(!(await listVisibleExecutors(f.prisma, f.owner)).some(executor => executor.id === f.redundant.id))
})

dbTest('a computer that was heard from stays listed as disconnected when its pairing is cancelled', async t => {
  const f = await fixture(); t.after(f.cleanup)
  await f.raw.executor.update({ where: { id: f.redundant.id }, data: { lastSeenAt: new Date() } })
  const payload = { pairingId: f.pairingId, timestamp: new Date().toISOString(), machinePublicKey: f.attempt.publicKey }
  await decideExecutorCodePairing(f.prisma, { ...payload, signature: signed(f.attempt, 'cancel', payload) },
    'cancel', f.names, f.audit)
  const cancelled = await f.raw.executor.findUniqueOrThrow({ where: { id: f.redundant.id } })
  assert.equal(cancelled.status, 'revoked')
  assert.equal(cancelled.removedAt, null)
  assert.ok((await listVisibleExecutors(f.prisma, f.owner)).some(executor => executor.id === f.redundant.id))
})

dbTest('a retained reference never grants a different person access or survives current revocation', async t => {
  const f = await fixture(); t.after(f.cleanup)
  await reuseExecutorCodePairing(f.prisma, f.request(), f.names, f.audit)
  await assert.rejects(readExecutorPairingOutcome(f.prisma, await f.actorFor(f.adminId), f.pairingId))
  await f.raw.executor.update({ where: { id: f.executorId }, data: { status: 'revoked' } })
  const outcome = await pollExecutorCodePairing(f.prisma, f.poll(), f.names)
  assert.equal(outcome.status, 'rejected')
  assert.equal(outcome.reusedConnection, undefined)
  assert.deepEqual(await readExecutorPairingOutcome(f.prisma, f.owner, f.pairingId), { status: 'cancelled' })
  await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! },
    data: { revokedAt: new Date() } })
  await assert.rejects(readExecutorPairingOutcome(f.prisma, f.owner, f.pairingId))
})
