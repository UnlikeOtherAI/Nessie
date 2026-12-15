import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from '../../packages/team-admin/test/sms-domain-support.js'
import { allocateSmsNumber } from '@nessie/team-admin'
import { setSmsPrepaidConsent } from '../src/services/comms/sms-prepaid-consent.js'

for (const scenario of ['hold_only', 'grant_only', 'retirement_wins', 'membership_revoked'] as const) {
  test(`prepaid consent ${scenario} preserves the selected allocation and authority fence`, async () => withSmsNumber(async (f) => {
    const user = await f.prisma.user.create({ data: { id: f.actor.userId,
      email: `${randomUUID()}@example.test`, displayName: 'Local fixture owner' } })
    const team = f.teams[0]!
    await f.prisma.organizationMember.create({ data: { organizationId: f.organizationId, userId: user.id, role: 'owner' } })
    await f.prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
    const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, teamId: team.id,
      ownerUserId: user.id, name: 'Fixture assistant', visibility: 'team', agentKind: 'shared' } })
    try {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId: team.id, name: 'Support', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
        where: { numberId: f.number.id, endedAt: null },
      })
      const delegate = await f.prisma.commsEndpointAgentAccess.create({ data: { organizationId: f.organizationId,
        endpointId: allocation.endpointId, agentId: agent.id, grantedByUserId: user.id } })
      const number = await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })
      const actor = { actionContext: { correlationId: randomUUID(), requestId: randomUUID() },
        actor: { actorId: user.id, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId: f.organizationId, projectId: team.projectId, teamId: team.id } } as never
      let holds = 0, grants = 0, revoked = 0, retired = 0
      const action = setSmsPrepaidConsent(f.prisma, actor, number.id, team.id, {
        revision: number.revision, idempotencyKey: randomUUID(), reserveCredits: scenario === 'hold_only' ? '20' : null,
        authorizeAgent: scenario !== 'hold_only',
      }, {
        assuranceResolver: async () => 'fixture-assurance',
        machine: { revokeGrant: async () => { revoked++ }, retireStanding: async () => { retired++ } },
        billing: { subject: { organizationId: 'fixture-uoa-org', teamId: 'fixture-uoa-team', userId: 'fixture-uoa-user', tokenVersion: 7 },
          standingHold: async (resource, captured, credits) => {
            holds++; assert.equal(captured, allocation.id); assert.equal(credits, '20')
            return { number_id: resource, allocation_id: captured, state: 'active', reserved_credits: credits }
          },
          grant: async (resource, captured, agentDelegate, key) => {
            grants++; assert.equal(captured, allocation.id); assert.equal(agentDelegate, delegate.id)
            if (scenario === 'retirement_wins') {
              await setSmsPrepaidConsent(f.prisma, actor, number.id, team.id, {
                revision: number.revision, idempotencyKey: randomUUID(), reserveCredits: null, authorizeAgent: false,
              }, { assuranceResolver: async () => 'fixture-assurance' })
              assert.equal((await f.prisma.smsOperation.findUniqueOrThrow({ where: { id: key } })).state, 'retiring')
              await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: `sms-prepaid-retire:${key}` } })
            }
            if (scenario === 'membership_revoked') {
              await f.prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
              await f.prisma.organizationMember.update({ where: { organizationId_userId: {
                organizationId: f.organizationId, userId: user.id } }, data: { deactivatedAt: new Date() } })
            }
            return { id: key, number_id: resource, allocation_id: captured,
              delegate_id: agentDelegate, max_segments: 49, state: 'active' }
          },
        },
      })
      if (['retirement_wins', 'membership_revoked'].includes(scenario)) {
        await assert.rejects(action, { code: 'PREPAID_SCOPE_CHANGED' })
        assert.equal(revoked, 1); assert.equal(retired, 0)
        assert.equal(await f.prisma.smsOperation.count({ where: { numberId: number.id, kind: 'prepaid', state: 'active' } }), 0)
      } else assert.equal((await action).state, 'active')
      assert.equal(holds, scenario === 'hold_only' ? 1 : 0)
      assert.equal(grants, scenario === 'hold_only' ? 0 : 1)
    } finally {
      await f.prisma.agent.delete({ where: { id: agent.id } })
      await f.prisma.organizationMember.deleteMany({ where: { userId: user.id } })
      await f.prisma.teamMember.deleteMany({ where: { userId: user.id } })
      await f.prisma.user.delete({ where: { id: user.id } })
    }
  }))
}
