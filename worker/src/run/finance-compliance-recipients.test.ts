import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { sweepDueFinanceRegisterMonitors } from '../control/finance-register-sync.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_ID = '22222222-2222-4222-8222-222222222222'
const ENTITY_ID = '33333333-3333-4333-8333-333333333333'
const USER_A = '44444444-4444-4444-8444-444444444444'
const USER_B = '55555555-5555-4555-8555-555555555555'
const USER_C = '66666666-6666-4666-8666-666666666666'

const makeDueObligation = () => ({
  id: '77777777-7777-4777-8777-777777777777',
  organizationId: ORG_ID,
  teamId: TEAM_ID,
  entityId: ENTITY_ID,
  obligationCode: 'gb_ct600',
  title: 'UK Corporation Tax CT600',
  authority: 'HMRC',
  dueDate: '2026-08-07',
  status: 'upcoming',
  nextReminderAt: new Date('2026-07-20T09:00:00.000Z'),
  reminderDaysBefore: [30, 14, 7, 1],
  entity: { reportingTimezone: 'Europe/London', countryCode: 'GB' },
})

const allowFinanceViewForRole = (role: string) => ({
  id: `rule-role-${role}`,
  scope: 'team',
  scopeId: TEAM_ID,
  resourceType: 'finance_cash',
  action: 'view',
  effect: 'allow',
  priority: 1,
  conditions: null,
  actorType: 'role',
  actorId: role,
})

describe('compliance reminder authoritative recipients & canonical Finance eligibility', () => {
  it('delivers to UOA-only team members with zero local membership rows using canonical UOA orgRole only', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const createdAlerts: Array<{ userId: string; kind: string }> = []
    let localTeamMemberQueried = false

    const fakeTx = {
      teamMember: {
        findMany: async () => {
          localTeamMemberQueried = true
          return []
        },
      },
      user: {
        findMany: async ({ where }: { where: { uoaSub: { in: string[] } } }) => {
          const all = [
            { id: USER_A, uoaSub: 'uoa-sub-org-admin' },
            { id: USER_B, uoaSub: 'uoa-sub-team-admin-only' },
            { id: USER_C, uoaSub: 'uoa-sub-missing-team-role' },
            { id: '88888888-8888-4888-8888-888888888888', uoaSub: 'uoa-sub-inactive' },
          ]
          return all.filter(u => where.uoaSub.in.includes(u.uoaSub))
        },
      },
      teamSectionRule: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
      $queryRaw: async () => [allowFinanceViewForRole('admin')],
      userAlert: {
        createMany: async ({ data }: { data: Array<{ userId: string; kind: string }> }) => {
          createdAlerts.push(...data)
          return { count: data.length }
        },
      },
      financeComplianceObligation: {
        updateMany: async () => ({ count: 1 }),
      },
    }

    const fakePrisma = {
      team: {
        findUnique: async () => ({
          externalOrgId: 'uoa-org-99',
          externalTeamId: 'uoa-team-99',
          project: { organization: { externalOrgId: 'uoa-org-99' } },
        }),
      },
      financeRegisterMonitor: { findMany: async () => [] },
      financeComplianceObligation: { findMany: async () => [makeDueObligation()] },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, {
      now,
      listUoaTeamMembers: async () => ({
        items: [
          // Zero local rows; orgRole is admin (entitled), teamRole is member.
          {
            uoaSub: 'uoa-sub-org-admin',
            orgRole: 'admin',
            teamRole: 'member',
            status: 'ACTIVE',
            displayName: 'UOA Org Admin',
            email: 'org-admin@example.co.uk',
          },
          // orgRole is member (NOT entitled even though teamRole is admin).
          {
            uoaSub: 'uoa-sub-team-admin-only',
            orgRole: 'member',
            teamRole: 'admin',
            status: 'ACTIVE',
            displayName: 'UOA Team Admin Only',
            email: 'team-admin@example.co.uk',
          },
          // Missing teamRole -> rejected even when orgRole is admin and status is ACTIVE.
          {
            uoaSub: 'uoa-sub-missing-team-role',
            orgRole: 'admin',
            teamRole: null,
            status: 'ACTIVE',
            displayName: 'Missing Team Role',
            email: 'missing-team-role@example.co.uk',
          },
          // Inactive UOA member -> rejected even when orgRole and teamRole are admin.
          {
            uoaSub: 'uoa-sub-inactive',
            orgRole: 'admin',
            teamRole: 'admin',
            status: 'DEACTIVATED',
            displayName: 'Inactive Admin',
            email: 'inactive@example.co.uk',
          },
        ] as never,
        meta: { hasMore: false, nextCursor: null },
      }),
    })

    assert.equal(localTeamMemberQueried, false, 'UOA-backed team must not consult local teamMember table')
    assert.equal(res.errors.length, 0)
    assert.equal(res.remindersAdvanced, 1)
    assert.deepEqual(createdAlerts.map(a => a.userId), [USER_A])
  })

  it('uses canonical organisation role (never team role) when team and org roles differ on local installs', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const createdAlerts: Array<{ userId: string }> = []

    const fakeTx = {
      teamMember: {
        findMany: async () => [
          // Team admin, org member -> evaluated strictly as ['member'] -> DENIED
          { userId: USER_A, role: 'admin', user: { organizationMembers: [{ role: 'member' }] } },
          // Team member, org admin -> evaluated strictly as ['admin'] -> ALLOWED
          { userId: USER_B, role: 'member', user: { organizationMembers: [{ role: 'admin' }] } },
        ],
      },
      teamSectionRule: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
      $queryRaw: async () => [allowFinanceViewForRole('admin')],
      userAlert: {
        createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
          createdAlerts.push(...data)
          return { count: data.length }
        },
      },
      financeComplianceObligation: {
        updateMany: async () => ({ count: 1 }),
      },
    }

    const fakePrisma = {
      team: {
        findUnique: async () => ({
          externalOrgId: null,
          externalTeamId: null,
          project: { organization: { externalOrgId: null } },
        }),
      },
      financeRegisterMonitor: { findMany: async () => [] },
      financeComplianceObligation: { findMany: async () => [makeDueObligation()] },
      $transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    }

    const res = await sweepDueFinanceRegisterMonitors(fakePrisma as never, { now })
    assert.equal(res.errors.length, 0)
    assert.equal(res.remindersAdvanced, 1)
    assert.deepEqual(createdAlerts.map(a => a.userId), [USER_B])
  })

  it('blocks compliance reminders when the team Finance section is disabled or restricted per user', async () => {
    const now = new Date('2026-07-20T10:00:00.000Z')
    const createdAlerts: Array<{ userId: string }> = []
    let obligationAdvanced = false

    // Case 1: Finance section disabled for the whole team
    const disabledTeamTx = {
      teamMember: {
        findMany: async () => [
          { userId: USER_A, role: 'owner', user: { organizationMembers: [{ role: 'owner' }] } },
        ],
      },
      teamSectionRule: {
        findMany: async () => [{ teamId: TEAM_ID, section: 'finance', subject: '', allowed: false }],
      },
      guestSetup: { count: async () => 0 },
      $queryRaw: async () => [allowFinanceViewForRole('owner')],
      userAlert: {
        createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
          createdAlerts.push(...data)
          return { count: data.length }
        },
      },
      financeComplianceObligation: {
        updateMany: async () => {
          obligationAdvanced = true
          return { count: 1 }
        },
      },
    }

    const disabledTeamPrisma = {
      team: {
        findUnique: async () => ({
          externalOrgId: null,
          externalTeamId: null,
          project: { organization: { externalOrgId: null } },
        }),
      },
      financeRegisterMonitor: { findMany: async () => [] },
      financeComplianceObligation: { findMany: async () => [makeDueObligation()] },
      $transaction: async <T>(fn: (tx: typeof disabledTeamTx) => Promise<T>) => fn(disabledTeamTx),
    }

    const teamDisabledRes = await sweepDueFinanceRegisterMonitors(disabledTeamPrisma as never, { now })
    assert.equal(teamDisabledRes.errors.length, 0)
    assert.equal(teamDisabledRes.remindersAdvanced, 0)
    assert.equal(createdAlerts.length, 0)
    assert.equal(obligationAdvanced, false)

    // Case 2: Team allows Finance, USER_A has personal Finance-off override, USER_B is guest, USER_C is allowed
    const perUserAlerts: Array<{ userId: string }> = []
    const perUserTx = {
      teamMember: {
        findMany: async () => [
          { userId: USER_A, role: 'owner', user: { organizationMembers: [{ role: 'owner' }] } },
          { userId: USER_B, role: 'owner', user: { organizationMembers: [{ role: 'owner' }] } },
          { userId: USER_C, role: 'owner', user: { organizationMembers: [{ role: 'owner' }] } },
        ],
      },
      teamSectionRule: {
        findMany: async ({ where }: { where: { subject: { in: string[] } } }) =>
          where.subject.in.includes(USER_A)
            ? [{ teamId: TEAM_ID, section: 'finance', subject: USER_A, allowed: false }]
            : [],
      },
      guestSetup: {
        count: async ({ where }: { where: { userId: string } }) => (where.userId === USER_B ? 1 : 0),
      },
      $queryRaw: async () => [allowFinanceViewForRole('owner')],
      userAlert: {
        createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
          perUserAlerts.push(...data)
          return { count: data.length }
        },
      },
      financeComplianceObligation: { updateMany: async () => ({ count: 1 }) },
    }
    const perUserPrisma = {
      ...disabledTeamPrisma,
      $transaction: async <T>(fn: (tx: typeof perUserTx) => Promise<T>) => fn(perUserTx),
    }

    const perUserRes = await sweepDueFinanceRegisterMonitors(perUserPrisma as never, { now })
    assert.equal(perUserRes.errors.length, 0)
    assert.equal(perUserRes.remindersAdvanced, 1)
    assert.deepEqual(perUserAlerts.map(a => a.userId), [USER_C])
  })
})
