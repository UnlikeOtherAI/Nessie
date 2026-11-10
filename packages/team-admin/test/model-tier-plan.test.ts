import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILT_IN_MODEL_TIER_PLAN,
  MODEL_TIER_PLAN_SETTING_KEY,
  type ModelTierPlan,
} from '@nessie/schemas'

import { LedgerAgentModelCatalogError } from '../src/ledger-agent-model-catalog.js'
import {
  changedModelTierAssignments,
  composeModelTierPlan,
  ModelTierPlanError,
  readModelTierPlan,
  readModelTierPlanSettings,
  writeModelTierPlan,
} from '../src/model-tier-plan.js'

/** An `installation_settings` table of one key, as the plan store reads and writes it. */
const fakeInstallationSettings = (initial: unknown = undefined) => {
  const rows = new Map<string, { value: unknown }>()
  if (initial !== undefined) rows.set(MODEL_TIER_PLAN_SETTING_KEY, { value: initial })
  const prisma = {
    installationSetting: {
      deleteMany: async ({ where }: { where: { key: string } }) => {
        const count = rows.delete(where.key) ? 1 : 0
        return { count }
      },
      findUnique: async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null,
      upsert: async ({ create, where }: { create: { value: unknown }; where: { key: string } }) => {
        rows.set(where.key, { value: create.value })
        return create
      },
    },
  } as unknown as Pick<PrismaClient, 'installationSetting'>
  return { prisma, rows }
}

/** A Ledger with no URL: the catalogue is unreadable without any network call. */
const sources = {
  catalogue: { config: { apiKey: undefined, baseUrl: undefined }, requestHeaders: async () => ({}) },
  config: { modelName: 'deepseek-flash', provider: 'openai' as const, serviceId: 'deepseek' },
  prices: async () => new Map(),
}

const plan = (global: ModelTierPlan['ladders']['global']): ModelTierPlan => ({
  ...BUILT_IN_MODEL_TIER_PLAN,
  ladders: { ...BUILT_IN_MODEL_TIER_PLAN.ladders, global },
})

test('with nothing saved the built-in plan is in force', async () => {
  const { prisma } = fakeInstallationSettings()
  assert.deepEqual(await readModelTierPlan(prisma), { saved: false, value: BUILT_IN_MODEL_TIER_PLAN })
})

test('an absent ladder is the built-in one, an explicit empty ladder is none', () => {
  const composed = composeModelTierPlan({
    creditsPerUsd: 1300,
    ladders: {
      eu: [],
      global: [
        { effort: 'high', model: 'big', provider: 'openai', tier: 'max' },
        { effort: 'low', model: 'small', provider: 'openai', tier: 'low' },
      ],
    },
    referenceCredits: 5000,
  })
  assert.deepEqual(composed.ladders.eu, [])
  assert.deepEqual(composed.ladders.eu_us, BUILT_IN_MODEL_TIER_PLAN.ladders.eu_us)
  assert.deepEqual(composed.ladders.global.map((entry) => entry.tier), ['low', 'max'])
  assert.equal(composed.creditsPerUsd, 1300)
  assert.equal(composed.referenceCredits, 5000)
})

test('a stored value that no longer parses reads as never saved', async () => {
  const { prisma } = fakeInstallationSettings({ ladders: 'broken' })
  assert.equal((await readModelTierPlan(prisma)).saved, false)
})

test('only a different pair on a tier is a change; effort alone is not', () => {
  const current = plan([{ effort: 'medium', model: 'small', provider: 'openai', tier: 'low' }])
  assert.deepEqual(changedModelTierAssignments(
    plan([{ effort: 'high', model: 'small', provider: 'openai', tier: 'low' }]), current,
  ), [])
  const changed = changedModelTierAssignments(
    plan([{ effort: 'medium', model: 'small', provider: 'openai', tier: 'medium' }]), current,
  )
  assert.deepEqual(changed.map(({ assignment, residency }) => `${residency}:${assignment.tier}`), ['global:medium'])
})

test('the settings read says why the catalogue is missing and still shows the plan and the default', async () => {
  const { prisma } = fakeInstallationSettings()
  const settings = await readModelTierPlanSettings(prisma, sources)
  assert.equal(settings.saved, false)
  assert.equal(settings.choices, null)
  assert.equal(settings.catalogueError?.code, 'LEDGER_MODEL_CATALOG_UNCONFIGURED')
  assert.deepEqual(settings.deploymentDefault, { hostingRegion: 'cn', model: 'deepseek-flash', provider: 'deepseek' })
  // Anywhere has no ladder, so it offers the deployment's model as Medium.
  assert.deepEqual(settings.preview.global.map((offer) => [offer.tier, offer.provider, offer.model, offer.effort]),
    [['medium', 'deepseek', 'deepseek-flash', 'medium']])
  // The Mistral ladder is named by its ids while the catalogue is unreadable.
  assert.equal(settings.preview.eu.length, 6)
  assert.equal(settings.preview.eu[0]?.displayName, 'ministral-8b-2512')
})

test('a write that changes nothing is saved without the catalogue', async () => {
  const { prisma, rows } = fakeInstallationSettings()
  const settings = await writeModelTierPlan(prisma, {
    ...sources, updatedByUserId: 'u1', value: { ...BUILT_IN_MODEL_TIER_PLAN, creditsPerUsd: 1300 },
  })
  assert.equal(settings.saved, true)
  assert.equal(settings.value.creditsPerUsd, 1300)
  assert.ok(rows.has(MODEL_TIER_PLAN_SETTING_KEY))
})

test('a changed assignment against an unreadable catalogue is refused and nothing is written', async () => {
  const { prisma, rows } = fakeInstallationSettings()
  await assert.rejects(writeModelTierPlan(prisma, {
    ...sources,
    updatedByUserId: 'u1',
    value: plan([{ effort: 'medium', model: 'gpt-5-mini', provider: 'openai', tier: 'low' }]),
  }), LedgerAgentModelCatalogError)
  assert.equal(rows.size, 0)
})

test('the plan’s own rules are judged first, naming the residency and tier', async () => {
  const { prisma } = fakeInstallationSettings()
  await assert.rejects(writeModelTierPlan(prisma, {
    ...sources,
    updatedByUserId: 'u1',
    value: {
      ...BUILT_IN_MODEL_TIER_PLAN,
      ladders: {
        ...BUILT_IN_MODEL_TIER_PLAN.ladders,
        eu: [{ effort: 'none', model: 'gpt-5-mini', provider: 'openai', tier: 'high' }],
      },
    },
  }), (error: unknown) => error instanceof ModelTierPlanError
    && error.code === 'MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY'
    && error.residency === 'eu' && error.tier === 'high')
})

test('removing the plan puts the built-in one back', async () => {
  const { prisma, rows } = fakeInstallationSettings({ ...BUILT_IN_MODEL_TIER_PLAN, creditsPerUsd: 5 })
  const settings = await writeModelTierPlan(prisma, { ...sources, updatedByUserId: 'u1', value: null })
  assert.equal(settings.saved, false)
  assert.equal(rows.size, 0)
  assert.deepEqual(settings.value, BUILT_IN_MODEL_TIER_PLAN)
})
