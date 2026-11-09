import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { decodeExecutorT3Request } from '@nessie/schemas/t3-session'
import { consumeT3OperationAdmission, consumeT3NativeEffectAdmission, t3OperationPurpose,
  captureT3OperationReference, supportsT3ActorFiniteOperation,
  lockT3OperationAdmissions, readT3OperationReferenceStatus,
  admitT3UiOperationTarget,
  type T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { t3ActorTargetScopes, matchesT3SourceScope } from '../src/t3-session/authorization/actor-operation-authority.js'
import { consumeT3ActorToolGrant } from '../src/t3-session/authorization/actor-tool-grant.js'
import { isT3UiReadActor } from '../src/t3-session/authorization/ui-read-policy.js'
import { captureT3CredentialReference,
  type T3AuthenticatedCredential } from '../src/t3-session/authorization/credential-access.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import { captureT3InitiationReference, createT3GatewayInitiation,
  type T3OperationInitiation } from '../src/t3-session/authorization/operation-initiation.js'

test('original vcs.listRefs refresh is classified as a command despite the historical ledger receipt field', () => {
  const base = { transportVersion: 1, protocolVersion: 2,
    sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0', executorId: randomUUID(),
    environmentId: 'exact:environment', connectionEpoch: '9007199254740993', runtimeGeneration: 'synthetic',
    correlationId: randomUUID(), relayOrdinal: 0, kind: 'request', method: 'vcs.listRefs' }
  assert.equal(t3OperationPurpose(decodeExecutorT3Request({ ...base, commandId: randomUUID(), input: { cwd: '/synthetic', refresh: true } })), 'command')
  assert.equal(t3OperationPurpose(decodeExecutorT3Request({ ...base, input: { cwd: '/synthetic', refresh: false } })), 'read')
})

test('serialized or caller-created objects cannot supply the in-process credential or operation brand', async () => {
  assert.throws(() => captureT3CredentialReference({ familyId: randomUUID(), credentialId: randomUUID() } as T3AuthenticatedCredential), { code: 'T3_ENVIRONMENT_CREDENTIAL_INVALID' })
  const forged = { actor: {}, reference: {}, deadline: new Date(Date.now() + 60_000).toISOString(),
    requestDigest: 'a'.repeat(64), request: {}, targets: [], purpose: 'command' } as unknown as T3OperationAdmission
  const unusedDb = {} as T3CredentialDb
  assert.throws(() => captureT3OperationReference(forged), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  await assert.rejects(lockT3OperationAdmissions(unusedDb, [forged]), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  await assert.rejects(lockT3OperationAdmissions(unusedDb, Array(65).fill(forged)),
    { code: 'T3_ENVIRONMENT_REQUEST_INVALID' })
  await assert.rejects(consumeT3OperationAdmission(unusedDb, forged), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  await assert.rejects(consumeT3NativeEffectAdmission(unusedDb, forged,
    { providerSessionId: 'claimed' } as Parameters<typeof consumeT3NativeEffectAdmission>[2]),
    { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
})

test('protected reference status rejects malformed relay JSON before any database access', async () => {
  for (const value of [null, [], { kind: 'actor' }, { version: 1, kind: 'socket', familyId: 'not-a-uuid' }]) {
    assert.deepEqual(await readT3OperationReferenceStatus({} as T3CredentialDb, value),
      { current: false, expiresAt: null })
  }
})

test('unlocked socket status follows the consumed ticket parent, family and captured human', async () => {
  const familyId = randomUUID(), accessId = randomUUID(), socketId = randomUUID()
  const actor = { actor: { actorType: 'user' as const, actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } }
  const family = { id: familyId, userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId, humanAuthority: actor, expiresAt: new Date(Date.now() + 600_000),
    revokedAt: null as Date | null }
  const access = { id: accessId, familyId, kind: 'access', parentId: null, consumedAt: null,
    expiresAt: new Date(Date.now() + 60_000), revokedAt: null as Date | null }
  const socket = { id: socketId, familyId, kind: 'socket', parentId: accessId, consumedAt: new Date(),
    expiresAt: new Date(Date.now() - 1000), revokedAt: null as Date | null }
  // This fixture models protected persisted rows only, not positive human/source admission.
  const tx = { executorT3CredentialFamily: { findUnique: async ({ where }: { where: { id: string } }) =>
    where.id === familyId ? family : null },
  executorT3Credential: { findUnique: async ({ where }: { where: { id: string } }) =>
    where.id === accessId ? access : where.id === socketId ? socket : null },
  $queryRaw: () => { throw new Error('Status must not acquire a row lock') },
  } as unknown as T3CredentialDb
  const reference = { version: 1, kind: 'socket', familyId, credentialId: socketId, humanAuthority: actor }
  assert.deepEqual(await readT3OperationReferenceStatus(tx, reference), { current: true, expiresAt: access.expiresAt })
  access.revokedAt = new Date()
  assert.equal((await readT3OperationReferenceStatus(tx, reference)).current, false)
  access.revokedAt = null
  family.revokedAt = new Date()
  assert.equal((await readT3OperationReferenceStatus(tx, reference)).current, false)
  family.revokedAt = null
  assert.equal((await readT3OperationReferenceStatus(tx, { ...reference, humanAuthority: {
    ...actor, tenant: { ...actor.tenant, teamId: randomUUID() },
  } })).current, false)
  access.expiresAt = new Date(Date.now() - 1000)
  assert.equal((await readT3OperationReferenceStatus(tx, reference)).current, false)
})

test('multiple actor thread targets remain separate exact scopes and never imply whole-source access', () => {
  assert.equal(matchesT3SourceScope({ kind: 'thread', threadId: 'exact:a' },
    { threadId: 'exact:a', kind: 'thread' }), true, 'JSONB object key order is not an authority change')
  assert.equal(matchesT3SourceScope({ kind: 'thread', threadId: 'exact:a' },
    { kind: 'environment' }), false)
  assert.deepEqual(t3ActorTargetScopes({ executorId: randomUUID(), environmentId: 'env:original', targets: [
    { kind: 'thread', id: 'thread:z', scope: 'existing' },
    { kind: 'thread', id: 'thread:a', scope: 'existing' },
    { kind: 'thread', id: 'thread:z', scope: 'existing' },
  ] }), [{ kind: 'thread', threadId: 'thread:a' }, { kind: 'thread', threadId: 'thread:z' }])
  assert.throws(() => t3ActorTargetScopes({ executorId: randomUUID(), environmentId: 'env:original', targets: [
    { kind: 'thread', id: 'thread:a', scope: 'existing', environmentId: 'env:foreign' },
  ] }), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  assert.throws(() => t3ActorTargetScopes({ executorId: randomUUID(), environmentId: 'env:original', targets: [
    { kind: 'workspace', id: '/claimed/source', scope: 'resolve' },
  ] }), { code: 'T3_ENVIRONMENT_TARGET_AUTHORITY_UNBOUND' })
})

test('finite actor policy support excludes streams, unresolved resource targets and native execution', () => {
  for (const method of ['orchestration.getArchivedShellSnapshot', 'orchestration.getThreadFamily',
    'orchestration.getThreadTitles', 'orchestration.getThreadProjection', 'orchestration.searchThread',
    'orchestration.shellSnapshot', 'orchestration.getOlderSettledThreads']) {
    assert.equal(supportsT3ActorFiniteOperation(method), true)
  }
  for (const method of ['orchestration.subscribeThread', 'orchestration.getTurnItem',
    'orchestration.launchThread', 'orchestration.getWorktreeThreadIds', 'orchestration.dispatchCommand']) {
    assert.equal(supportsT3ActorFiniteOperation(method), false)
  }
})

test('a family catalog read requires whole-source authority while retaining its exact target', () => {
  const input = { executorId: randomUUID(), environmentId: 'exact/environment',
    targets: [{ kind: 'thread' as const, id: 'original/root', scope: 'existing' as const }] }
  assert.deepEqual(t3ActorTargetScopes({ ...input, operation: { method: 'orchestration.getThreadFamily' } }),
    [{ kind: 'environment' }])
  assert.deepEqual(t3ActorTargetScopes({ ...input, operation: { method: 'orchestration.getThreadProjection' } }),
    [{ kind: 'thread', threadId: 'original/root' }])
})

test('caller-supplied provenance cannot establish trusted initiation', () => {
  assert.throws(() => captureT3InitiationReference({ provenance: { createdBy: 'user', creationSource: 'web' } } as T3OperationInitiation), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  assert.throws(() => createT3GatewayInitiation({ actor: { actor: { actorType: 'user', actorId: 'claimed' } } } as T3AuthenticatedCredential), { code: 'T3_ENVIRONMENT_CREDENTIAL_INVALID' })
})

test('the UI structural read branch cannot waive MCP policy or admit delegated and command actors', async () => {
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } }
  const operation = { method: 'orchestration.getThreadTitles' } as const
  const noDb = {} as T3CredentialDb
  assert.equal(isT3UiReadActor(actor, 'read', operation), true, 'structural restriction only, not source admission')
  assert.equal(await consumeT3ActorToolGrant(noDb, actor, 'read', operation, 'gateway'), null)
  await assert.rejects(consumeT3ActorToolGrant(noDb, actor, 'read', operation),
    { code: 'CODING_SESSION_ACTOR_GRANT_REQUIRED' }, 'ordinary MCP cannot fall into UI authority')
  for (const change of [{ agentId: randomUUID() }, { agentCredentialId: randomUUID() },
    { effectiveUserId: randomUUID() }, { machinePurpose: 'agent.reminder' as const },
    { ticketWorkId: randomUUID() }, { taskId: randomUUID() }, { toolId: 'claimed' }]) {
    const delegated = { ...actor, actionContext: { ...actor.actionContext, ...change } }
    assert.equal(isT3UiReadActor(delegated, 'read', operation), false)
    await assert.rejects(consumeT3ActorToolGrant(noDb, delegated, 'read', operation, 'gateway'),
      { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  }
  assert.equal(isT3UiReadActor(actor, 'command', operation), false)
  assert.equal(isT3UiReadActor(actor, 'read', { method: 'orchestration.subscribeThread' }), false)
  assert.equal(isT3UiReadActor(actor, 'read', { method: 'orchestration.launchThread' }), false)
  assert.equal(isT3UiReadActor(actor, 'read', { ...operation, command: 'thread.stop' }), false)
})

test('the actual UI routing producer refuses a user DTO without canonical human admission', async () => {
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID(),
      uoaIdentity: { subject: 'unadmitted', organizationId: randomUUID(), teamId: randomUUID(),
        tokenVersion: 1, assuranceCredentialId: randomUUID() } } }
  const services = { prisma: {}, publicOrigin: 'https://api.nessie.test' } as
    Parameters<typeof admitT3UiOperationTarget>[0]
  await assert.rejects(admitT3UiOperationTarget(services, actor, { executorId: randomUUID(),
    environmentId: 'original:environment', targets: [], purpose: 'read',
    operation: { method: 'orchestration.getArchivedShellSnapshot' } }, AbortSignal.timeout(1000)),
  { code: 'T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE' })
})
