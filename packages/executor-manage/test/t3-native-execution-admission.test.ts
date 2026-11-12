import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { captureT3NativeExecutionAdmission, T3NativeExecutionPhaseInputSchema,
  consumeT3NativeExecutionAdmission, type T3NativeExecutionAdmission,
} from '../src/t3-session/authorization/native-execution-admission.js'
import { captureT3NativeExecutionInspection, consumeT3NativeExecutionInspectionInitiator,
  type T3NativeExecutionInspection } from '../src/t3-session/authorization/native-execution-inspection.js'
import { consumeT3OperationInspectionSource,
  type T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { requireT3InspectionTargets } from '../src/t3-session/authorization/operation-inspection-policy.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import type { T3ActorOperationReference } from '../src/t3-session/authorization/actor-operation-authority.js'
import { matchesT3ReceiptInitiatorReference } from '../src/t3-session/authorization/inspection-retry-policy.js'
import { consumeT3LaunchReceiptAuthority } from '../src/t3-session/authorization/launch-receipt-authority.js'
import { requireT3NativeProcessPurpose } from '../src/t3-session/authorization/native-process-policy.js'
import { decodeExecutorT3Request } from '@nessie/schemas/t3-session'
import { T3_EXECUTION_FRAME_PREPARATION_DOMAIN } from '@nessie/schemas/t3-session'
import { T3NativeExecutionFrameInputSchema, consumeT3NativeExecutionFrameAdmission,
  captureT3NativeExecutionFrameAdmission, type T3NativeExecutionFrameAdmission,
} from '../src/t3-session/authorization/native-execution-frames.js'

test('native signer boundaries reject forged seals before database access', async () => {
  const db = {} as T3CredentialDb
  const admission = { mode: 'inspection', request: {}, reference: {}, targets: [],
    deadline: new Date(Date.now() + 10000).toISOString() } as unknown as T3OperationAdmission
  assert.throws(() => captureT3NativeExecutionAdmission({ reservationId: 'a'.repeat(64), phase: 'reserve',
    expiresAt: admission.deadline } as T3NativeExecutionAdmission), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  assert.throws(() => captureT3NativeExecutionInspection({ inspectionId: 'a'.repeat(64),
    expiresAt: admission.deadline } as T3NativeExecutionInspection), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  const changed = { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' }
  await assert.rejects(consumeT3OperationInspectionSource(db, admission), changed)
  await assert.rejects(consumeT3LaunchReceiptAuthority(db, admission, { version: 1 }), changed)
  await assert.rejects(consumeT3NativeExecutionInspectionInitiator(db, admission, 'a'.repeat(64)), changed)
  await assert.rejects(consumeT3NativeExecutionAdmission(db, admission,
    { phase: 'reserve', graphId: 'a'.repeat(64) }), changed)
  assert.throws(() => captureT3NativeExecutionFrameAdmission({ frameId: 'a'.repeat(64),
    reservationId: 'b'.repeat(64), expiresAt: admission.deadline } as T3NativeExecutionFrameAdmission),
  { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  await assert.rejects(consumeT3NativeExecutionFrameAdmission(db, admission, {
    reservationId: 'a'.repeat(64), frameReceipt: { domain: T3_EXECUTION_FRAME_PREPARATION_DOMAIN,
      keyId: 'b'.repeat(64), payload: '{}', signature: Buffer.alloc(64).toString('base64url') },
  }), changed)
})

test('frame selectors accept only an independent receipt, never caller-selected bytes or binding', () => {
  const input = { reservationId: 'a'.repeat(64), frameReceipt: { domain: T3_EXECUTION_FRAME_PREPARATION_DOMAIN,
    keyId: 'b'.repeat(64), payload: '{}', signature: Buffer.alloc(64).toString('base64url') } }
  assert.equal(T3NativeExecutionFrameInputSchema.safeParse(input).success, true)
  for (const field of ['binding', 'frame', 'frameSha256', 'providerSessionId', 'nativeId', 'processPurpose',
    'child', 'nonce', 'expiresAtMs', 'method', 'bytes']) {
    assert.equal(T3NativeExecutionFrameInputSchema.safeParse({ ...input, [field]: 'caller-selected' }).success, false)
  }
  assert.equal(T3NativeExecutionFrameInputSchema.safeParse({ reservationId: input.reservationId,
    frame: { method: 'initialize', frameSha256: `sha256:${'c'.repeat(64)}` } }).success, false)
})

test('receipt comparison excludes saved actor expiry but retains actor, source, operation and origin', () => {
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() },
    actionContext: { requestId: 'current', agentId: randomUUID(), effectiveUserId: randomUUID() } })
  const initiation = { version: 1 as const, entrypoint: 'mcp' as const,
    actorType: 'agent' as const, actorId: actor.actor.actorId }
  const current: T3ActorOperationReference = { version: 1, kind: 'actor', actor, initiation,
    purpose: 'command', operation: { method: 'orchestration.launchThread' },
    expiresAt: new Date(Date.now() + 60_000).toISOString(), target: {
      executorId: randomUUID(), environmentId: 'original:environment', routeKey: randomUUID(),
      publicOrigin: 'https://nessie.test', sources: [{ scope: { kind: 'environment' },
        sourceBinding: 'original-source-grant-and-generation', connectionEpoch: '4', authorizationRevision: 3 }],
    } }
  const original = { ...structuredClone(current), expiresAt: new Date(0).toISOString() }
  const saved = { version: 1, credential: original, initiation }
  const matches = (value: unknown) => matchesT3ReceiptInitiatorReference(current, actor, initiation, value)
  assert.equal(matches(saved), true, 'comparison only; this result cannot supply a sealed admission')
  assert.equal(matches({ ...saved, credential: { ...original, expiresAt: 'invalid' } }), false)
  assert.equal(matches({ ...saved, initiation: { ...initiation, entrypoint: 'gateway' } }), false)
  assert.equal(matches({ ...saved, credential: { ...original, purpose: 'read' } }), false)
  assert.equal(matches({ ...saved, credential: { ...original,
    operation: { method: 'orchestration.getThreadTitles' } } }), false)
  assert.equal(matches({ ...saved, credential: { ...original, target: { ...original.target,
    environmentId: 'another-source' } } }), false)
  assert.equal(matches({ ...saved, credential: { ...original, target: { ...original.target,
    sources: [{ ...original.target.sources[0], sourceBinding: 'replacement-grant' }] } } }), false)
  assert.equal(matches({ ...saved, credential: { ...original, actor: { ...actor,
    actionContext: { ...actor.actionContext, agentId: randomUUID() } } } }), false)
  assert.equal(matches({ ...saved, credential: { ...original, actor: { ...actor,
    tenant: { ...actor.tenant, teamId: randomUUID() } } } }), false)
  const credential = { version: 1 as const, kind: 'socket' as const, familyId: randomUUID(),
    credentialId: randomUUID(), humanAuthority: actor }
  const credentialSaved = { version: 1, credential, initiation }
  assert.equal(matchesT3ReceiptInitiatorReference(credential, actor, initiation, credentialSaved), true)
  assert.equal(matchesT3ReceiptInitiatorReference({ ...credential, credentialId: randomUUID() },
    actor, initiation, credentialSaved), false, 'receipt reads do not reconcile credential rotation')
})

test('phase selectors cannot carry caller-provided native identity, homes, graph evidence or launch digest', () => {
  const reserve = { phase: 'reserve', graphId: 'a'.repeat(64) }
  assert.equal(T3NativeExecutionPhaseInputSchema.safeParse(reserve).success, true)
  for (const field of ['providerSessionId', 'nativeId', 'threadId', 'actorReference', 'launchDigest',
    'sourceEvidenceDigest', 'credentialBindingId', 'continuationHomeKey', 'historyHomeKey', 'approved']) {
    assert.equal(T3NativeExecutionPhaseInputSchema.safeParse({ ...reserve, [field]: 'invented' }).success, false)
  }
  assert.equal(T3NativeExecutionPhaseInputSchema.safeParse({ phase: 'launch',
    reservationId: 'a'.repeat(64), launchDigest: `sha256:${'b'.repeat(64)}` }).success, false)
})

test('prospective inspection retains every original target but never crosses environment authority', () => {
  const targets = [{ kind: 'workspace' as const, id: '/actual-original-path', scope: 'resolve' as const },
    { kind: 'thread' as const, id: 'original:thread', scope: 'create' as const }]
  requireT3InspectionTargets('source:environment', targets)
  assert.throws(() => requireT3InspectionTargets('source:environment', [
    ...targets, { kind: 'thread', id: 'remote:thread', scope: 'existing', environmentId: 'remote:environment' },
  ]), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  assert.throws(() => requireT3InspectionTargets('source:environment', [
    { kind: 'environment', id: 'remote:environment', scope: 'existing' },
  ]), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
})

test('launch provider authority cannot become history read or thread fork through process purpose or reuse', () => {
  const commandId = randomUUID()
  const request = decodeExecutorT3Request({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0', executorId: randomUUID(),
    environmentId: 'source:environment', connectionEpoch: '1', runtimeGeneration: 'synthetic',
    correlationId: randomUUID(), relayOrdinal: 0, kind: 'request', method: 'orchestration.launchThread', commandId,
    input: { commandId, projectId: randomUUID(), title: 'Original launch', reuseExistingThread: true,
      threadId: randomUUID(), modelSelection: { instanceId: 'claude', model: 'claude-sonnet-4-5' },
      runtimeMode: 'full-access', interactionMode: 'default', workspaceStrategy: { type: 'root' } } })
  requireT3NativeProcessPurpose(request, 'provider')
  for (const purpose of ['claude-history-read', 'claude-history-fork'] as const) {
    assert.throws(() => requireT3NativeProcessPurpose(request, purpose), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  }
})
