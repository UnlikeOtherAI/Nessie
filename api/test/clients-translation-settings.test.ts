import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentModelTier, ModelTierOffer } from '@nessie/schemas'

import { CommsTranslationError } from '../src/services/comms/translation.js'
import { readTranslationSettings, writeTranslationSettings } from '../src/services/comms/translation-settings.js'

const teamId = '11111111-1111-4111-8111-111111111111'

const offer = (tier: AgentModelTier): ModelTierOffer => ({
  displayName: 'Mistral Small', effort: 'none', estimate: null, model: 'mistral-small-2603', provider: 'mistral',
  providerDisplayName: 'Mistral', tier,
})

type Row = { enabled: boolean; model: string | null; modelTier: AgentModelTier | null; provider: string | null;
  revision: number; teamId: string; updatedByActorId: string | null }

/** One team's policy row, written the way Prisma writes it. */
const storeWith = (row: Row | null) => {
  let current = row
  const writes: Array<Record<string, unknown>> = []
  const prisma = { commsTranslationPolicy: {
    findUnique: async () => current,
    createManyAndReturn: async ({ data: [data] }: { data: [Row] }) => {
      if (current) return []
      writes.push(data)
      current = data
      return [current]
    },
    updateManyAndReturn: async ({ data, where }: {
      data: Omit<Row, 'revision'> & { revision: { increment: number } }
      where: { teamId: string; revision: number }
    }) => {
      if (!current || current.teamId !== where.teamId || current.revision !== where.revision) return []
      writes.push(data)
      current = { ...current, ...data, revision: current.revision + data.revision.increment }
      return [current]
    },
  } } as never
  return { prisma, writes, row: () => current }
}

const offers = async () => [offer('low'), offer('medium')]

test('a reader sees the stored tier; only a manager is shown the offered tiers', async () => {
  const { prisma } = storeWith({ enabled: true, model: null, modelTier: 'medium', provider: null, revision: 4, teamId,
    updatedByActorId: null })
  const member = await readTranslationSettings(prisma, { canManage: false, offers, teamId })
  assert.deepEqual(member, { availableTiers: [], canManage: false, enabled: true, modelTier: 'medium', revision: 4,
    teamId })
  const manager = await readTranslationSettings(prisma, { canManage: true, offers, teamId })
  assert.deepEqual(manager.availableTiers.map((entry) => entry.tier), ['low', 'medium'])
  const unset = await readTranslationSettings(storeWith(null).prisma, { canManage: false, offers, teamId })
  assert.deepEqual([unset.enabled, unset.modelTier, unset.revision], [false, null, 1])
})

test('a manager stores an offered tier and the retired model columns are cleared', async () => {
  const store = storeWith({ enabled: false, model: 'gpt-6-luna', modelTier: null, provider: 'openai', revision: 2,
    teamId, updatedByActorId: null })
  const settings = await writeTranslationSettings(store.prisma, {
    actorId: 'manager', body: { enabled: true, expectedRevision: 2, modelTier: 'low' }, offers, teamId,
  })
  assert.deepEqual([settings.enabled, settings.modelTier, settings.revision], [true, 'low', 3])
  assert.deepEqual([store.row()?.provider, store.row()?.model, store.row()?.modelTier], [null, null, 'low'])
  const first = await writeTranslationSettings(storeWith(null).prisma, {
    actorId: 'manager', body: { enabled: true, expectedRevision: 1, modelTier: 'medium' }, offers, teamId,
  })
  assert.deepEqual([first.modelTier, first.revision], ['medium', 2])
})

test('a tier the team is not offered is refused; the stored one is kept even after the plan moved', async () => {
  const store = storeWith({ enabled: true, model: null, modelTier: 'max', provider: null, revision: 5, teamId,
    updatedByActorId: null })
  await assert.rejects(writeTranslationSettings(store.prisma, {
    actorId: 'manager', body: { enabled: true, expectedRevision: 5, modelTier: 'high' }, offers, teamId,
  }), (error: unknown) => error instanceof CommsTranslationError
    && error.status === 400 && error.code === 'AGENT_MODEL_TIER_UNAVAILABLE')
  const kept = await writeTranslationSettings(store.prisma, {
    actorId: 'manager', body: { enabled: false, expectedRevision: 5, modelTier: 'max' }, offers, teamId,
  })
  assert.deepEqual([kept.enabled, kept.modelTier], [false, 'max'])
  await assert.rejects(writeTranslationSettings(store.prisma, {
    actorId: 'manager', body: { enabled: true, expectedRevision: 5, modelTier: 'max' }, offers, teamId,
  }), (error: unknown) => error instanceof CommsTranslationError && error.code === 'TRANSLATION_SETTINGS_CHANGED')
})
