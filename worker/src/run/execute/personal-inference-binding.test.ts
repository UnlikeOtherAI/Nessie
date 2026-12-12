import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { privateAgentHomeKey, LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/schemas'
import { prepareRunLocalInferenceSource } from './local-inference-source-authority.js'
import { resolvePersonalInferenceBinding } from './personal-inference-binding.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const fixture = (t: import('node:test').TestContext) => {
  const prior = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN; delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (prior.domain === undefined) delete process.env.UOA_DOMAIN; else process.env.UOA_DOMAIN = prior.domain
    if (prior.config === undefined) delete process.env.UOA_CONFIG_URL; else process.env.UOA_CONFIG_URL = prior.config
  })
  const owner = randomUUID(), org = randomUUID(), team = randomUUID(), agentId = randomUUID()
  const hostId = randomUUID(), bindingId = randomUUID(), runId = randomUUID(), profileId = randomUUID()
  const principal = { serverOrigin: 'http://127.0.0.1:5454',
    identityIssuer: 'http://127.0.0.1:5454/.well-known/nessie-local-identity',
    ownerUserId: owner, ownerSubject: `local:${owner}`, organizationId: org, teamId: team }
  const source = { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId, accountGeneration: 1, consentRevision: 1 }
  const agent = { id: agentId, visibility: 'private', ownerUserId: owner, teamId: team,
    systemManaged: false, agentKind: 'shared', systemSlug: null, provider: 'executor/chatgpt',
    model: 'chatgpt:gpt-6.1-sol', localInferenceBindingId: bindingId }
  const model = { inferenceSource: source, name: agent.model, providerModelId: 'gpt-6.1-sol',
    capabilities: ['text', 'tools'], manifestDigest: 'a'.repeat(64), numCtxCap: 1_050_000,
    maxOutputTokens: 128_000, remoteHost: null, remoteModel: null,
    reportedAt: new Date().toISOString(), sizeBytes: null }
  const delegation = { ...principal, uoaIdentity: null, id: randomUUID(), executorId: 'executor', publicKey: 'fixture-companion-key', profileId, revokedAt: null, receiptOnlyAt: null,
    expiresAt: new Date(Date.now() + 600_000), parentConnectionEpoch: 1n, publicKeyFingerprint: 'sha256:test' }
  let originOwner: string | null = owner
  let generation = 1
  let hostEpoch = 1
  let background = false
  let enabled = true, policyVersion = 0, membership = true
  const deps = { personalInferenceConfig: loadConfig({ argv: [], env: {} }), prisma: {
    $transaction: async () => { throw new Error('Read projection fixture does not mutate') },
    $queryRaw: async () => [],
    agent: { findFirst: async () => agent },
    agentLocalInferenceBinding: { findFirst: async () => ({ id: bindingId, revision: 1, hostId,
      modelName: model.name, manifestDigest: model.manifestDigest, numCtx: model.numCtxCap,
      inferenceSource: source, personalPrincipal: principal, policyVersion: 0, preparedEditorUserId: owner,
      preparedEditorTokenVersion: 0, preparedEditorUoaSubject: null, preparedEditorUoaIdentity: null }) },
    localInferenceHost: { findFirst: async () => ({ id: hostId, role: 'chatgpt', custodianUserId: owner,
      organizationId: org, personalTeamId: team, personalDelegationId: delegation.id,
        publicKey: delegation.publicKey, connectionEpoch: hostEpoch, lastSeenAt: new Date(),
      inventoryObservedAt: new Date(), inventory: [model], inferenceResourceId: 'resource',
      executorId: 'executor', personalDelegation: delegation, personalProfileId: profileId,
      publicKeyFingerprint: delegation.publicKeyFingerprint }) },
    localInferenceResource: { findFirst: async () => ({
      inferenceSource: { ...source, accountGeneration: generation },
    }) },
    executor: { findFirst: async () => ({ activeConnectionEpoch: 1n, machinePublicKey: null, organizationId: org,
      pairingTeamId: team, pairingOwnerUserId: owner }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null, tokenVersion: 0 }) },
    team: { findFirst: async () => ({ id: team, externalOrgId: null, externalTeamId: null }) },
    teamMember: { findFirst: async () => ({ userId: owner }) },
    localInferencePolicyVersion: { findUnique: async () => ({ version: policyVersion }) },
    organizationMember: { findFirst: async () => membership ? { id: owner } : null },
    scopedSetting: { findMany: async () => [{ key: LOCAL_INFERENCE_ENABLED_SETTING_KEY,
      scope: 'organization', value: enabled, locked: false, updatedAt: new Date() }] },
    inferenceModel: { findMany: async () => [] },
    teamInferenceModelAvailability: { findMany: async () => [] },
    run: { findFirst: async () => ({ id: runId, threadId: 'thread', triggerId: background ? 'schedule' : null,
      triggerMessageId: 'message', thread: { channel: { organizationId: org, systemChannelType: null,
        dmKey: privateAgentHomeKey({ organizationId: org, ownerUserId: owner, agentId }),
        members: originOwner ? [{ userId: originOwner }] : [{ userId: owner }, { userId: randomUUID() }] } } }) },
    message: { findFirst: async () => ({ id: 'message' }) },
  } } as unknown as ExecutionDependencies
  const context = { agent, channel: { organizationId: org, owningTeamId: team },
    soleReaderUserId: owner, run: { id: runId } } as unknown as RunContext
  return { deps, context, agent, setOrigin: (value: string | null) => { originOwner = value },
    replaceAccount: () => { generation++ }, disable: () => { enabled = false },
    bumpPolicyVersion: () => { policyVersion++ }, revokeMembership: () => { membership = false },
    background: () => { background = true }, reconnect: () => { hostEpoch++ } }
}

test('personal run admission refuses changed defaults, shared origins and withdrawn generation', async (t) => {
  const f = fixture(t)
  await prepareRunLocalInferenceSource(f.deps, f.context, { bindingId: f.agent.localInferenceBindingId,
    ownerUserId: f.agent.ownerUserId, teamId: f.agent.teamId, editorWasBound: false })
  const admitted = await resolvePersonalInferenceBinding(f.deps, f.context)
  assert.equal(admitted?.kind, 'local')
  if (admitted?.kind !== 'local') return assert.fail('personal admission required')
  assert.equal(admitted.binding.maxOutputTokens, 128_000)
  f.context.run.personalInferenceSnapshot = admitted.binding.personalInference
  f.agent.provider = 'deployment-provider'
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
  f.agent.provider = 'executor/chatgpt'
  f.setOrigin(null)
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
  f.setOrigin(f.agent.ownerUserId)
  f.replaceAccount()
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
})

test('background work without explicit durable owner authorization never inherits the personal plan', async (t) => {
  const f = fixture(t)
  f.background()
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
})

test('a personal source remains pinned to its admitted host epoch after reconnect', async (t) => {
  const f = fixture(t)
  const admitted = await resolvePersonalInferenceBinding(f.deps, f.context)
  if (admitted?.kind !== 'local') return assert.fail('personal admission required')
  f.context.run.personalInferenceSnapshot = admitted.binding.personalInference
  f.reconnect()
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
})


test('disabling executor inference or revoking membership fences a saved personal run', async (t) => {
  for (const revoke of ['disable', 'revokeMembership'] as const) {
    const f = fixture(t)
    const admitted = await resolvePersonalInferenceBinding(f.deps, f.context)
    if (admitted?.kind !== 'local') return assert.fail('personal admission required')
    f.context.run.personalInferenceSnapshot = admitted.binding.personalInference
    f[revoke]()
    assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
  }
})

test('an unrelated local-model settings save leaves a saved personal choice standing', async (t) => {
  const f = fixture(t)
  const admitted = await resolvePersonalInferenceBinding(f.deps, f.context)
  if (admitted?.kind !== 'local') return assert.fail('personal admission required')
  f.context.run.personalInferenceSnapshot = admitted.binding.personalInference
  f.bumpPolicyVersion()
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'local')
})
