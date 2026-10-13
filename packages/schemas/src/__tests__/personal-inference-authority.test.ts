import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LocalInferenceAttemptRequestSchema, ObservedLocalModelSchema } from '../local-agent-inference.js'
import {
  isExecutorLocalWeightsSource, personalInferenceAuthorityDecision,
  type PersonalInferenceAuthority, type PersonalInferencePrincipal,
} from '../personal-inference-authority.js'

const principal: PersonalInferencePrincipal = {
  serverOrigin: 'https://selfhost.example', identityIssuer: 'https://identity.example',
  organizationId: 'org', teamId: 'team', ownerUserId: 'owner', ownerSubject: 'subject',
}
const authority: PersonalInferenceAuthority = {
  principal, agent: { kind: 'private', id: 'agent', ownerUserId: 'owner', teamId: 'team' },
  origin: { kind: 'interactive', requestingUserId: 'owner', rootRunId: 'root' },
  runId: 'run', rootRunId: 'root', soleReaderUserId: 'owner',
}

test('private custom agents and sole-reader builtin overlays share one owner gate', () => {
  assert.equal(personalInferenceAuthorityDecision(authority, principal).allowed, true)
  assert.equal(personalInferenceAuthorityDecision({ ...authority, agent: {
    kind: 'builtin_private_overlay', id: 'assistant', scopeUserId: 'owner', soleReaderUserId: 'owner', teamId: 'team',
  } }, principal).allowed, true)
})

test('ownership alone, shared origins, cross-team and cross-server identities grant no quota', () => {
  const invalid = [
    { ...authority, agent: { ...authority.agent, kind: 'team' } },
    { ...authority, agent: { ...authority.agent, ownerUserId: 'other' } },
    { ...authority, agent: { ...authority.agent, teamId: 'other-team' } },
    { ...authority, soleReaderUserId: 'other' },
    { ...authority, origin: { ...authority.origin, requestingUserId: 'other' } },
    { ...authority, rootRunId: 'another-root' },
    { ...authority, principal: { ...principal, serverOrigin: 'https://other.example' } },
    { ...authority, principal: { ...principal, identityIssuer: 'https://another-issuer.example' } },
    { ...authority, principal: { ...principal, ownerSubject: 'other' } },
    null,
  ]
  for (const value of invalid) assert.equal(personalInferenceAuthorityDecision(value, principal).allowed, false)
})

test('background authority binds explicit automation authorization and exact local consent revision', () => {
  const background = { ...authority, origin: {
    kind: 'background', authorizingUserId: 'owner', automationId: 'automation', authorizationRevision: 4,
    rootRunId: 'root', backgroundConsentRevision: 2,
  } }
  assert.equal(personalInferenceAuthorityDecision(background, principal).allowed, false)
  assert.equal(personalInferenceAuthorityDecision(background, principal, 1).allowed, false)
  assert.equal(personalInferenceAuthorityDecision(background, principal, 2).allowed, true)
  assert.equal(personalInferenceAuthorityDecision({ ...background, origin: {
    ...background.origin, authorizingUserId: 'other',
  } }, principal, 2).allowed, false)
})

test('cloud capacities are separate from local weight bounds and need explicit source/account pins', () => {
  const model = {
    capabilities: ['text', 'tools'], manifestDigest: 'a'.repeat(64), name: 'gpt-6.1-sol',
    numCtxCap: 1_050_000, maxOutputTokens: 128_000, sizeBytes: null,
    remoteHost: null, remoteModel: null, reportedAt: '2026-10-13T12:00:00.000Z',
  }
  assert.equal(ObservedLocalModelSchema.safeParse(model).success, false)
  const cloud = { ...model, providerModelId: 'gpt-6.1-sol', inferenceSource: {
    kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 3, consentRevision: 2,
  } }
  assert.equal(ObservedLocalModelSchema.safeParse(cloud).success, true)
  assert.equal(isExecutorLocalWeightsSource(ObservedLocalModelSchema.parse(cloud)), false)
  assert.equal(isExecutorLocalWeightsSource({}), true)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, numCtxCap: null }).success, false)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, inferenceSource: {
    ...cloud.inferenceSource, processing: 'local_weights',
  } }).success, false)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...model, numCtxCap: 8192, maxOutputTokens: 1024 }).success, true)
})

test('cloud attempts retain signed private authority and provider capacities without widening local attempts', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const request = { attemptId: id, bindingId: id, bindingRevision: 1, deadlineAt: '2026-10-13T12:00:00.000Z',
    hostEpoch: 1, hostId: id, invocationId: 'invocation', messages: [], modelDigest: 'a'.repeat(64),
    modelName: 'gpt-6.1-sol', numCtx: 1_050_000, maxOutputTokens: 128_000,
    protocolVersion: 1, runId: id, runFence: 'fence', tools: [],
  }
  const cloud = { ...request, inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud',
    billingSource: 'personal_plan', profileId: id, accountGeneration: 1, consentRevision: 1 },
    personalAuthority: { ...authority, runId: id },
  }
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse(request).success, false)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, personalAuthority: undefined }).success, false)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, personalAuthority: authority }).success, false)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse(cloud).success, true)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, reasoningEffort: 'max' }).success, true)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, reasoningEffort: 'xhigh' }).success, true)
  assert.deepEqual(LocalInferenceAttemptRequestSchema.parse(cloud).personalAuthority, cloud.personalAuthority)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...request,
    numCtx: 8192, maxOutputTokens: 1024 }).success, true)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...request, numCtx: 8192, maxOutputTokens: 1024,
    reasoningEffort: 'max' }).success, false)
})
