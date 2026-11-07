import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

if (!process.env.DATABASE_URL) throw new Error('T3_FOUNDATION_REQUIRES_ISOLATED_DATABASE')

test('migrated source identities and receipt evidence stay scoped and immutable', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `T3 foundation ${suffix}` } })
  const foreignOrg = await prisma.organization.create({ data: { name: `T3 foreign ${suffix}` } })
  const user = await prisma.user.create({ data: { email: `t3-${suffix}@example.invalid` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.organization.delete({ where: { id: foreignOrg.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const makeExecutor = () => prisma.executor.create({ data: { organizationId: org.id,
    pairingOwnerUserId: user.id, label: 'Synthetic', scopeKind: 'private' } })
  const a = await makeExecutor()
  const b = await makeExecutor()
  const environmentId = `environment:opaque/${suffix}`
  await prisma.executorT3Environment.create({ data: { executorId: a.id, environmentId } })
  await assert.rejects(prisma.executorT3Environment.create({ data: { executorId: b.id, environmentId } }),
    /Unique constraint/)
  await assert.rejects(prisma.executorT3Environment.update({
    where: { executorId_environmentId: { executorId: a.id, environmentId } }, data: { executorId: b.id },
  }), /T3_ENVIRONMENT_BINDING_IMMUTABLE/)
  const sessionId = randomUUID()
  await prisma.executorHostSession.create({ data: { executorId: a.id, sessionId, ownerKey: `owner:${suffix}`,
    title: 'Synthetic', agent: 'codex', root: 'synthetic', status: 'idle', reportedAt: new Date(), requestedUntil: new Date() } })
  const source = { executorId: a.id, environmentId, threadId: 'non-uuid:thread/one', sessionId,
    sourceKind: 't3_v2', sourceStorageKey: 'opaque-storage:one', sourceSchemaVersion: 2 }
  await prisma.executorT3SessionSource.create({ data: source })
  await assert.rejects(prisma.executorT3SessionSource.create({ data: { ...source, threadId: 'other' } }), /Unique constraint/)
  const where = { executorId_environmentId_threadId: { executorId: a.id, environmentId, threadId: source.threadId } }
  await assert.rejects(prisma.executorT3SessionSource.update({ where, data: { threadId: 'renamed-identity' } }),
    /T3_SOURCE_IDENTITY_IMMUTABLE/)
  await assert.rejects(prisma.executorT3SessionSource.update({ where, data: { handoffState: 'executor_owned' } }),
    /t3_source_evidence/)
  const alias = { executorId: a.id, environmentId, threadId: source.threadId, driver: 'codex',
    nativeId: 'native:opaque', continuationHomeKey: 'continuation:one', historyHomeKey: 'history:one', strength: 'strong' }
  await prisma.executorT3NativeAlias.create({ data: alias })
  await assert.rejects(prisma.executorT3NativeAlias.create({ data: alias }), /Unique constraint/)

  const receipt = { executorId: a.id, environmentId, commandId: 'command:one/runtime-mode',
    actorReference: { actor: { actorType: 'user', actorId: user.id } },
    fingerprint: `hmac-sha256:${'a'.repeat(64)}`, fingerprintKeyVersion: 'fixture-1' }
  const key = { executorId_environmentId_commandId: { executorId: a.id, environmentId, commandId: receipt.commandId } }
  await prisma.executorT3CommandReceipt.create({ data: receipt })
  await assert.rejects(prisma.executorT3CommandReceipt.create({ data: receipt }), /Unique constraint/)
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { fingerprint: `hmac-sha256:${'b'.repeat(64)}` } }), /T3_RECEIPT_IDENTITY_IMMUTABLE/)
  await prisma.executorT3CommandReceipt.update({ where: key, data: { vaultPersistenceState: 'pending' } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { state: 'admitted', sourceSequence: 2n } }), /t3_receipt_evidence/)
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved' } }), /T3_VAULT_RESULT_BINDING_REQUIRED/)
  const syntheticSecretId = randomUUID()
  // Metadata-reference test only; no live vault write or real secret is claimed.
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
      vaultBindings: [{ secretId: syntheticSecretId, fieldId: 'original-question:one', answerIndex: 0 }] } }),
  /T3_SECURITY_SECRET_REFERENCE_INVALID/)
  await prisma.secret.create({ data: { id: syntheticSecretId, organizationId: org.id,
    scopeType: 'personal', scopeId: user.id, createdById: user.id, name: 'SYNTHETIC_T3_REFERENCE',
    reference: `sec_${suffix}`, vaultReference: `synthetic-metadata-only:${suffix}` } })
  const foreignSecret = await prisma.secret.create({ data: { organizationId: foreignOrg.id,
    scopeType: 'personal', scopeId: user.id, createdById: user.id, name: 'FOREIGN_T3_REFERENCE',
    reference: `sec_foreign_${suffix}`, vaultReference: `synthetic-foreign-metadata:${suffix}` } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [foreignSecret.id],
      vaultBindings: [{ secretId: foreignSecret.id, fieldId: 'original-question:one', answerIndex: 0 }] } }),
  /T3_SECURITY_SECRET_REFERENCE_INVALID/)
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
      vaultBindings: [{ secretId: syntheticSecretId, fieldId: 'original-question:one', answerIndex: 0,
        value: 'forbidden-synthetic' }] } }), /T3_VAULT_RESULT_BINDING_INVALID/)
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
      vaultBindings: [0, 1].map(() => ({ secretId: syntheticSecretId, fieldId: 'original-question:one', answerIndex: 0 })) } }),
  /T3_VAULT_RESULT_BINDING_DUPLICATE/)
  await prisma.executorT3CommandReceipt.update({ where: key,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
      vaultBindings: [{ secretId: syntheticSecretId, fieldId: 'original-question:one', answerIndex: 0 }] } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key,
    data: { securitySecretIds: [randomUUID()] } }), /T3_VAULT_REFERENCE_IMMUTABLE/)
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key, data: { state: 'admitted' } }),
    /t3_receipt_evidence/)
  await prisma.executorT3CommandReceipt.update({ where: key, data: { state: 'unknown' } })
  await prisma.executorT3CommandReceipt.update({ where: key, data: { state: 'admitted', sourceSequence: 2n } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key, data: { sourceSequence: 3n } }),
    /T3_RECEIPT_SEQUENCE_IMMUTABLE/)
  await prisma.executorT3CommandReceipt.update({ where: key,
    data: { state: 'provider_observed', providerObservationRef: 'provider-turn:one' } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: key, data: { state: 'prepared' } }),
    /T3_RECEIPT_TRANSITION_INVALID/)
  const saved = await prisma.executorT3CommandReceipt.findUniqueOrThrow({ where: key })
  assert.equal(saved.state, 'provider_observed')
  assert.equal(saved.sourceSequence, 2n)
  assert.equal(saved.vaultPersistenceState, 'saved')
  assert.deepEqual(saved.securitySecretIds, [syntheticSecretId])
  // Canonical deletion denies use elsewhere; it cannot rewrite saved history
  // or prevent truthful evidence updates. This tests metadata only.
  const historyKey = { executorId_environmentId_commandId: { executorId: a.id, environmentId, commandId: 'deleted-secret:history' } }
  await prisma.executorT3CommandReceipt.create({ data: { ...receipt, commandId: 'deleted-secret:history',
    vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
    vaultBindings: [{ secretId: syntheticSecretId, fieldId: 'original-question:two', answerIndex: 0 }] } })
  await prisma.secret.delete({ where: { id: syntheticSecretId } })
  const unknown = await prisma.executorT3CommandReceipt.update({ where: historyKey, data: { state: 'unknown' } })
  assert.equal(unknown.vaultPersistenceState, 'saved')
  assert.deepEqual(unknown.securitySecretIds, [syntheticSecretId])
  await prisma.executorT3CommandReceipt.update({ where: historyKey, data: { state: 'rejected', rejectionCode: 'revoked' } })
  const pendingKey = { executorId_environmentId_commandId: { executorId: a.id, environmentId, commandId: 'deleted-secret:pending' } }
  await prisma.executorT3CommandReceipt.create({ data: { ...receipt,
    commandId: 'deleted-secret:pending', vaultPersistenceState: 'pending' } })
  await assert.rejects(prisma.executorT3CommandReceipt.update({ where: pendingKey,
    data: { vaultPersistenceState: 'saved', securitySecretIds: [syntheticSecretId],
      vaultBindings: [{ secretId: syntheticSecretId, fieldId: 'original-question:two', answerIndex: 0 }] } }),
  /T3_SECURITY_SECRET_REFERENCE_INVALID/)
  await prisma.executorT3CommandReceipt.update({ where: pendingKey, data: { state: 'unknown' } })
  assert.equal((await prisma.executorT3CommandReceipt.findUniqueOrThrow({ where: key })).vaultPersistenceState, 'saved')
  const now = new Date()
  const delivery = { executorId: a.id, environmentId, commandId: receipt.commandId, correlationId: 'correlation:two',
    connectionEpoch: 9007199254740993n, runtimeGeneration: 'generation:one', relayOrdinal: 17n,
    createdAt: now, expiresAt: new Date(now.getTime() + 60_000) }
  await prisma.executorT3Delivery.create({ data: delivery })
  await assert.rejects(prisma.executorT3Delivery.create({ data: delivery }), /Unique constraint/)
  await assert.rejects(prisma.executorT3Delivery.create({ data: { ...delivery, correlationId: 'expired',
    state: 'expired', payloadCiphertext: 'must-be-erased' } }), /t3_delivery_evidence/)
  assert.equal(await prisma.executorT3CommandReceipt.count({ where: { executorId: b.id, environmentId } }), 0)
  const otherEnvironment = `other:${suffix}`
  await prisma.executorT3Environment.create({ data: { executorId: b.id, environmentId: otherEnvironment } })
  const otherSessionId = randomUUID()
  await prisma.executorHostSession.create({ data: { executorId: b.id, sessionId: otherSessionId, ownerKey: `other:${suffix}`,
    title: 'Synthetic', agent: 'codex', root: 'synthetic', status: 'idle', reportedAt: now, requestedUntil: now } })
  await prisma.executorT3SessionSource.create({ data: { ...source, executorId: b.id,
    environmentId: otherEnvironment, sessionId: otherSessionId } })
  assert.equal(await prisma.executorT3SessionSource.count({ where: { executorId: { in: [a.id, b.id] },
    threadId: source.threadId } }), 2)
  await assert.rejects(prisma.executorT3SessionSource.create({ data: { ...source, executorId: b.id,
    sessionId: randomUUID(), threadId: 'wrong-environment' } }), /Foreign key constraint/)
})
