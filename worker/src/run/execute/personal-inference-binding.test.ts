import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { privateAgentHomeKey } from '@nessie/schemas'
import { resolvePersonalInferenceBinding } from './personal-inference-binding.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const fixture = () => {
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
    maxOutputTokens: 128_000, remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: null }
  const delegation = { ...principal, profileId, revokedAt: null, receiptOnlyAt: null,
    expiresAt: new Date(Date.now() + 600_000), parentConnectionEpoch: 1n, publicKeyFingerprint: 'sha256:test' }
  let originOwner: string | null = owner
  let generation = 1
  let background = false
  const deps = { personalInferenceConfig: loadConfig({ argv: [], env: {} }), prisma: {
    agent: { findFirst: async () => agent },
    agentLocalInferenceBinding: { findFirst: async () => ({ id: bindingId, revision: 1, hostId,
      modelName: model.name, manifestDigest: model.manifestDigest, numCtx: model.numCtxCap,
      inferenceSource: source, personalPrincipal: principal }) },
    localInferenceHost: { findFirst: async () => ({ id: hostId, connectionEpoch: 1, lastSeenAt: new Date(),
      inventoryObservedAt: new Date(), inventory: [model], inferenceResourceId: 'resource',
      executorId: 'executor', personalDelegation: delegation, personalProfileId: profileId,
      publicKeyFingerprint: delegation.publicKeyFingerprint }) },
    localInferenceResource: { findFirst: async () => ({ inferenceSource: { ...source, accountGeneration: generation } }) },
    executor: { findFirst: async () => ({ activeConnectionEpoch: 1n, organizationId: org,
      pairingTeamId: team, pairingOwnerUserId: owner }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null }) },
    teamMember: { findFirst: async () => ({ userId: owner }) },
    scopedSetting: { findMany: async () => [] }, inferenceModel: { findMany: async () => [] },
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
    replaceAccount: () => { generation++ }, background: () => { background = true } }
}

test('personal run admission pins factual source and refuses changed defaults, shared origins and withdrawn generation', async () => {
  const f = fixture()
  const admitted = await resolvePersonalInferenceBinding(f.deps, f.context)
  assert.equal(admitted?.kind, 'local')
  if (admitted?.kind !== 'local') return assert.fail('personal admission required')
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

test('background work without explicit durable owner authorization never inherits the personal plan', async () => {
  const f = fixture()
  f.background()
  assert.equal((await resolvePersonalInferenceBinding(f.deps, f.context))?.kind, 'unavailable')
})
