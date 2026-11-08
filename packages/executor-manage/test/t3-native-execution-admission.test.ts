import assert from 'node:assert/strict'
import test from 'node:test'
import { captureT3NativeExecutionAdmission, T3NativeExecutionPhaseInputSchema,
  consumeT3NativeExecutionAdmission, type T3NativeExecutionAdmission,
} from '../src/t3-session/authorization/native-execution-admission.js'
import { captureT3NativeExecutionInspection, consumeT3NativeExecutionInspectionInitiator,
  type T3NativeExecutionInspection } from '../src/t3-session/authorization/native-execution-inspection.js'
import { consumeT3OperationInspectionSource,
  type T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { requireT3InspectionTargets } from '../src/t3-session/authorization/operation-inspection-policy.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'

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
  await assert.rejects(consumeT3NativeExecutionInspectionInitiator(db, admission, 'a'.repeat(64)), changed)
  await assert.rejects(consumeT3NativeExecutionAdmission(db, admission,
    { phase: 'reserve', graphId: 'a'.repeat(64) }), changed)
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
