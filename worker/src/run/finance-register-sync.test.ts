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

  it('diffs live CZ ARES snapshot, delivers real UserAlert reminders, and advances due reminders', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const orgId = '11111111-1111-4111-8111-111111111111'
    const teamId = '22222222-2222-4222-8222-222222222222'
    const entityId = '33333333-3333-4333-8333-333333333333'
    const entitledUserId = '44444444-4444-4444-8444-444444444444'
    const nonFinanceUserId = '55555555-5555-4555-8555-555555555555'
    const createdEvents: unknown[] = []
    const entityUpdates: unknown[] = []
    const obligationUpdates: Array<{ where: unknown; data: unknown }> = []
    const createdAlerts: unknown[] = []

    const fakeTx = {
      financeRegisterMonitor: {
        findUnique: async () => ({
          configVersion: 1,
          lastCheckedAt: null,
          lastSnapshotJson: { legalName: 'Old Name s.r.o.', vatStatus: 'not_registered' },
        }),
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
        findUnique: async () => null,
        updateMany: async ({ where, data }: { where: unknown; data: unknown }) => {
          obligationUpdates.push({ where, data })
          return { count: 1 }
        },
        create: async ({ data }: { data: unknown }) => {
          obligationUpdates.push({ where: null, data })
          return {}
        },
      },
      teamMember: {
        findMany: async () => [
          { userId: entitledUserId, role: 'member', user: { organizationMembers: [{ role: 'admin' }] } },
          { userId: nonFinanceUserId, role: 'admin', user: { organizationMembers: [{ role: 'member' }] } },
        ],
      },
      teamSectionRule: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
      $queryRaw: async () => [{
        id: 'rule-finance-view',
        scope: 'team',
        scopeId: teamId,
        resourceType: 'finance_cash',
        action: 'view',
        effect: 'allow',
        priority: 1,
        conditions: null,
        actorType: 'user',
        actorId: entitledUserId,
      }],
      userAlert: {
        createMany: async ({ data }: { data: unknown[] }) => {
          createdAlerts.push(...data)
          return { count: data.length }
        },
      },
    }

    const fakePrisma = {
      financeRegisterMonitor: {
        findMany: async () => [{
          id: 'mon-1',
          organizationId: orgId,
          teamId,
          entityId,
          registerCode: 'cz_ares',
          registerName: 'ARES',
          countryCode: 'CZ',
          externalCompanyId: '27082440',
          pollIntervalHours: 12,
          configVersion: 1,
          lastCheckedAt: null,
          lastSnapshotJson: { legalName: 'Old Name s.r.o.', vatStatus: 'not_registered' },
          entity: {
            id: entityId,
            countryCode: 'CZ',
            reportingTimezone: 'Europe/Prague',
            fiscalYearStartMonth: 1,
            fiscalYearStartDay: 1,
          },
        }],
        updateMany: async () => ({ count: 1 }),
      },
      financeComplianceObligation: {
        findMany: async () => [{
          id: 'ob-1',
          organizationId: orgId,
          teamId,
          entityId,
          obligationCode: 'cz_dph',
          title: 'VAT Return (2026-07)',
          authority: 'Financni sprava',
          dueDate: '2026-08-07',
          status: 'upcoming',
          nextReminderAt: new Date('2026-07-20T09:00:00.000Z'),
          reminderDaysBefore: [30, 14, 7, 1],
          entity: { reportingTimezone: 'Europe/Prague', countryCode: 'CZ' },
        }],
      },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, {
      now,
      fetchFn: async () => new Response(JSON.stringify({
        ico: '27082440',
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
    assert.equal(createdAlerts.length, 1)
    const firstAlert = createdAlerts[0] as {
      userId: string
      kind: string
      metadata: Record<string, unknown>
    }
    assert.equal(firstAlert.userId, entitledUserId)
    assert.equal(firstAlert.kind, 'task_due')
    assert.equal(firstAlert.metadata.source, 'finance_compliance')
    assert.equal(firstAlert.metadata.obligationId, 'ob-1')
    assert.equal(firstAlert.metadata.entityId, entityId)
    assert.equal(firstAlert.metadata.teamId, teamId)
    assert.equal(firstAlert.metadata.countryCode, 'CZ')
    assert.equal(firstAlert.metadata.dueDate, '2026-08-07')
    assert.equal(firstAlert.metadata.daysRemaining, 18)
    assert.equal(firstAlert.metadata.route, `/finance/live/compliance?entityId=${entityId}`)
    assert.equal(obligationUpdates.length, 1)
    assert.ok((obligationUpdates[0]!.data as { lastRemindedAt?: Date }).lastRemindedAt instanceof Date)
  })

  it('does not advance lastRemindedAt when zero reminder notifications are delivered', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    let obligationUpdated = false
    const fakeTx = {
      teamMember: { findMany: async () => [] },
      teamSectionRule: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
      userAlert: { createMany: async () => ({ count: 0 }) },
      financeComplianceObligation: {
        updateMany: async () => {
          obligationUpdated = true
          return { count: 1 }
        },
      },
    }
    const fakePrisma = {
      financeRegisterMonitor: { findMany: async () => [] },
      financeComplianceObligation: {
        findMany: async () => [{
          id: 'ob-no-members',
          organizationId: 'org-1',
          teamId: 'team-empty',
          entityId: 'ent-1',
          obligationCode: 'gb_vat_mtd',
          title: 'VAT Return',
          authority: 'HMRC',
          dueDate: '2026-08-07',
          status: 'upcoming',
          nextReminderAt: new Date('2026-07-20T09:00:00.000Z'),
          reminderDaysBefore: [30, 14, 7, 1],
          entity: { reportingTimezone: 'UTC' },
        }],
      },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, { now })
    assert.equal(res.remindersAdvanced, 0)
    assert.equal(obligationUpdated, false)
  })

  it('updates only the open obligation with periodEnd < dueDate using atomic closed-status predicate', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const obligations = [
      {
        id: 'ob-fy2025',
        entityId: 'ent-uk',
        obligationCode: 'gb_annual_accounts',
        periodKey: '2025',
        periodEnd: '2025-12-31',
        dueDate: '2026-09-30',
        status: 'upcoming',
        reminderDaysBefore: [60, 30, 14, 7, 1],
      },
      {
        id: 'ob-fy2026',
        entityId: 'ent-uk',
        obligationCode: 'gb_annual_accounts',
        periodKey: '2026',
        periodEnd: '2026-12-31',
        dueDate: '2027-09-30',
        status: 'upcoming',
        reminderDaysBefore: [60, 30, 14, 7, 1],
      },
    ]
    const updateCalls: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = []
    const fakeTx = {
      financeRegisterMonitor: {
        findUnique: async () => ({
          configVersion: 1,
          lastCheckedAt: null,
          lastSnapshotJson: { accountsNextDue: '2026-09-30' },
        }),
        updateMany: async () => ({ count: 1 }),
      },
      financeRegisterChangeEvent: { create: async () => ({}) },
      financeEntity: { update: async () => ({}) },
      financeComplianceObligation: {
        findUnique: async ({ where }: {
          where: { entityId_obligationCode_periodKey: { entityId: string; obligationCode: string; periodKey: string } }
        }) => {
          const key = where.entityId_obligationCode_periodKey
          return obligations.find(o => o.entityId === key.entityId
            && o.obligationCode === key.obligationCode && o.periodKey === key.periodKey) ?? null
        },
        findFirst: async ({ where }: { where: { periodEnd?: string } }) =>
          obligations.find(o => o.periodEnd === where.periodEnd) ?? null,
        updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          updateCalls.push(args)
          const row = obligations.find(o => o.id === args.where.id)
          if (row) row.dueDate = String(args.data.dueDate)
          return { count: row ? 1 : 0 }
        },
        create: async () => ({}),
      },
    }
    const fakePrisma = {
      financeRegisterMonitor: {
        findMany: async () => [{
          id: 'mon-uk',
          organizationId: 'org-1',
          teamId: 'team-1',
          entityId: 'ent-uk',
          registerCode: 'gb_companies_house',
          registerName: 'Companies House',
          countryCode: 'GB',
          externalCompanyId: '12345678',
          pollIntervalHours: 12,
          configVersion: 1,
          lastCheckedAt: null,
          entity: { reportingTimezone: 'Europe/London', fiscalYearStartMonth: 1, fiscalYearStartDay: 1 },
        }],
        updateMany: async () => ({ count: 1 }),
      },
      financeComplianceObligation: { findMany: async () => [] },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, {
      now,
      companiesHouseApiKey: 'test-key',
      fetchFn: async () => new Response(JSON.stringify({
        company_name: 'ACME UK LTD',
        company_status: 'active',
        accounts: { next_due: '2026-10-15' },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    })

    assert.equal(res.changed, 1)
    assert.equal(obligations[0]!.dueDate, '2026-10-15')
    assert.equal(obligations[1]!.dueDate, '2027-09-30')
    assert.equal(updateCalls.length, 1)
    assert.equal(updateCalls[0]!.where.id, 'ob-fy2025')
    assert.deepEqual(
      (updateCalls[0]!.where.status as { notIn: string[] }).notIn,
      ['submitted', 'paid', 'waived', 'dismissed'],
    )
  })

  it('skips cleanly when the derived period is already closed without mutating older open periods', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const obligations = [
      { id: 'ob-fy2024', entityId: 'ent-uk', obligationCode: 'gb_annual_accounts', periodKey: '2024',
        periodEnd: '2024-12-31', dueDate: '2025-09-30', status: 'overdue', reminderDaysBefore: [60, 30, 14, 7, 1] },
      { id: 'ob-fy2025', entityId: 'ent-uk', obligationCode: 'gb_annual_accounts', periodKey: '2025',
        periodEnd: '2025-12-31', dueDate: '2026-09-30', status: 'submitted', reminderDaysBefore: [60, 30, 14, 7, 1] },
    ]
    let updateCalled = false
    let createCalled = false
    const fakeTx = {
      financeRegisterMonitor: {
        findUnique: async () => ({ configVersion: 1, lastCheckedAt: null,
          lastSnapshotJson: { accountsNextDue: '2026-09-30' } }),
        updateMany: async () => ({ count: 1 }),
      },
      financeRegisterChangeEvent: { create: async () => ({}) },
      financeEntity: { update: async () => ({}) },
      financeComplianceObligation: {
        findUnique: async ({ where }: {
          where: { entityId_obligationCode_periodKey: { entityId: string; obligationCode: string; periodKey: string } }
        }) => {
          const key = where.entityId_obligationCode_periodKey
          return obligations.find(o => o.entityId === key.entityId
            && o.obligationCode === key.obligationCode && o.periodKey === key.periodKey) ?? null
        },
        findFirst: async () => obligations[0] ?? null,
        updateMany: async () => { updateCalled = true; return { count: 1 } },
        create: async () => { createCalled = true; return {} },
      },
    }
    const fakePrisma = {
      financeRegisterMonitor: {
        findMany: async () => [{
          id: 'mon-uk-closed', organizationId: 'org-1', teamId: 'team-1', entityId: 'ent-uk',
          registerCode: 'gb_companies_house', registerName: 'Companies House', countryCode: 'GB',
          externalCompanyId: '12345678', pollIntervalHours: 12, configVersion: 1, lastCheckedAt: null,
          entity: { reportingTimezone: 'Europe/London', fiscalYearStartMonth: 1, fiscalYearStartDay: 1 },
        }],
        updateMany: async () => ({ count: 1 }),
      },
      financeComplianceObligation: { findMany: async () => [] },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, {
      now,
      companiesHouseApiKey: 'test-key',
      fetchFn: async () => new Response(JSON.stringify({
        company_name: 'ACME UK LTD', company_status: 'active', accounts: { next_due: '2026-10-15' },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    })

    assert.equal(res.changed, 1)
    assert.equal(updateCalled, false)
    assert.equal(createCalled, false)
    assert.equal(obligations[0]!.dueDate, '2025-09-30')
    assert.equal(obligations[1]!.dueDate, '2026-09-30')
  })
})
