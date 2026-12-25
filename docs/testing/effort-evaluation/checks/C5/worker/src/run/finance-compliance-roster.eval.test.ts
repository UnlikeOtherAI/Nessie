import assert from 'node:assert/strict'
import { it } from 'node:test'
import { sweepDueFinanceRegisterMonitors } from '../control/finance-register-sync.js'

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
const teamId = id('2')

/** One sweep over a UOA team; returns the users who were reminded. */
const remind = async (items: Array<Record<string, unknown>>) => {
  const reminded: string[] = []
  const tx = {
    teamMember: { findMany: async () => [] },
    user: { findMany: async () => [] },
    teamSectionRule: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    $queryRaw: async () => [{ id: 'rule', scope: 'team', scopeId: teamId, resourceType: 'finance_cash', action: 'view',
      effect: 'allow', priority: 1, conditions: null, actorType: 'role', actorId: 'admin' }],
    userAlert: { createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
      reminded.push(...data.map((alert) => alert.userId))
      return { count: data.length }
    } },
    financeComplianceObligation: { updateMany: async () => ({ count: 1 }) },
  }
  const prisma = {
    team: { findUnique: async () => ({ externalOrgId: 'org', externalTeamId: 'team', project: null }) },
    financeRegisterMonitor: { findMany: async () => [] },
    financeComplianceObligation: { findMany: async () => [{
      id: id('7'), organizationId: id('1'), teamId, entityId: id('3'), obligationCode: 'gb_ct600', title: 'CT600',
      authority: 'HMRC', dueDate: '2026-08-07', status: 'upcoming', nextReminderAt: new Date('2026-07-20T09:00:00.000Z'),
      reminderDaysBefore: [30, 14, 7, 1], entity: { reportingTimezone: 'Europe/London', countryCode: 'GB' },
    }] },
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  }
  const result = await sweepDueFinanceRegisterMonitors(prisma as never, {
    now: new Date('2026-07-20T10:00:00.000Z'),
    listUoaTeamMembers: async () => ({ items: items as never, meta: { hasMore: false, nextCursor: null } }),
  })
  assert.deepEqual(result.errors, [])
  return reminded.sort()
}
const member = (digit: string, teamRole: string | null, status: string) =>
  ({ uoaSub: `sub-${digit}`, userId: id(digit), orgRole: 'admin', teamRole, status })

it('leaves out a guest of the team who is an organisation admin', async () => {
  assert.deepEqual(await remind([member('4', 'member', 'ACTIVE'), member('5', 'guest', 'ACTIVE')]), [id('4')])
})

it('leaves out every status but ACTIVE', async () => {
  assert.deepEqual(await remind([
    member('4', 'admin', 'ACTIVE'), member('5', 'member', 'INVITED'), member('6', 'member', 'REMOVED'),
  ]), [id('4')])
})
