import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelSubscriptionAgentGrant, PrismaClient } from '@prisma/client'
import type { ModelTierPlan, RunOrganisationModelPin } from '@nessie/schemas'

import { profileRouteWithinResidency } from '../delegation/profile-residency.js'
import { admitRunOrganisationModel, keepPinnedOrganisationLane, organisationModelTeamId } from './organisation-model.js'
import { organisationModelUnavailableNotice, organisationModelUnavailableReason } from './organisation-model-unavailable.js'
import { applyPrivateBuiltInModelChoice } from './private-builtin-choice.js'
import { admitRunModelSnapshot } from './run-model-snapshot.js'
import type { RunContext } from './types.js'
import { resolveUtilityModel } from './utility-model.js'

const DEPLOYMENT = { modelName: 'deepseek-flash', provider: 'deepseek' as const, serviceId: 'deepseek' }

const SAVED_PLAN: ModelTierPlan = {
  creditsPerUsd: null,
  referenceCredits: 1000,
  ladders: {
    // Nothing is set up for the European Union on this installation.
    eu: [],
    eu_us: [{ tier: 'medium', provider: 'openai', model: 'gpt-us', effort: 'low' }],
    global: [
      { tier: 'low', provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
      { tier: 'medium', provider: 'openai', model: 'gpt-medium', effort: 'high' },
    ],
  },
}

type Residencies = { organisation?: string; team?: string }

/** The two stores a resolution reads, and the run row a pin is written to. */
const fakePrisma = (input: { plan?: ModelTierPlan | null; residency?: Residencies; storedPin?: unknown }) => {
  const writes: unknown[] = []
  let stored: unknown = input.storedPin ?? null
  const prisma = {
    installationSetting: {
      findUnique: async () => (input.plan ? { value: input.plan } : null),
    },
    scopedSetting: {
      findMany: async () => [
        ...(input.residency?.team ? [{ locked: false, scope: 'team', teamId: 'team-1', value: input.residency.team }] : []),
        ...(input.residency?.organisation
          ? [{ locked: false, scope: 'organization', teamId: null, value: input.residency.organisation }] : []),
      ],
    },
    run: {
      updateMany: async ({ data }: { data: { organisationModelPin: unknown } }) => {
        writes.push(data.organisationModelPin)
        if (stored) return { count: 0 }
        stored = data.organisationModelPin
        return { count: 1 }
      },
      findUniqueOrThrow: async () => ({ organisationModelPin: stored }),
    },
    agent: { findUniqueOrThrow: async () => ({ teamId: 'team-1' }) },
    channel: { findUniqueOrThrow: async () => ({ project: { teamId: 'team-1' }, teamId: 'team-1' }) },
  }
  return { prisma: prisma as unknown as PrismaClient, writes }
}

const contextFor = (agent: Partial<RunContext['agent']> = {}, run: Partial<RunContext['run']> = {}): RunContext => ({
  agent: {
    agentKind: 'shared', effort: 'low', executionMode: 'inference', id: 'agent-1', model: null, modelTier: 'high',
    name: 'Agent', parentAgentId: null, provider: null, systemPrompt: null, teamId: 'team-1', ...agent,
  },
  channel: { id: 'channel-1', organizationId: 'org-1', owningTeamId: 'team-1' },
  run: { id: 'run-1', threadId: 'thread-1', ...run },
} as unknown as RunContext)

test('an organisation-lane run takes its tier\'s model and effort, never its own effort', async () => {
  const { prisma, writes } = fakePrisma({ plan: SAVED_PLAN })
  // A stale organisation-paid pair from an old replica is ignored: the tier answers.
  const context = contextFor({ model: 'old-model', provider: 'openai' })
  assert.deepEqual(await admitRunOrganisationModel(prisma, context, DEPLOYMENT), { kind: 'admitted' })
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.effort], ['openai', 'gpt-medium', 'high'])
  // High is not assigned on Anywhere, so the nearest tier below answers.
  assert.deepEqual(context.organisationModel, {
    deploymentDefault: false, residency: 'global', tierRequested: 'high', tierUsed: 'medium',
  })
  assert.equal(writes.length, 1, 'the resolution is pinned on the run once')
  const snapshot = admitRunModelSnapshot(context, {
    cloudRoute: { model: 'gpt-medium', provider: 'openai' }, local: null, subscription: null, temperature: 0.2,
  })
  assert.equal(snapshot.effort, 'high')
  assert.deepEqual(snapshot.organisationModel, context.organisationModel)
})

test('a pinned run reuses its pin even after the plan and the residency change', async () => {
  const pin: RunOrganisationModelPin = {
    version: 1, tierRequested: 'high', tierUsed: 'medium', residency: 'global', deploymentDefault: false,
    provider: 'openai', model: 'gpt-medium', effort: 'high',
  }
  const { prisma, writes } = fakePrisma({ plan: SAVED_PLAN, residency: { team: 'eu' } })
  const context = contextFor({}, { organisationModelPin: pin })
  assert.deepEqual(await admitRunOrganisationModel(prisma, context, DEPLOYMENT), { kind: 'admitted' })
  assert.deepEqual([context.agent.model, context.agent.effort], ['gpt-medium', 'high'])
  assert.equal(writes.length, 0)
})

test('a pinned run stays on its pin after its agent moved to a person's own model', async () => {
  const pin: RunOrganisationModelPin = {
    version: 1, tierRequested: 'high', tierUsed: 'medium', residency: 'global', deploymentDefault: false,
    provider: 'openai', model: 'gpt-medium', effort: 'high',
  }
  const { prisma } = fakePrisma({ plan: SAVED_PLAN })
  const context = contextFor({ provider: 'subscription/glm', model: 'glm-5', modelSubscriptionId: 'subscription-1' },
    { organisationModelPin: pin })
  keepPinnedOrganisationLane(context)
  assert.deepEqual(await admitRunOrganisationModel(prisma, context, DEPLOYMENT), { kind: 'admitted' })
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.modelSubscriptionId],
    ['openai', 'gpt-medium', null])
  // An unpinned run keeps its person's own model.
  const fresh = contextFor({ provider: 'subscription/glm', model: 'glm-5', modelSubscriptionId: 'subscription-1' })
  keepPinnedOrganisationLane(fresh)
  assert.equal(fresh.agent.provider, 'subscription/glm')
})

test('two executors racing on one run both answer on the first pin', async () => {
  const first: RunOrganisationModelPin = {
    version: 1, tierRequested: 'high', tierUsed: 'medium', residency: 'global', deploymentDefault: false,
    provider: 'openai', model: 'gpt-winner', effort: 'medium',
  }
  const { prisma } = fakePrisma({ plan: SAVED_PLAN, storedPin: first })
  const context = contextFor()
  await admitRunOrganisationModel(prisma, context, DEPLOYMENT)
  assert.equal(context.agent.model, 'gpt-winner')
})

test('a narrower team residency changes the model, and an empty one starts nothing', async () => {
  const narrowed = fakePrisma({ plan: SAVED_PLAN, residency: { organisation: 'global', team: 'eu_us' } })
  const context = contextFor()
  await admitRunOrganisationModel(narrowed.prisma, context, DEPLOYMENT)
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.effort], ['openai', 'gpt-us', 'low'])

  const empty = fakePrisma({ plan: SAVED_PLAN, residency: { team: 'eu' } })
  const refused = contextFor()
  const admission = await admitRunOrganisationModel(empty.prisma, refused, DEPLOYMENT)
  assert.deepEqual(admission, { kind: 'unavailable', residency: 'eu', teamId: 'team-1' })
  assert.equal(empty.writes.length, 0, 'nothing is pinned')
  assert.equal(refused.agent.model, null, 'the run keeps no model to call')
  const reason = organisationModelUnavailableReason({ residency: 'eu', teamId: 'team-1' })
  assert.deepEqual(reason, { code: 'MODEL_RESIDENCY_HAS_NO_MODEL', residency: 'eu', teamId: 'team-1' })
  assert.match(organisationModelUnavailableNotice(reason), /European Union/)
})

test('a residency with no ladder runs on the deployment model at the agent\'s own effort', async () => {
  const { prisma } = fakePrisma({ plan: null })
  const context = contextFor({ effort: 'xhigh' })
  await admitRunOrganisationModel(prisma, context, DEPLOYMENT)
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.effort],
    ['deepseek', 'deepseek-flash', 'xhigh'])
  assert.deepEqual(context.organisationModel, {
    deploymentDefault: true, residency: 'global', tierRequested: 'high', tierUsed: null,
  })
})

test('a person\'s own model under the narrowest residency keeps its pair and effort', async () => {
  const throwing = new Proxy({}, { get: () => { throw new Error('a personal lane reads no plan') } })
  for (const agent of [
    { provider: 'local/ollama', model: 'llama4', localInferenceBindingId: 'binding-1' },
    { provider: 'subscription/glm', model: 'glm-5', modelSubscriptionId: 'subscription-1' },
    { provider: 'executor/claude-code', model: 'opus' },
  ]) {
    const context = contextFor({ ...agent, effort: 'max' })
    assert.deepEqual(await admitRunOrganisationModel(throwing as PrismaClient, context, DEPLOYMENT), { kind: 'admitted' })
    assert.deepEqual([context.agent.provider, context.agent.model, context.agent.effort], [agent.provider, agent.model, 'max'])
    assert.equal(context.organisationModel, undefined)
  }
})

test('an approved profile route and a task worker are not re-resolved', async () => {
  const throwing = new Proxy({}, { get: () => { throw new Error('nothing is resolved') } })
  const profiled = contextFor({ provider: 'openai', model: 'profile-model' }, { outcomeModelProvider: 'openai' })
  await admitRunOrganisationModel(throwing as PrismaClient, profiled, DEPLOYMENT)
  assert.equal(profiled.agent.model, 'profile-model')

  const inherited = { deploymentDefault: false, residency: 'eu_us' as const, tierRequested: 'low' as const, tierUsed: 'low' as const }
  const worker = Object.assign(contextFor(), {
    workerAssignment: {}, workerModelSnapshot: { organisationModel: inherited },
  }) as unknown as RunContext
  await admitRunOrganisationModel(throwing as PrismaClient, worker, DEPLOYMENT)
  assert.deepEqual(worker.organisationModel, inherited)
})

test('a built-in\'s private tier replaces its shared tier, and a private personal model keeps its pair', async () => {
  const grant = (fields: Partial<ModelSubscriptionAgentGrant>) => ({
    localInferenceBindingId: null, model: null, modelTier: null, provider: null, subscriptionId: null, ...fields,
  }) as ModelSubscriptionAgentGrant
  const builtIn = contextFor({ modelTier: 'medium', systemManaged: true })
  applyPrivateBuiltInModelChoice(builtIn, grant({ modelTier: 'low' }))
  assert.equal(builtIn.agent.modelTier, 'low')
  const { prisma } = fakePrisma({ plan: SAVED_PLAN })
  await admitRunOrganisationModel(prisma, builtIn, DEPLOYMENT)
  assert.deepEqual([builtIn.agent.model, builtIn.agent.effort, builtIn.organisationModel?.tierUsed],
    ['deepseek-flash', 'none', 'low'])

  const personal = contextFor({ modelTier: 'medium', systemManaged: true })
  applyPrivateBuiltInModelChoice(personal,
    grant({ provider: 'subscription/glm', model: 'glm-5', subscriptionId: 'subscription-1' }))
  assert.deepEqual([personal.agent.provider, personal.agent.model, personal.agent.modelSubscriptionId],
    ['subscription/glm', 'glm-5', 'subscription-1'])
})

test('helpers run on the team\'s Low tier, and on nothing where the residency has no model', async () => {
  const { prisma } = fakePrisma({ plan: SAVED_PLAN })
  assert.deepEqual(await resolveUtilityModel(prisma, { organizationId: 'org-1', teamId: 'team-1' }, 'medium'),
    { effort: 'none', model: 'deepseek-flash', provider: 'deepseek' })
  const empty = fakePrisma({ plan: SAVED_PLAN, residency: { team: 'eu' } })
  assert.equal(await resolveUtilityModel(empty.prisma, { organizationId: 'org-1', teamId: 'team-1' }, 'medium'), null)
})

test('a model profile outside the team\'s residency is skipped', async () => {
  const route = { provider: 'openai', model: 'profile-model', revisionId: 'revision-1' }
  const inside = fakePrisma({ residency: { team: 'eu_us' } })
  assert.equal(await profileRouteWithinResidency(inside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route }), route)
  const outside = fakePrisma({ residency: { team: 'eu' } })
  assert.equal(await profileRouteWithinResidency(outside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route }), undefined)
  const european = await profileRouteWithinResidency(outside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route: { ...route, provider: 'mistral' } })
  assert.equal(european?.provider, 'mistral')
})

test('an organisation-wide agent answers to the team the run acts in', () => {
  assert.equal(organisationModelTeamId({ agent: { teamId: null }, channel: { organizationId: 'org-1', owningTeamId: 'team-2' } }),
    'team-2')
  assert.equal(organisationModelTeamId({ agent: { teamId: 'team-1' }, channel: { organizationId: 'org-1', owningTeamId: 'team-2' } }),
    'team-1')
})
