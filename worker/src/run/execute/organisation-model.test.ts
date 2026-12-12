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
    us: [{ tier: 'medium', provider: 'openai-us', model: 'gpt-us', effort: 'low' }],
    global: [
      { tier: 'low', provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
      { tier: 'medium', provider: 'openai', model: 'gpt-medium', effort: 'high', deepEffort: 'max' },
      { tier: 'max', provider: 'openai', model: 'gpt-max', effort: 'xhigh' },
    ],
  },
}

type Residencies = {
  organisation?: string
  team?: string
  /** The organisation's "Require these settings for every team" switch. */
  required?: boolean
  organisationAccess?: Record<string, string>
  teamAccess?: Record<string, string>
}

const RESIDENCY = 'inference.residency'
const ACCESS = 'inference.levelAccess'

/** The two stores a resolution reads, and the run row a pin is written to. */
const fakePrisma = (input: { plan?: ModelTierPlan | null; residency?: Residencies; storedPin?: unknown }) => {
  const writes: unknown[] = []
  let stored: unknown = input.storedPin ?? null
  const settings = input.residency ?? {}
  const prisma = {
    installationSetting: {
      findUnique: async () => (input.plan ? { value: input.plan } : null),
    },
    scopedSetting: {
      findMany: async () => [
        ...(settings.team ? [{ key: RESIDENCY, locked: false, scope: 'team', value: settings.team }] : []),
        ...(settings.organisation || settings.required
          ? [{ key: RESIDENCY, locked: settings.required ?? false, scope: 'organization',
            value: settings.organisation ?? null }]
          : []),
        ...(settings.teamAccess ? [{ key: ACCESS, locked: false, scope: 'team', value: settings.teamAccess }] : []),
        ...(settings.organisationAccess
          ? [{ key: ACCESS, locked: settings.required ?? false, scope: 'organization', value: settings.organisationAccess }]
          : []),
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
  // Thinking is unset (Standard), so the level's own effort answers.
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

test('a pinned run stays on its pin after its agent moved to a personal model', async () => {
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

test('a team\'s own place changes the model, wider or not, and an empty one starts nothing', async () => {
  const chosen = fakePrisma({ plan: SAVED_PLAN, residency: { organisation: 'eu', team: 'us' } })
  const context = contextFor()
  await admitRunOrganisationModel(chosen.prisma, context, DEPLOYMENT)
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.effort], ['openai-us', 'gpt-us', 'low'])
  assert.equal(context.organisationModel?.residency, 'us')

  // With the switch on, the team's stored place is ignored: every team runs where the organisation says.
  const required = fakePrisma({ plan: SAVED_PLAN, residency: { organisation: 'eu', required: true, team: 'us' } })
  const refused = contextFor()
  const admission = await admitRunOrganisationModel(required.prisma, refused, DEPLOYMENT)
  assert.deepEqual(admission, { kind: 'unavailable', residency: 'eu', teamId: 'team-1' })
  assert.equal(required.writes.length, 0, 'nothing is pinned')
  assert.equal(refused.agent.model, null, 'the run keeps no model to call')
  const reason = organisationModelUnavailableReason({ residency: 'eu', teamId: 'team-1' })
  assert.deepEqual(reason, { code: 'MODEL_RESIDENCY_HAS_NO_MODEL', residency: 'eu', teamId: 'team-1' })
  assert.match(organisationModelUnavailableNotice(reason), /European Union only/)
  assert.match(organisationModelUnavailableNotice(
    organisationModelUnavailableReason({ residency: 'us', teamId: null })), /United States only/)
})

test('Thinking moves the level\'s effort: Quick one step below, Deep to its Deep, unavailable to Standard', async () => {
  const at = async (thinking: 'quick' | 'deep' | null, modelTier: 'medium' | 'max' = 'medium') => {
    const { prisma } = fakePrisma({ plan: SAVED_PLAN })
    const context = contextFor({ modelTier, thinking })
    await admitRunOrganisationModel(prisma, context, DEPLOYMENT)
    return context.agent.effort
  }
  assert.equal(await at(null), 'high')
  assert.equal(await at('quick'), 'medium')
  assert.equal(await at('deep'), 'max')
  // Max offers no Deep: the stored choice runs at Standard rather than failing.
  assert.equal(await at('deep', 'max'), 'xhigh')
})

test('a level set to No one runs on the nearest offered level below, else the lowest above', async () => {
  const below = fakePrisma({ plan: SAVED_PLAN, residency: { organisationAccess: { max: 'no_one' } } })
  const onMax = contextFor({ modelTier: 'max' })
  await admitRunOrganisationModel(below.prisma, onMax, DEPLOYMENT)
  assert.deepEqual([onMax.agent.model, onMax.organisationModel?.tierUsed], ['gpt-medium', 'medium'])

  // A team's stricter value counts while the switch is off…
  const teamStricter = fakePrisma({ plan: SAVED_PLAN, residency: { teamAccess: { low: 'no_one' } } })
  const onLow = contextFor({ modelTier: 'low' })
  await admitRunOrganisationModel(teamStricter.prisma, onLow, DEPLOYMENT)
  assert.deepEqual([onLow.agent.model, onLow.organisationModel?.tierUsed], ['gpt-medium', 'medium'])
  // …and not once the organisation requires its own settings.
  const required = fakePrisma({ plan: SAVED_PLAN, residency: { required: true, teamAccess: { low: 'no_one' } } })
  const stillLow = contextFor({ modelTier: 'low' })
  await admitRunOrganisationModel(required.prisma, stillLow, DEPLOYMENT)
  assert.equal(stillLow.organisationModel?.tierUsed, 'low')

  // Admins only never moves an agent already on the level.
  const admins = fakePrisma({ plan: SAVED_PLAN, residency: { organisationAccess: { max: 'admins' } } })
  const kept = contextFor({ modelTier: 'max' })
  await admitRunOrganisationModel(admins.prisma, kept, DEPLOYMENT)
  assert.equal(kept.organisationModel?.tierUsed, 'max')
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

test('a person\'s own model in a region keeps its pair and effort', async () => {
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

  const inherited = { deploymentDefault: false, residency: 'us' as const, tierRequested: 'low' as const, tierUsed: 'low' as const }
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

test('helpers run on the team\'s Low tier, and on nothing where the place has no model', async () => {
  const { prisma } = fakePrisma({ plan: SAVED_PLAN })
  assert.deepEqual(await resolveUtilityModel(prisma, { organizationId: 'org-1', teamId: 'team-1' }, 'medium'),
    { effort: 'none', model: 'deepseek-flash', provider: 'deepseek' })
  // Who may choose a level governs agents, never what a run picks for itself.
  const closed = fakePrisma({ plan: SAVED_PLAN, residency: { organisationAccess: { low: 'no_one' } } })
  assert.deepEqual(await resolveUtilityModel(closed.prisma, { organizationId: 'org-1', teamId: 'team-1' }, 'medium'),
    { effort: 'none', model: 'deepseek-flash', provider: 'deepseek' })
  const empty = fakePrisma({ plan: SAVED_PLAN, residency: { team: 'eu' } })
  assert.equal(await resolveUtilityModel(empty.prisma, { organizationId: 'org-1', teamId: 'team-1' }, 'medium'), null)
})

test('a model profile outside the team\'s place is skipped', async () => {
  const route = { provider: 'openai-us', model: 'profile-model', revisionId: 'revision-1' }
  const inside = fakePrisma({ residency: { team: 'us' } })
  assert.equal(await profileRouteWithinResidency(inside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route }), route)
  const outside = fakePrisma({ residency: { team: 'eu' } })
  assert.equal(await profileRouteWithinResidency(outside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route }), undefined)
  // A vendor's ordinary service promises no region.
  assert.equal(await profileRouteWithinResidency(outside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route: { ...route, provider: 'mistral' } }),
  undefined)
  const european = await profileRouteWithinResidency(outside.prisma,
    { agentId: 'agent-1', channelId: 'channel-1', organizationId: 'org-1', route: { ...route, provider: 'bedrock-eu' } })
  assert.equal(european?.provider, 'bedrock-eu')
})

test('an organisation-wide agent answers to the team the run acts in', () => {
  assert.equal(organisationModelTeamId({ agent: { teamId: null }, channel: { organizationId: 'org-1', owningTeamId: 'team-2' } }),
    'team-2')
  assert.equal(organisationModelTeamId({ agent: { teamId: 'team-1' }, channel: { organizationId: 'org-1', owningTeamId: 'team-2' } }),
    'team-1')
})
