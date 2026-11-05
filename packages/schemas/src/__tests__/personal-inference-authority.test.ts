import { PersonalChatgptConnectIntentSchema, PersonalChatgptProfileStatusSchema,
  PersonalChatgptConsoleOperationSchema, PersonalChatgptLocalOperationSchema } from '@nessie/executor-protocol/personal-chatgpt-console'
import assert from 'node:assert/strict'
import { WorkerModelSnapshotSchema } from '../generic-workers.js'
import { test } from 'node:test'
import { LocalInferenceAttemptRequestSchema, ObservedLocalModelSchema } from '@nessie/executor-protocol/local-agent-inference'
import {
  isExecutorLocalWeightsSource, personalInferenceAuthorityDecision,
  sameExecutorInferenceSource, isPersonalInferenceBuiltin,
  type PersonalInferenceAuthority, type PersonalInferencePrincipal,
} from '@nessie/executor-protocol/personal-inference-authority'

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
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, personalBackgroundConsentRevision: 7 }).success, true)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, personalBackgroundConsentRevision: 0 }).success, false)
  assert.equal(isExecutorLocalWeightsSource(ObservedLocalModelSchema.parse(cloud)), false)
  assert.equal(isExecutorLocalWeightsSource({}), true)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, numCtxCap: null }).success, false)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...cloud, inferenceSource: {
    ...cloud.inferenceSource, processing: 'local_weights',
  } }).success, false)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...model, numCtxCap: 8192, maxOutputTokens: 1024 }).success, true)
  assert.equal(ObservedLocalModelSchema.safeParse({ ...model, numCtxCap: 8192, maxOutputTokens: 1024,
    personalBackgroundConsentRevision: 7 }).success, false)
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
  const noReasoning = LocalInferenceAttemptRequestSchema.parse({ ...cloud, thinking: false, reasoningEffort: 'none' })
  assert.equal(LocalInferenceAttemptRequestSchema.parse(JSON.parse(JSON.stringify(noReasoning))).reasoningEffort, 'none')
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...request, reasoningEffort: 'none' }).success, false)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, reasoningEffort: 'max' }).success, true)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...cloud, reasoningEffort: 'xhigh' }).success, true)
  assert.deepEqual(LocalInferenceAttemptRequestSchema.parse(cloud).personalAuthority, cloud.personalAuthority)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...request,
    numCtx: 8192, maxOutputTokens: 1024 }).success, true)
  assert.equal(LocalInferenceAttemptRequestSchema.safeParse({ ...request, numCtx: 8192, maxOutputTokens: 1024,
    reasoningEffort: 'max' }).success, false)
})


test('source equality keeps physical capacity separate from every cloud generation', () => {
  const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
    billingSource: 'personal_plan' as const, profileId: '00000000-0000-4000-8000-000000000001',
    accountGeneration: 2, consentRevision: 3 }
  assert.equal(sameExecutorInferenceSource(undefined, { kind: 'local_weights' }), true)
  assert.equal(sameExecutorInferenceSource(source, undefined), false)
  assert.equal(sameExecutorInferenceSource(source, { ...source }), true)
  for (const other of [{ ...source, accountGeneration: 3 }, { ...source, consentRevision: 4 },
    { ...source, profileId: '00000000-0000-4000-8000-000000000002' }]) {
    assert.equal(sameExecutorInferenceSource(source, other), false)
  }
})


test('personal worker assignment cannot shed authority or change a duplicated transport pin', () => {
  const pin = { version: 1, inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud',
    billingSource: 'personal_plan', profileId: '00000000-0000-4000-8000-000000000001',
    accountGeneration: 2, consentRevision: 3 }, personalAuthority: authority,
  provider: 'executor/chatgpt', modelName: 'chatgpt:gpt-6.1-sol', providerModelId: 'gpt-6.1-sol',
  modelDigest: 'a'.repeat(64), bindingId: '00000000-0000-4000-8000-000000000002', bindingRevision: 1,
  hostId: '00000000-0000-4000-8000-000000000003', hostEpoch: 1,
  contextWindowTokens: 1_050_000, naturalMaxOutputTokens: 128_000 }
  const model = { version: 1, lane: 'local', provider: pin.provider, model: pin.modelName, effort: 'max',
    personalInference: pin, localBindingId: pin.bindingId, localBindingRevision: pin.bindingRevision,
    localHostId: pin.hostId, localHostEpoch: pin.hostEpoch, localManifestDigest: pin.modelDigest,
    localContextWindowTokens: pin.contextWindowTokens }
  assert.equal(WorkerModelSnapshotSchema.safeParse(JSON.parse(JSON.stringify(model))).success, true)
  for (const override of [{ personalInference: undefined }, { localHostEpoch: 2 },
    { provider: 'local/ollama' }, { model: 'changed' }, { lane: 'cloud' }]) {
    assert.equal(WorkerModelSnapshotSchema.safeParse({ ...model, ...override }).success, false)
  }
})


test('only established personal assistant and agent designer builtin overlays are eligible', () => {
  assert.equal(isPersonalInferenceBuiltin({ systemManaged: true, agentKind: 'personal_assistant' }), true)
  assert.equal(isPersonalInferenceBuiltin({ systemManaged: true, agentKind: 'shared',
    systemSlug: 'agent-designer' }), true)
  for (const agent of [{ systemManaged: true, agentKind: 'shared', systemSlug: 'cfo' },
    { systemManaged: true, agentKind: 'shared', systemSlug: null },
    { systemManaged: false, agentKind: 'personal_assistant' },
    { systemManaged: true, agentKind: 'personal_assistant_fake' }]) {
    assert.equal(isPersonalInferenceBuiltin(agent), false)
  }
})


test('personal ChatGPT console transports are strict public intent/status, never OAuth or credentials', () => {
  const id = 'b518bb56-8077-4ad3-9dca-a80cfec12b84'
  const intent = { version: 1, kind: 'personal-chatgpt-connect', apiOrigin: 'https://selfhost.example',
    executorId: id, organizationId: id, teamId: id }
  assert.equal(PersonalChatgptConnectIntentSchema.safeParse(intent).success, true)
  for (const extra of [{ state: 'oauth-state' }, { code: 'oauth-code' }, { token: 'credential' },
    { authorizationUrl: 'https://auth.openai.com/authorize' }, { ownerEmail: 'duplicate@example.test' }]) {
    assert.equal(PersonalChatgptConnectIntentSchema.safeParse({ ...intent, ...extra }).success, false)
  }
  for (const apiOrigin of ['not a URL', 'https://user:secret@selfhost.example',
    'https://selfhost.example/other', 'https://selfhost.example#other']) {
    assert.equal(PersonalChatgptConnectIntentSchema.safeParse({ ...intent, apiOrigin }).success, false)
  }
  const publicStatus = { apiOrigin: intent.apiOrigin, executorId: id, organizationId: id, teamId: id,
    profileId: id, phase: 'unavailable', reason: 'runtime_update_required',
    planEnabled: false, hostExecutionRestricted: false, operationId: null }
  assert.equal(PersonalChatgptProfileStatusSchema.safeParse(publicStatus).success, true)
  assert.equal(PersonalChatgptProfileStatusSchema.safeParse({ ...publicStatus, refreshToken: 'secret' }).success, false)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ operation: 'start', intent }).success, true)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ operation: 'cancel', operationId: id }).success, true)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ operation: 'disconnect', intent }).success, false)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ operation: 'disconnect',
    intent: { ...intent, profileId: id } }).success, true)
  const background = { operation: 'background-consent', intent: { ...intent, profileId: id },
    enabled: true, expectedRevision: null }
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse(background).success, true)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ ...background, intent }).success, false)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ ...background, expectedRevision: 0 }).success, false)
  assert.equal(PersonalChatgptConsoleOperationSchema.safeParse({ ...background, accessToken: 'secret' }).success, false)
  assert.equal(PersonalChatgptLocalOperationSchema.safeParse({ operation: 'status' }).success, true)
  assert.equal(PersonalChatgptLocalOperationSchema.safeParse({ operation: 'start',
    acknowledgeHostRestriction: false }).success, true)
  for (const field of ['stateDirectory', 'accessToken', 'apiOrigin', 'teamId', 'organizationId']) {
    assert.equal(PersonalChatgptLocalOperationSchema.safeParse({ operation: 'status', [field]: id }).success, false)
  }
  assert.equal(PersonalChatgptLocalOperationSchema.safeParse({ operation: 'background-consent', profileId: id,
    enabled: true, expectedRevision: null }).success, true)
  assert.equal(PersonalChatgptLocalOperationSchema.safeParse({ operation: 'background-consent', profileId: id,
    enabled: true, expectedRevision: 0 }).success, false)
})
