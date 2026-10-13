import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { settleLocalInferenceAttemptAdmission } from '../src/local-inference-resource-admission.js'

const fixture = (cloud = true) => {
  const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
    billingSource: 'personal_plan' as const, profileId: '00000000-0000-4000-8000-000000000001',
    accountGeneration: 2, consentRevision: 3 }
  const resource = { inferenceSource: cloud ? source : null, healthReason: null as string | null }
  const admission = { id: 'admission', resourceId: 'resource', fence: 'fence', runId: 'run',
    attemptId: 'original' as string | null, state: 'running', confirmedAt: null as Date | null }
  const original = { id: 'original', acceptedAt: new Date(), resourceAdmissionId: admission.id, runId: admission.runId,
    inferenceSource: resource.inferenceSource, personalTransportReleasedAt: null as Date | null,
    personalProviderTerminatedAt: null as Date | null }
  const tx = { $queryRaw: async () => [],
    localInferenceResource: { findUnique: async () => resource,
      update: async (input: { data: object }) => Object.assign(resource, input.data) },
    inferenceResourceAdmission: { findUnique: async () => admission,
      update: async (input: { data: object }) => Object.assign(admission, input.data), count: async () => 0 },
    localInferenceAttempt: { findUnique: async () => original,
      updateMany: async (input: { where: Record<string, unknown>; data: object }) => {
        const field = 'personalProviderTerminatedAt' in input.where
          ? 'personalProviderTerminatedAt' : 'personalTransportReleasedAt'
        if (original[field] !== null) return { count: 0 }
        Object.assign(original, input.data); return { count: 1 }
      } },
    run: { findUnique: async () => ({ inferenceResourceAdmissionId: null }) },
  } as unknown as Prisma.TransactionClient
  const receipt = { admissionId: admission.id, resourceId: admission.resourceId,
    fence: admission.fence, attemptId: original.id, confirmed: false,
    ...(cloud ? { inferenceSource: source } : {}) }
  return { tx, receipt, original, admission, resource }
}

test('cloud false releases transport; true never clears a newer slot or downgrades provider proof', async () => {
  const f = fixture()
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, f.receipt), true)
  assert.equal(f.admission.state, 'released')
  assert.ok(f.original.personalTransportReleasedAt)
  assert.equal(f.original.personalProviderTerminatedAt, null)
  f.admission.attemptId = 'newer'; f.admission.state = 'running'
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, { ...f.receipt, confirmed: true }), true)
  const terminalProof = f.original.personalProviderTerminatedAt
  assert.ok(terminalProof)
  assert.equal(f.admission.attemptId, 'newer')
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, f.receipt), true)
  assert.equal(f.original.personalProviderTerminatedAt, terminalProof)
  assert.equal(f.admission.state, 'running')
})

test('cloud requires exact source/fence/original association', async () => {
  const f = fixture()
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, { ...f.receipt, inferenceSource: undefined }), false)
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, { ...f.receipt, fence: 'other' }), false)
  f.original.runId = 'other-run'
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, f.receipt), false)
  assert.equal(f.admission.state, 'running')
  assert.equal(f.original.personalTransportReleasedAt, null)
})

test('physical false preserves uncertain capacity', async () => {
  const f = fixture(false)
  assert.equal(await settleLocalInferenceAttemptAdmission(f.tx, f.receipt), true)
  assert.equal(f.admission.state, 'uncertain')
  assert.equal(f.resource.healthReason, 'termination_uncertain')
  assert.equal(f.original.personalTransportReleasedAt, null)
})
