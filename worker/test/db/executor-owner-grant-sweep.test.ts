import assert from 'node:assert/strict'
import test from 'node:test'
import { replaceExecutorOwnerProofWithGrant } from '@nessie/executor-manage'
import { assignmentSettings, mintPrivateAssignmentGrant,
  privateAssignmentFixture } from '../../../packages/executor-manage/test/private-assignment-fixture.js'
import { sweepExecutorOwnerGrants } from '../../src/control/executor-owner-grant-sweep.js'

if (!process.env.DATABASE_URL) throw new Error('EXECUTOR_OWNER_GRANT_SWEEP_REQUIRES_ISOLATED_DATABASE')

const DAY = 86_400_000

test('the computer grant sweep renews only recently heard computers, ends a refused grant and revokes a revoked computer\'s', async () => {
  const f = await privateAssignmentFixture()
  try {
    const grant = await mintPrivateAssignmentGrant(f, f.ownerId)
    const grantId = grant.identity.assuranceCredentialId
    assert.equal(await f.raw.$transaction(tx => replaceExecutorOwnerProofWithGrant(tx, f.executorId,
      { sessionCustodyId: f.proofs.get(f.ownerId)!, grant: grant.identity })), true)
    const deps = { encryptionKeyRing: f.encryption, settings: assignmentSettings, request: f.transport, slots: 1 }
    const renewals = () => f.grantCalls.filter(call => call.path === `/auth/agent-grants/${grant.handle}/renew`)
    const deadline = async () => (await f.raw.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: grantId } }))

    assert.deepEqual(await sweepExecutorOwnerGrants(f.raw, deps), { retired: 0, renewed: 0, ended: 0 },
      'a computer never heard from keeps nothing alive')
    await f.raw.executor.update({ where: { id: f.executorId }, data: { lastSeenAt: new Date(Date.now() - 2 * DAY) } })
    assert.deepEqual(await sweepExecutorOwnerGrants(f.raw, deps), { retired: 0, renewed: 0, ended: 0 },
      'nor does one last heard two days ago')
    assert.equal(renewals().length, 0)

    const before = (await deadline()).expiresAt
    await f.raw.executor.update({ where: { id: f.executorId }, data: { lastSeenAt: new Date() } })
    assert.deepEqual(await sweepExecutorOwnerGrants(f.raw, deps), { retired: 0, renewed: 1, ended: 0 })
    assert.equal(renewals()[0]?.body.touch, true, 'the computer\'s own heartbeat is its use')
    assert.ok((await deadline()).expiresAt > before, 'UOA\'s idle deadline moved forward')

    f.allowed.delete(f.ownerId)
    assert.deepEqual(await sweepExecutorOwnerGrants(f.raw, deps), { retired: 0, renewed: 0, ended: 1 },
      'removal from the team ends the grant at its next renewal')
    assert.ok((await deadline()).revokedAt)
    f.allowed.add(f.ownerId)

    const next = await mintPrivateAssignmentGrant(f, f.ownerId)
    await f.raw.executor.update({ where: { id: f.executorId }, data: { pairingUoaIdentity: next.identity } })
    await f.raw.executor.update({ where: { id: f.executorId }, data: { status: 'revoked' } })
    assert.deepEqual(await sweepExecutorOwnerGrants(f.raw, deps), { retired: 1, renewed: 0, ended: 0 })
    assert.ok((await f.raw.uoaAssuranceCredential.findUniqueOrThrow({
      where: { id: next.identity.assuranceCredentialId } })).revokedAt, 'revoked locally')
    assert.ok(f.grantCalls.some(call => call.path === `/auth/agent-grants/${next.handle}/revoke`), 'and in UOA')
    assert.equal(f.grants.get(next.handle)?.revoked, true)
  } finally { await f.cleanup() }
})
