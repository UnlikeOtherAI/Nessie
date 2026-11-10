import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILT_IN_MODEL_TIER_PLAN,
  MODEL_RESIDENCY_SETTING_KEY,
  MODEL_TIER_PLAN_SETTING_KEY,
  type ModelTierLadder,
} from '@nessie/schemas'

import { isOrganisationModelLane, isPersonalModelProvider } from '../src/model-lanes.js'
import { effectiveModelResidency, resolveModelResidency } from '../src/model-residency.js'
import { composeModelTierOffers, deploymentDefaultModel } from '../src/model-tier-offers.js'
import {
  listModelTierOffers,
  resolveOrganisationModel,
  resolveOrganisationModelFrom,
} from '../src/model-tier-resolution.js'

const LADDER: ModelTierLadder = [
  { effort: 'none', model: 'small', provider: 'mistral', tier: 'low' },
  { effort: 'high', model: 'large', provider: 'mistral', tier: 'max' },
]

// ─── Lanes ──────────────────────────────────────────────────────────────────

test('a person’s own model is a subscription, a local binding or a slash namespace; the rest is the organisation’s', () => {
  assert.equal(isOrganisationModelLane({ model: null, provider: null }), true)
  assert.equal(isOrganisationModelLane({ model: 'gpt-5-mini', provider: 'ledger-openai' }), true)
  assert.equal(isOrganisationModelLane({ model: 'x', provider: 'subscription/codex' }), false)
  assert.equal(isOrganisationModelLane({ model: 'llama', provider: ' local/ollama' }), false)
  assert.equal(isOrganisationModelLane({ model: 'gpt-5', provider: 'executor/chatgpt' }), false)
  assert.equal(isOrganisationModelLane({ model: 'm', modelSubscriptionId: 'sub', provider: 'openai' }), false)
  assert.equal(isOrganisationModelLane({ localInferenceBindingId: 'b', model: 'm', provider: null }), false)
  assert.equal(isPersonalModelProvider(''), false)
})

// ─── Residency ──────────────────────────────────────────────────────────────

const row = (value: unknown, locked = false) => ({ locked, value: value as never })

test('a team narrows its organisation, never widens it, and is ignored under the organisation’s lock', () => {
  assert.equal(effectiveModelResidency({ organisation: row(null), team: null }), 'global')
  assert.equal(effectiveModelResidency({ organisation: row('eu_us'), team: row('eu') }), 'eu')
  // A team row wider than its organisation (the organisation narrowed later) is narrowed at read.
  assert.equal(effectiveModelResidency({ organisation: row('eu'), team: row('global') }), 'eu')
  assert.equal(effectiveModelResidency({ organisation: row('eu_us', true), team: row('eu') }), 'eu_us')
  // A lock with no value pins the default for every team.
  assert.equal(effectiveModelResidency({ organisation: row(null, true), team: row('eu') }), 'global')
})

type SettingRow = { key: string; locked: boolean; organizationId: string; scope: string; teamId: string | null;
  userId: null; value: unknown }

/** The two tables resolution reads, filtered as the real queries are. */
const fakePrisma = (rows: SettingRow[], plan: unknown = undefined) => ({
  installationSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      where.key === MODEL_TIER_PLAN_SETTING_KEY && plan !== undefined ? { value: plan } : null,
  },
  scopedSetting: {
    findMany: async ({ where }: { where: { key: string; organizationId: string; OR: Array<{ scope: string;
      teamId: string | null }> } }) => rows.filter((candidate) => candidate.key === where.key
      && candidate.organizationId === where.organizationId
      && where.OR.some((level) => level.scope === candidate.scope && level.teamId === candidate.teamId)),
  },
}) as unknown as Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

const setting = (scope: 'organization' | 'team', value: unknown, teamId: string | null = null, locked = false):
  SettingRow => ({ key: MODEL_RESIDENCY_SETTING_KEY, locked, organizationId: 'org', scope, teamId, userId: null, value })

test('residency is read from the organisation’s and the team’s own rows, a malformed value being no choice', async () => {
  const prisma = fakePrisma([setting('organization', 'eu_us'), setting('team', 'eu', 't1'), setting('team', 7, 't2')])
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: 't1' }), 'eu')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: 't2' }), 'eu_us')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: null }), 'eu_us')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'other', teamId: null }), 'global')
})

// ─── Resolution ─────────────────────────────────────────────────────────────

test('a tier runs on itself, else the nearest assigned below, else the lowest above', () => {
  const resolve = (tier: 'low' | 'medium' | 'max' | 'ultra') =>
    resolveOrganisationModelFrom({ deploymentDefault: null, ladder: LADDER, residency: 'eu', tier })
  assert.deepEqual(resolve('max'),
    { effort: 'high', kind: 'assigned', model: 'large', provider: 'mistral', residency: 'eu', tier: 'max' })
  assert.equal((resolve('ultra') as { tier: string }).tier, 'max')
  assert.equal((resolve('medium') as { tier: string }).tier, 'low')
  const above = resolveOrganisationModelFrom({
    deploymentDefault: null, ladder: [LADDER[1]!], residency: 'eu', tier: 'low',
  })
  assert.equal((above as { tier: string }).tier, 'max')
})

test('an empty ladder falls back to the deployment default only where its host is admitted', () => {
  const deploymentDefault = { model: 'deepseek-flash', provider: 'deepseek' }
  assert.deepEqual(
    resolveOrganisationModelFrom({ deploymentDefault, ladder: [], residency: 'global', tier: 'high' }),
    { kind: 'deployment_default', model: 'deepseek-flash', provider: 'deepseek', residency: 'global' },
  )
  assert.deepEqual(
    resolveOrganisationModelFrom({ deploymentDefault, ladder: [], residency: 'eu_us', tier: 'high' }),
    { kind: 'unavailable', residency: 'eu_us' },
  )
  // A host Nessie cannot place is never assumed to be inside a narrower residency.
  assert.equal(resolveOrganisationModelFrom({
    deploymentDefault: { model: 'm', provider: 'acme' }, ladder: [], residency: 'eu', tier: 'low',
  }).kind, 'unavailable')
  assert.equal(resolveOrganisationModelFrom({
    deploymentDefault: null, ladder: [], residency: 'global', tier: 'low',
  }).kind, 'unavailable')
})

const config = { modelName: 'deepseek-flash', provider: 'openai' as const, serviceId: 'deepseek' }

test('the deployment default is what an agent with no model runs on, null when unconfigured', () => {
  assert.deepEqual(deploymentDefaultModel(config), { model: 'deepseek-flash', provider: 'deepseek' })
  assert.deepEqual(deploymentDefaultModel({ provider: 'openai' }), { model: 'gpt-5-mini', provider: 'openai' })
  assert.equal(deploymentDefaultModel({ provider: 'openai-compatible' }), null)
})

test('with no plan saved, Anywhere runs on the deployment default and the EU on the built-in ladder', async () => {
  const prisma = fakePrisma([setting('organization', 'eu')])
  const eu = await resolveOrganisationModel(prisma, { config, organizationId: 'org', teamId: null, tier: 'medium' })
  assert.deepEqual(eu, {
    effort: 'none', kind: 'assigned', model: 'mistral-small-2603', provider: 'mistral', residency: 'eu', tier: 'medium',
  })
  const anywhere = await resolveOrganisationModel(prisma, { config, organizationId: 'x', teamId: null, tier: 'max' })
  assert.equal(anywhere.kind, 'deployment_default')
})

test('a saved plan’s ladder answers; an empty ladder of a narrow residency is unavailable', async () => {
  const saved = { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu: [], global: LADDER } }
  const prisma = fakePrisma([setting('organization', 'eu', null), setting('team', 'eu', 't1')], saved)
  assert.equal((await resolveOrganisationModel(prisma, {
    config, organizationId: 'other', teamId: null, tier: 'low',
  }) as { model: string }).model, 'small')
  assert.deepEqual(await resolveOrganisationModel(prisma, { config, organizationId: 'org', teamId: 't1', tier: 'low' }),
    { kind: 'unavailable', residency: 'eu' })
})

// ─── Offers ─────────────────────────────────────────────────────────────────

const choice = (provider: string, model: string, displayName: string) =>
  ({ displayName, model, provider, providerDisplayName: provider.toUpperCase() })

test('offers name each tier from the catalogue, drop a withdrawn model and estimate at today’s prices', async () => {
  const offers = await composeModelTierOffers('global', {
    catalogue: [choice('mistral', 'small', 'Small')],
    deploymentDefault: null,
    plan: { creditsPerUsd: 1000, ladders: { eu: [], eu_us: [], global: LADDER }, referenceCredits: 1000 },
    prices: async () => new Map([['mistral\u0000small', { inputPerMillion: 1, outputPerMillion: 2 }]]),
  })
  assert.equal(offers.residency, 'global')
  assert.deepEqual(offers.tiers.map((offer) => [offer.tier, offer.displayName, offer.providerDisplayName]),
    [['low', 'Small', 'MISTRAL']])
  assert.ok(offers.tiers[0]?.estimate)
  assert.equal(offers.referenceCredits, 1000)
})

test('an unreadable catalogue drops nothing and names by ids; no conversion means no estimate', async () => {
  const offers = await composeModelTierOffers('eu', {
    catalogue: null,
    deploymentDefault: null,
    plan: { creditsPerUsd: null, ladders: { eu: LADDER, eu_us: [], global: [] }, referenceCredits: 1000 },
    prices: async () => { throw new Error('prices are not read without a conversion') },
  })
  assert.deepEqual(offers.tiers.map((offer) => offer.displayName), ['small', 'large'])
  assert.equal(offers.referenceCredits, null)
  assert.ok(offers.tiers.every((offer) => offer.estimate === null))
})

test('the offers list answers for the team’s residency, empty where it has no model', async () => {
  const prisma = fakePrisma([setting('organization', 'eu_us'), setting('team', 'eu', 't1')],
    { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu: [] } })
  const catalogue = { config: { apiKey: undefined, baseUrl: undefined }, requestHeaders: async () => ({}) }
  const prices = async () => new Map()
  const team = await listModelTierOffers(prisma, { catalogue, config, organizationId: 'org', prices, teamId: 't1' })
  assert.deepEqual(team, { referenceCredits: null, residency: 'eu', tiers: [] })
  const organisation = await listModelTierOffers(prisma, {
    catalogue, config, organizationId: 'org', prices, teamId: null,
  })
  assert.equal(organisation.residency, 'eu_us')
  assert.equal(organisation.tiers.length, 6)
})
