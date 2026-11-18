import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILT_IN_MODEL_TIER_PLAN,
  effectiveLevelAccess,
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  MODEL_RESIDENCY_SETTING_KEY,
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  MODEL_TIER_PLAN_SETTING_KEY,
  type ModelTierLadder,
} from '@nessie/schemas'

import { isOrganisationModelLane, isPersonalModelProvider } from '../src/model-lanes.js'
import { plannedTiersOf } from '../src/model-level-access.js'
import { effectiveModelResidency, resolveModelResidency } from '../src/model-residency.js'
import { composeModelTierOffers, deploymentDefaultModel, type ModelTierOfferSources } from '../src/model-tier-offers.js'
import {
  listCallerModelTierOffers,
  listModelTierOffers,
  resolveOrganisationModel,
  resolveOrganisationModelFrom,
} from '../src/model-tier-resolution.js'

const LADDER: ModelTierLadder = [
  { effort: 'none', model: 'small', provider: 'openai-eu', tier: 'low' },
  { effort: 'high', model: 'large', provider: 'openai-eu', tier: 'max' },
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

// ─── Places ─────────────────────────────────────────────────────────────────

const rows = (input: {
  organisation?: string | null
  required?: boolean
  team?: string | null
  hasTeam?: boolean
}) => ({
  organisation: {
    levelAccess: {}, required: input.required ?? false, residency: (input.organisation ?? null) as never,
  },
  team: input.hasTeam === false ? null : { levelAccess: {}, residency: (input.team ?? null) as never },
})

test('a team follows its organisation, chooses any place of its own, and is ignored while the switch is on', () => {
  assert.deepEqual(effectiveModelResidency(rows({ hasTeam: false })),
    { residency: 'global', source: 'organisation_default' })
  assert.deepEqual(effectiveModelResidency(rows({ organisation: 'eu' })),
    { residency: 'eu', source: 'organisation_default' })
  // With the switch off a team may choose a place wider than its organisation's.
  assert.deepEqual(effectiveModelResidency(rows({ organisation: 'eu', team: 'global' })),
    { residency: 'global', source: 'team' })
  assert.deepEqual(effectiveModelResidency(rows({ organisation: 'eu', team: 'us' })),
    { residency: 'us', source: 'team' })
  // With it on, the team's stored choice is kept but ignored.
  assert.deepEqual(effectiveModelResidency(rows({ organisation: 'us', required: true, team: 'eu' })),
    { residency: 'us', source: 'organisation_required' })
  // A switch with no place requires Anywhere.
  assert.deepEqual(effectiveModelResidency(rows({ required: true, team: 'eu' })),
    { residency: 'global', source: 'organisation_required' })
})

type SettingRow = { key: string; locked: boolean; organizationId: string; scope: string; teamId: string | null;
  userId: null; value: unknown }

type KeyFilter = string | { in: string[] }
const keyMatches = (filter: KeyFilter, key: string) => typeof filter === 'string' ? filter === key : filter.in.includes(key)

/** The two tables resolution reads, filtered as the real queries are. */
const fakePrisma = (settingRows: SettingRow[], plan: unknown = undefined) => ({
  installationSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      where.key === MODEL_TIER_PLAN_SETTING_KEY && plan !== undefined ? { value: plan } : null,
  },
  scopedSetting: {
    findMany: async ({ where }: { where: { key: KeyFilter; organizationId: string; OR: Array<{ scope: string;
      teamId: string | null }> } }) => settingRows.filter((candidate) => keyMatches(where.key, candidate.key)
      && candidate.organizationId === where.organizationId
      && where.OR.some((level) => level.scope === candidate.scope && level.teamId === candidate.teamId)),
  },
}) as unknown as Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

const setting = (scope: 'organization' | 'team', value: unknown, teamId: string | null = null, locked = false):
  SettingRow => ({ key: MODEL_RESIDENCY_SETTING_KEY, locked, organizationId: 'org', scope, teamId, userId: null, value })

const access = (scope: 'organization' | 'team', value: unknown, teamId: string | null = null, locked = false):
  SettingRow => ({ key: MODEL_LEVEL_ACCESS_SETTING_KEY, locked, organizationId: 'org', scope, teamId, userId: null,
  value })

test('the place is read from the organisation’s and the team’s own rows; a removed or malformed value is no choice', async () => {
  const prisma = fakePrisma([
    setting('organization', 'us'), setting('team', 'eu', 't1'), setting('team', 7, 't2'), setting('team', 'eu_us', 't3'),
  ])
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: 't1' }), 'eu')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: 't2' }), 'us')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: 't3' }), 'us')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'org', teamId: null }), 'us')
  assert.equal(await resolveModelResidency(prisma, { organizationId: 'other', teamId: null }), 'global')
  const required = fakePrisma([setting('organization', 'us', null, true), setting('team', 'eu', 't1')])
  assert.equal(await resolveModelResidency(required, { organizationId: 'org', teamId: 't1' }), 'us')
})

// ─── Resolution ─────────────────────────────────────────────────────────────

const resolveFrom = (input: Partial<Parameters<typeof resolveOrganisationModelFrom>[0]>) =>
  resolveOrganisationModelFrom({
    access: null, deploymentDefault: null, ladder: LADDER, residency: 'eu', thinking: null, tier: 'low', ...input,
  })

test('a tier runs on itself, else the nearest assigned below, else the lowest above', () => {
  assert.deepEqual(resolveFrom({ tier: 'max' }), {
    effort: 'high', kind: 'assigned', levelEffort: 'high', model: 'large', provider: 'openai-eu', residency: 'eu',
    tier: 'max',
  })
  assert.equal((resolveFrom({ tier: 'ultra' }) as { tier: string }).tier, 'max')
  assert.equal((resolveFrom({ tier: 'medium' }) as { tier: string }).tier, 'low')
  assert.equal((resolveFrom({ ladder: [LADDER[1]!], tier: 'low' }) as { tier: string }).tier, 'max')
})

test('a No one level is skipped for the nearest offered one; a ladder with none offered is unavailable', () => {
  const closed = effectiveLevelAccess({ organisation: { max: 'no_one' }, required: false, team: null })
  assert.equal((resolveFrom({ access: closed, tier: 'max' }) as { tier: string }).tier, 'low')
  const lowClosed = effectiveLevelAccess({ organisation: { low: 'no_one' }, required: false, team: null })
  assert.equal((resolveFrom({ access: lowClosed, tier: 'low' }) as { tier: string }).tier, 'max')
  // Admins only is still offered: it decides who may choose, not what runs.
  const admins = effectiveLevelAccess({ organisation: { max: 'admins' }, required: false, team: null })
  assert.equal((resolveFrom({ access: admins, tier: 'max' }) as { tier: string }).tier, 'max')
  const none = effectiveLevelAccess({ organisation: { low: 'no_one', max: 'no_one' }, required: false, team: null })
  assert.deepEqual(resolveFrom({ access: none, tier: 'max' }), { kind: 'unavailable', residency: 'eu' })
  // Ignored where access does not govern (the utility model, a team's translation).
  assert.equal((resolveFrom({ access: null, tier: 'max' }) as { tier: string }).tier, 'max')
})

test('Thinking moves the level’s effort and falls back to Standard where it is not offered', () => {
  const ladder: ModelTierLadder = [{ deepEffort: 'xhigh', effort: 'high', model: 'm', provider: 'openai-eu', tier: 'high' }]
  const at = (thinking: 'quick' | 'deep' | null) => resolveFrom({ ladder, thinking, tier: 'high' }) as {
    deepEffort?: string; effort: string; levelEffort: string }
  assert.deepEqual([at(null).effort, at('quick').effort, at('deep').effort], ['high', 'medium', 'xhigh'])
  assert.equal(at('deep').levelEffort, 'high')
  assert.equal(at('deep').deepEffort, 'xhigh')
  assert.equal((resolveFrom({ thinking: 'deep', tier: 'low' }) as { effort: string }).effort, 'none')
})

test('an empty ladder falls back to the deployment default only where its host is admitted', () => {
  const deploymentDefault = { model: 'deepseek-flash', provider: 'deepseek' }
  assert.deepEqual(resolveFrom({ deploymentDefault, ladder: [], residency: 'global', thinking: 'deep', tier: 'high' }),
    { kind: 'deployment_default', model: 'deepseek-flash', provider: 'deepseek', residency: 'global' })
  assert.deepEqual(resolveFrom({ deploymentDefault, ladder: [], residency: 'us', tier: 'high' }),
    { kind: 'unavailable', residency: 'us' })
  // A host that promises no region is never assumed to be inside one.
  assert.equal(resolveFrom({ deploymentDefault: { model: 'm', provider: 'openai' }, ladder: [] }).kind, 'unavailable')
  assert.equal(resolveFrom({ ladder: [], residency: 'global' }).kind, 'unavailable')
})

const config = { modelName: 'deepseek-flash', provider: 'openai' as const, serviceId: 'deepseek' }

test('the deployment default is what an agent with no model runs on, null when unconfigured', () => {
  assert.deepEqual(deploymentDefaultModel(config), { model: 'deepseek-flash', provider: 'deepseek' })
  assert.deepEqual(deploymentDefaultModel({ provider: 'openai' }), { model: 'gpt-5-mini', provider: 'openai' })
  assert.equal(deploymentDefaultModel({ provider: 'openai-compatible' }), null)
})

test('with no plan saved, Anywhere runs on the deployment default and a region on nothing', async () => {
  const prisma = fakePrisma([setting('organization', 'eu')])
  assert.deepEqual(await resolveOrganisationModel(prisma, {
    config, levelAccess: 'apply', organizationId: 'org', teamId: null, tier: 'medium',
  }), { kind: 'unavailable', residency: 'eu' })
  const anywhere = await resolveOrganisationModel(prisma, {
    config, levelAccess: 'apply', organizationId: 'x', teamId: null, tier: 'max',
  })
  assert.equal(anywhere.kind, 'deployment_default')
})

test('a saved plan’s ladder answers, a team’s stricter level counts, and the utility path ignores access', async () => {
  const saved = { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu: LADDER, global: [], us: [] } }
  const prisma = fakePrisma([setting('organization', 'eu'), access('team', { max: 'no_one' }, 't1')], saved)
  const resolve = (teamId: string | null, levelAccess: 'apply' | 'ignore') =>
    resolveOrganisationModel(prisma, { config, levelAccess, organizationId: 'org', teamId, tier: 'max' })
  assert.equal((await resolve(null, 'apply') as { tier: string }).tier, 'max')
  assert.equal((await resolve('t1', 'apply') as { tier: string }).tier, 'low')
  assert.equal((await resolve('t1', 'ignore') as { tier: string }).tier, 'max')
  // A stored ladder under the removed "Europe and United States" key is ignored.
  const legacy = fakePrisma([setting('organization', 'us')],
    { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu_us: LADDER, global: [] } })
  assert.deepEqual(await resolveOrganisationModel(legacy, {
    config, levelAccess: 'apply', organizationId: 'org', teamId: null, tier: 'low',
  }), { kind: 'unavailable', residency: 'us' })
})

test('stored regional ladders cannot run an unbound host or the other region, even with an admitted default', async () => {
  for (const residency of ['eu', 'us'] as const) {
    const rejected: ModelTierLadder = [
      { effort: 'high', model: 'legacy', provider: 'mistral', tier: 'low' },
      { effort: 'high', model: 'other-region', provider: residency === 'eu' ? 'openai-us' : 'openai-eu', tier: 'max' },
    ]
    const saved = { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu: [], global: [], us: [], [residency]: rejected } }
    const prisma = fakePrisma([setting('organization', residency)], saved)
    const admittedDefault = { modelName: 'default', provider: 'openai' as const, serviceId: `openai-${residency}` }
    assert.deepEqual(await resolveOrganisationModel(prisma, {
      config: admittedDefault, levelAccess: 'ignore', organizationId: 'org', teamId: null, tier: 'low',
    }), { kind: 'unavailable', residency })
    const valid = { effort: 'high' as const, model: 'admitted', provider: `openai-${residency}`, tier: 'high' as const }
    const mixed = [...rejected, valid]
    const resolution = resolveFrom({ ladder: mixed, residency, tier: 'max' })
    assert.equal(resolution.kind, 'assigned')
    if (resolution.kind === 'assigned') assert.equal(resolution.model, 'admitted')
    // An old, unusable assignment cannot keep the last-level guard open.
    assert.deepEqual(plannedTiersOf(rejected, residency), [])
    assert.deepEqual(plannedTiersOf(mixed, residency), ['high'])
    assert.deepEqual(plannedTiersOf([], residency), ['medium'])
    assert.equal(resolveFrom({ ladder: rejected, residency: 'global' }).kind, 'assigned')
  }
})

// ─── Offers ─────────────────────────────────────────────────────────────────

const choice = (provider: string, model: string, displayName: string) =>
  ({ displayName, model, provider, providerDisplayName: provider.toUpperCase() })

test('offers name each tier from the catalogue, drop a withdrawn model and estimate at today’s prices', async () => {
  const offers = await composeModelTierOffers('eu', {
    catalogue: [choice('openai-eu', 'small', 'Small')],
    deploymentDefault: null,
    plan: { creditsPerUsd: 1000, ladders: { eu: LADDER, global: [], us: [] }, referenceCredits: 1000 },
    prices: async () => new Map([['openai-eu\u0000small', { inputPerMillion: 1, outputPerMillion: 2 }]]),
  })
  assert.equal(offers.residency, 'eu')
  assert.deepEqual(offers.tiers.map((offer) => [offer.tier, offer.displayName, offer.providerDisplayName]),
    [['low', 'Small', 'OPENAI-EU']])
  assert.ok(offers.tiers[0]?.estimate)
  assert.equal(offers.referenceCredits, 1000)
})

test('an unreadable catalogue keeps admitted models and names by ids; no conversion means no estimate; Deep travels', async () => {
  const offers = await composeModelTierOffers('eu', {
    catalogue: null,
    deploymentDefault: null,
    plan: {
      creditsPerUsd: null,
      ladders: { eu: [LADDER[0]!, { ...LADDER[1]!, deepEffort: 'max' }], global: [], us: [] },
      referenceCredits: 1000,
    },
    prices: async () => { throw new Error('prices are not read without a conversion') },
  })
  assert.deepEqual(offers.tiers.map((offer) => offer.displayName), ['small', 'large'])
  assert.deepEqual(offers.tiers.map((offer) => offer.deepEffort), [undefined, 'max'])
  assert.equal(offers.referenceCredits, null)
  assert.ok(offers.tiers.every((offer) => offer.estimate === null))
})

test('regional offers reject legacy hosts with a readable or unreadable catalogue and do not fall back', async () => {
  for (const residency of ['eu', 'us'] as const) {
    const rejected: ModelTierLadder = [
      { effort: 'high', model: 'legacy', provider: 'mistral', tier: 'low' },
      { effort: 'high', model: 'other-region', provider: residency === 'eu' ? 'openai-us' : 'openai-eu', tier: 'max' },
    ]
    const valid = { effort: 'high' as const, model: 'admitted', provider: `openai-${residency}`, tier: 'high' as const }
    for (const catalogue of [null, [...rejected, valid].map((item) => choice(item.provider, item.model, item.model))]) {
      const sources: ModelTierOfferSources = {
        catalogue,
        deploymentDefault: { model: 'default', provider: `openai-${residency}` },
        plan: { creditsPerUsd: null, ladders: { eu: [], global: [], us: [], [residency]: rejected }, referenceCredits: 1000 },
        prices: async () => { throw new Error('prices are not read without a conversion') },
      }
      assert.deepEqual((await composeModelTierOffers(residency, sources)).tiers, [])
      sources.plan.ladders[residency] = [...rejected, valid]
      assert.deepEqual((await composeModelTierOffers(residency, sources)).tiers.map((item) => item.model), ['admitted'])
    }
  }
})

test('a caller is offered the team’s levels with who may choose each; No one is left out', async () => {
  const prisma = fakePrisma([
    setting('organization', 'global'), setting('team', 'eu', 't1'),
    access('organization', { low: 'admins' }), access('team', { max: 'no_one' }, 't1'),
  ], { ...BUILT_IN_MODEL_TIER_PLAN, ladders: { eu: LADDER, global: [], us: [] } })
  const catalogue = { config: { apiKey: undefined, baseUrl: undefined }, requestHeaders: async () => ({}) }
  const prices = async () => new Map()
  const member = await listCallerModelTierOffers(prisma, {
    catalogue, config, isAdmin: false, organizationId: 'org', prices, teamId: 't1',
  })
  assert.equal(member.residency, 'eu')
  assert.equal(member.residencySource, 'team')
  assert.equal(member.surchargePercent, MODEL_RESIDENCY_SURCHARGE_PERCENT.eu)
  assert.deepEqual(member.tiers.map((offer) => [offer.tier, offer.access, offer.selectable]), [['low', 'admins', false]])
  const admin = await listCallerModelTierOffers(prisma, {
    catalogue, config, isAdmin: true, organizationId: 'org', prices, teamId: 't1',
  })
  assert.deepEqual(admin.tiers.map((offer) => [offer.tier, offer.selectable]), [['low', true]])
  // The organisation's own place is Anywhere, with no ladder and no deployment default here.
  const organisation = await listModelTierOffers(prisma, {
    catalogue, config: { provider: 'openai-compatible' }, organizationId: 'org', prices, teamId: null,
  })
  assert.deepEqual(organisation, { referenceCredits: null, residency: 'global', tiers: [] })
  // Translation reads the place's offers before access: Max is still there.
  const team = await listModelTierOffers(prisma, { catalogue, config, organizationId: 'org', prices, teamId: 't1' })
  assert.deepEqual(team.tiers.map((offer) => offer.tier), ['low', 'max'])
})
