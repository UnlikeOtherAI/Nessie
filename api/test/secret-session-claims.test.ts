import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { captureActorAuthorityReference } from '@nessie/schemas'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { vaultAuthorityFixture } from './secret-vault-authority-fixture.js'
import { prepareSecretVaultAuthority } from '../src/services/secret-vault-authority/context.js'
import { claimSessionSecret, type SessionSecretTarget } from '../src/services/secret-session-claims.js'
import { saveSessionSecret, reconcileSessionSecret } from '../src/services/secret-session-save.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const encryption = { activeVersion: 'fixture', keys: { fixture: 'synthetic-session-save-test-key' } }
const value = '  04\r\nžluťoučký 🧭\n'

// Real C04 authority, migrated claim table and canonical command receipt.
// These synthetic target IDs are NOT evidence of original-session control admission.
const fixture = async (t: TestContext) => {
  const f = await vaultAuthorityFixture(t)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  const executor = await f.prisma.executor.create({ data: { organizationId: f.organization.id,
    pairingOwnerUserId: f.user.id, label: 'Synthetic session save', scopeKind: 'private' } })
  const target: SessionSecretTarget = { executorId: executor.id, environmentId: `env:${randomUUID()}`,
    commandId: 'command:save', threadId: 'thread:original', requestId: 'request:original',
    turnItemId: 'item:original', providerSessionId: 'provider:original', runtimeGeneration: 'generation:original',
    destination: 'masked-field', destinationRef: 'destination:original', fieldId: '__proto__',
    fieldIndex: 0, answerIndex: 0 }
  await f.prisma.executorT3Environment.create({ data: {
    executorId: target.executorId, environmentId: target.environmentId,
  } })
  const commandKey = { executorId: target.executorId, environmentId: target.environmentId, commandId: target.commandId }
  const receipt = { ...commandKey, actorReference: captureActorAuthorityReference(authority.actor),
    fingerprint: `hmac-sha256:${'a'.repeat(64)}`, fingerprintKeyVersion: 'fixture', vaultPersistenceState: 'pending' }
  await f.prisma.executorT3CommandReceipt.create({ data: receipt })
  return { ...f, authority, target, commandKey, receipt,
    input: { prisma: f.prisma, authority, target, encryption, value } }
}

dbTest('production save claim serializes racing values and retains the immutable target through cleanup', async t => {
  const f = await fixture(t)
  const [first, duplicate] = await Promise.all([claimSessionSecret(f.input), claimSessionSecret(f.input)])
  assert.deepEqual(first, duplicate)
  const race = await Promise.allSettled([
    claimSessionSecret(f.input), claimSessionSecret({ ...f.input, value: 'different synthetic value' }),
  ])
  assert.equal(race[0]!.status, 'fulfilled')
  assert.equal(race[1]!.status, 'rejected')
  await assert.rejects(claimSessionSecret({ ...f.input,
    target: { ...f.target, destinationRef: 'different:destination' } }), /save_conflict/)
  const where = { id: first.id }
  await assert.rejects(f.prisma.sessionSecretSaveClaim.update({ where,
    data: { target: { ...f.target, requestId: 'replacement' } } }), /session_secret_claim_immutable/)
  await assert.rejects(f.prisma.sessionSecretSaveClaim.update({ where, data: { state: 'saved' } }),
    /session_secret_claim_saved_record_required/)
  await assert.rejects(f.prisma.sessionSecretSaveClaim.delete({ where }), /session_secret_claim_retained/)
  const row = await f.prisma.sessionSecretSaveClaim.findUniqueOrThrow({ where })
  assert.equal(JSON.stringify(row).includes(value), false)
  assert.deepEqual(row.target, f.target)
  await f.prisma.executorT3CommandReceipt.delete({ where: { executorId_environmentId_commandId: f.commandKey } })
  assert.equal((await f.prisma.sessionSecretSaveClaim.findUniqueOrThrow({ where })).id, first.id)
  await assert.rejects(claimSessionSecret(f.input), /command_not_claimed/)
  await f.prisma.executorT3CommandReceipt.create({ data: f.receipt })
  assert.equal((await claimSessionSecret(f.input)).id, first.id)
  await assert.rejects(claimSessionSecret({ ...f.input, value: 'new value after receipt cleanup' }), /save_conflict/)
  await f.prisma.sessionSecretSaveClaim.update({ where, data: { state: 'conflict' } })
  await assert.rejects(f.prisma.sessionSecretSaveClaim.update({ where, data: { state: 'pending' } }),
    /session_secret_claim_immutable/)
  const rollback = new Error('rollback owned organization deletion fixture')
  await assert.rejects(f.prisma.$transaction(async tx => {
    await tx.organization.delete({ where: { id: f.organization.id } })
    assert.equal(await tx.sessionSecretSaveClaim.findUnique({ where }), null)
    throw rollback
  }), error => error === rollback)
})

dbTest('production claim constraints reject extra target slots, mismatched keys and copied actor identity', async t => {
  const f = await fixture(t)
  const claim = await claimSessionSecret(f.input)
  const row = await f.prisma.sessionSecretSaveClaim.findUniqueOrThrow({ where: { id: claim.id } })
  const copy = { ...row, id: randomUUID(), secretId: randomUUID(), answerIndex: 1,
    reference: `sec_${randomUUID().replaceAll('-', '')}`, vaultReference: `synthetic:${randomUUID()}` }
  const data = { ...copy, name: `SESSION_${copy.reference.slice(4).toUpperCase()}`,
    target: { ...f.target, answerIndex: 1 } }
  await assert.rejects(f.prisma.sessionSecretSaveClaim.create({ data: {
    ...data, target: { ...data.target, value: 'forbidden payload slot' },
  } }))
  await assert.rejects(f.prisma.sessionSecretSaveClaim.create({ data: { ...data,
    target: { ...data.target, commandId: 'mismatch' } } }))
  await assert.rejects(f.prisma.sessionSecretSaveClaim.create({ data: { ...data, actorId: f.recipient.id } }),
    /session_secret_claim_command_required/)
  await assert.rejects(f.prisma.sessionSecretSaveClaim.create({ data: { ...data, subject: f.recipient.uoaSub } }),
    /session_secret_claim_command_required/)
  const accepted = await f.prisma.sessionSecretSaveClaim.create({ data })
  assert.equal(accepted.answerIndex, 1)
})

dbTest('lost vault acknowledgement reconciles one canonical save without resubmitting the value', async t => {
  const f = await fixture(t)
  mockPinnedFetch(t)
  // Public literal address avoids a DNS dependency; only the synthetic HTTP adapter runs.
  process.env.INFISICAL_API_URL = 'https://8.8.8.8'
  const vaultState: { saved?: { name: string; value: string } } = {}
  let unavailable = false
  let creates = 0
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname === '/api/v2/folders') return new Response(null, { status: 409 })
    const name = url.pathname.split('/').at(-1)!
    if (init?.method === 'GET') {
      if (unavailable) return new Response(null, { status: 503 })
      return vaultState.saved ? Response.json({ secret: {
        secretKey: vaultState.saved.name, secretValue: vaultState.saved.value,
      } })
        : new Response(null, { status: 404 })
    }
    assert.equal(init?.method, 'POST')
    creates++
    vaultState.saved = { name, value: (JSON.parse(String(init?.body)) as { secretValue: string }).secretValue }
    unavailable = true
    throw new Error('synthetic lost response after vault commit')
  })
  await assert.rejects(saveSessionSecret(f.input), /vault could not complete/)
  const claim = await f.prisma.sessionSecretSaveClaim.findFirstOrThrow({ where: { executorId: f.target.executorId } })
  assert.equal(claim.state, 'pending')
  assert.equal(await f.prisma.secret.findUnique({ where: { id: claim.secretId } }), null)
  unavailable = false
  const recovery = { prisma: f.prisma, authority: f.authority, claimId: claim.id, encryption }
  const [result, raced] = await Promise.all([reconcileSessionSecret(recovery), reconcileSessionSecret(recovery)])
  assert.deepEqual(raced, result)
  assert.equal(result.state, 'saved')
  assert.equal(vaultState.saved?.value, value)
  assert.equal(creates, 1)
  assert.deepEqual(await reconcileSessionSecret(recovery), result)
  assert.equal(await f.prisma.auditLog.count({ where: { organizationId: f.organization.id,
    action: 'secret.created', resourceId: claim.secretId } }), 1)
  const receipt = await f.prisma.executorT3CommandReceipt.findUniqueOrThrow({
    where: { executorId_environmentId_commandId: f.commandKey },
  })
  assert.equal(receipt.state, 'prepared')
  assert.equal(receipt.sourceSequence, null)
  assert.equal(receipt.providerObservationRef, null)
  await f.prisma.secret.update({ where: { id: claim.secretId }, data: { expiresAt: new Date(0) } })
  await assert.rejects(reconcileSessionSecret(recovery), /saved_record_unavailable/)
  await f.prisma.secret.update({ where: { id: claim.secretId }, data: { status: 'revoked' } })
  await assert.rejects(reconcileSessionSecret(recovery), /saved_record_unavailable/)
  await f.prisma.secret.delete({ where: { id: claim.secretId } })
  await assert.rejects(saveSessionSecret(f.input), /saved_record_unavailable/)
  assert.equal(creates, 1)
  assert.equal((await f.prisma.sessionSecretSaveClaim.findUniqueOrThrow({ where: { id: claim.id } })).state, 'saved')
})
