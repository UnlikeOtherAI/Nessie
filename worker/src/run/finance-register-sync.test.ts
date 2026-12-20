import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  MODEL_RESIDENCY_SETTING_KEY,
  MODEL_TIER_PLAN_SETTING_KEY,
  WorkerModelSnapshotSchema,
  type WorkerModelSnapshot,
} from '@nessie/schemas'
import {
  computeNextReminderAt,
  sweepDueFinanceRegisterMonitors,
} from '../control/finance-register-sync.js'
import { resolveCfoReviewerModelSnapshot } from './subtask-tools.js'

const makePlanPrisma = (
  residency: 'global' | 'eu',
  ladders: Record<string, Array<{ tier: string; provider: string; model: string; effort: string }>>,
) => ({
  installationSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => {
      if (where.key === MODEL_TIER_PLAN_SETTING_KEY) {
        return {
          key: where.key,
          value: { creditsPerUsd: 1000, referenceCredits: 1000, ladders },
        }
      }
      return null
    },
  },
  scopedSetting: {
    findMany: async () => [
      { key: MODEL_RESIDENCY_SETTING_KEY, scope: 'organization', locked: false, value: residency },
    ],
  },
})

const makeSnapshot = (overrides: Partial<WorkerModelSnapshot>): WorkerModelSnapshot =>
  WorkerModelSnapshotSchema.parse({
    version: 1,
    lane: 'cloud',
    provider: 'anthropic',
    model: 'claude-opus-4-6',
    effort: 'high',
    temperature: null,
    contextStrategy: 'standard',
    ...overrides,
  })

describe('CFO cross-model peer-weight reviewer resolution in worker', () => {
  const cloudParent = makeSnapshot({ lane: 'cloud', provider: 'anthropic', model: 'claude-opus-4-6', effort: 'high' })

  it('routes cloud CFO reviewer subtask to a peer-weight different-family model in the team residency', async () => {
    const prisma = makePlanPrisma('global', {
      global: [
        { tier: 'max', provider: 'anthropic', model: 'claude-opus-4-6', effort: 'high' },
        { tier: 'high', provider: 'openai', model: 'gpt-5', effort: 'high' },
        { tier: 'medium', provider: 'google', model: 'gemini-2.5-flash', effort: 'medium' },
      ],
      eu: [],
    })
    const res = await resolveCfoReviewerModelSnapshot(prisma as never, {
      organizationId: 'org-1',
      teamId: 'team-1',
      parentModelTier: 'high',
      parentSnapshot: cloudParent,
    })
    assert.equal(res.model.provider, 'openai')
    assert.equal(res.model.model, 'gpt-5')
    assert.equal(res.selection?.crossFamily, true)
    assert.equal(res.selection?.sameWeightTier, true)
  })

  it('preserves local/subscription lanes without cloud substitution', async () => {
    const localParent = makeSnapshot({
      lane: 'local',
      provider: 'local/ollama',
      model: 'qwen3:32b',
      effort: 'medium',
      localBindingId: '00000000-0000-4000-8000-000000000001',
      localBindingRevision: 1,
      localHostEpoch: 1,
      localManifestDigest: 'sha256:test',
      localHostId: '00000000-0000-4000-8000-000000000002',
      localContextWindowTokens: 32_768,
    })
    const prisma = makePlanPrisma('global', {
      global: [{ tier: 'high', provider: 'openai', model: 'gpt-5', effort: 'high' }],
      eu: [],
    })
    const res = await resolveCfoReviewerModelSnapshot(prisma as never, {
      organizationId: 'org-1',
      teamId: 'team-1',
      parentModelTier: 'high',
      parentSnapshot: localParent,
    })
    assert.deepEqual(res.model, localParent)
    assert.equal(res.selection, null)
  })

  it('falls back cleanly to parent snapshot when residency ladder is empty', async () => {
    const prisma = makePlanPrisma('eu', { global: [], eu: [] })
    const res = await resolveCfoReviewerModelSnapshot(prisma as never, {
      organizationId: 'org-1',
      teamId: 'team-1',
      parentModelTier: 'high',
      parentSnapshot: cloudParent,
    })
    assert.deepEqual(res.model, cloudParent)
    assert.equal(res.selection, null)
  })
})

describe('worker finance-register-sync sweep & reminders', () => {
  it('computes next future reminder date and returns null once all reminders have passed', () => {
    const now = new Date('2026-07-20T12:00:00.000Z')
    const next = computeNextReminderAt('2026-08-07', [30, 14, 7, 1], now)
    assert.equal(next?.toISOString(), '2026-07-24T09:00:00.000Z')
    assert.equal(computeNextReminderAt('2026-07-01', [30, 14, 7, 1], now), null)
  })

  it('diffs live CZ ARES snapshot, logs change event, updates entity, and advances due reminders', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const createdEvents: unknown[] = []
    const entityUpdates: unknown[] = []
    const obligationUpdates: unknown[] = []

    const fakeTx = {
      financeRegisterMonitor: {
        findUnique: async () => ({ configVersion: 1, lastCheckedAt: null, lastSnapshotJson: { legalName: 'Old Name s.r.o.', vatStatus: 'not_registered' } }),
        updateMany: async () => ({ count: 1 }),
        update: async () => ({}),
      },
      financeRegisterChangeEvent: {
        create: async ({ data }: { data: unknown }) => {
          createdEvents.push(data)
          return {}
        },
      },
      financeEntity: {
        update: async ({ data }: { data: unknown }) => {
          entityUpdates.push(data)
          return {}
        },
      },
      financeComplianceObligation: {
        findFirst: async () => null,
        update: async ({ data }: { data: unknown }) => {
          obligationUpdates.push(data)
          return {}
        },
        upsert: async ({ create }: { create: unknown }) => {
          obligationUpdates.push(create)
          return {}
        },
      },
    }

    const fakePrisma = {
      financeRegisterMonitor: {
        findMany: async () => [{
          id: 'mon-1',
          organizationId: 'org-1',
          teamId: 'team-1',
          entityId: 'ent-1',
          registerCode: 'cz_ares',
          registerName: 'ARES',
          countryCode: 'CZ',
          externalCompanyId: '27082440',
          pollIntervalHours: 12,
          configVersion: 1,
          lastCheckedAt: null,
          lastSnapshotJson: { legalName: 'Old Name s.r.o.', vatStatus: 'not_registered' },
          entity: { id: 'ent-1', countryCode: 'CZ', reportingTimezone: 'Europe/Prague' },
        }],
        update: async () => ({}),
      },
      financeComplianceObligation: {
        findMany: async () => [{
          id: 'ob-1',
          dueDate: '2026-08-07',
          status: 'upcoming',
          reminderDaysBefore: [30, 14, 7, 1],
          entity: { reportingTimezone: 'Europe/Prague' },
        }],
        update: async ({ data }: { data: unknown }) => {
          obligationUpdates.push(data)
          return {}
        },
      },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, {
      now,
      fetchFn: async () => new Response(JSON.stringify({
        obchodniJmeno: 'New Name s.r.o.',
        dic: 'CZ27082440',
        seznamRegistraci: { stavZdrojeVr: 'AKTIVNI', stavZdrojeDph: 'AKTIVNI' },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    })

    assert.equal(res.checked, 1)
    assert.equal(res.changed, 1)
    assert.equal(res.remindersAdvanced, 1)
    assert.equal(res.errors.length, 0)
    assert.equal(createdEvents.length, 1)
    assert.equal(entityUpdates.length, 1)
    assert.deepEqual(entityUpdates[0], {
      legalName: 'New Name s.r.o.',
      vatNumber: 'CZ27082440',
      vatRegistered: true,
    })
    assert.equal(obligationUpdates.length, 1)
    assert.ok((obligationUpdates[0] as { lastRemindedAt?: Date }).lastRemindedAt instanceof Date)
  })
})
