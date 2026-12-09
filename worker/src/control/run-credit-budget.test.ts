import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareRunCreditBudget } from './run-credit-budget.js'

const RUN = '00000000-0000-4000-8000-000000000011'
const ROOT = '00000000-0000-4000-8000-000000000010'
const ORG = '00000000-0000-4000-8000-000000000002'
const TEAM = '00000000-0000-4000-8000-000000000004'
const AGENT = '00000000-0000-4000-8000-000000000005'
const THREAD = '00000000-0000-4000-8000-000000000006'
const TASK = '00000000-0000-4000-8000-000000000007'
const MESSAGE = '00000000-0000-4000-8000-000000000008'
const manager = {
  actor: { actorId: '00000000-0000-4000-8000-000000000001',
    actorType: 'user', roles: ['owner'] },
  tenant: { organizationId: ORG, teamId: TEAM },
  actionContext: { requestId: 'request-1', uoaIdentity: {
    organizationId: 'uoa-org', teamId: 'uoa-team',
    subject: 'manager', tokenVersion: 7,
  } },
}
const identity = { organizationId: 'uoa-org', teamId: 'uoa-team',
  subject: 'manager', tokenVersion: 7 }
const origin = { organizationId: ORG, teamId: TEAM,
  projectId: '00000000-0000-4000-8000-000000000003',
  uoaOrgId: 'uoa-org', uoaTeamId: 'uoa-team', ownerSubject: 'owner',
  admittedAt: new Date('2026-10-04T19:00:00.000Z') }
const payload = { runId: RUN, authorizerActorContext: manager }
const heldPayload = { actorContext: manager, agentId: AGENT, threadId: THREAD,
  taskId: TASK, messageId: MESSAGE, runId: RUN,
  creditBudgetIntent: { limitCredits: '12.125' } }

const setup = (input: { changedOwner?: boolean; failRegister?: boolean;
  installed?: boolean; revoked?: boolean; selfOwned?: boolean;
  rootScope?: { projectId?: string; teamId?: string } } = {}) => {
  const calls: string[] = []
  let released = false
  let installed = input.installed ?? false
  const prisma = {
    queueJob: {
      findFirst: async () => ({ id: 'job-id', payload: heldPayload,
        status: released ? 'pending' : 'budget_held' }),
      updateMany: async ({ where }: { where: { status: string } }) => {
        assert.equal(where.status, 'budget_held')
        released = true
        return { count: 1 }
      },
    },
    runBillingOrigin: { findUnique: async ({ where }: { where: { runId: string } }) =>
      where.runId === ROOT ? { ...origin,
        ownerSubject: input.changedOwner ? 'another-owner' : origin.ownerSubject,
        runId: ROOT, budgetRunId: ROOT, ...input.rootScope }
        : { ...origin, ownerSubject: input.selfOwned ? identity.subject : origin.ownerSubject,
          runId: RUN, budgetRunId: ROOT } },
  }
  const budget = () => ({ product: 'nessie', organization_id: 'uoa-org', team_id: 'uoa-team',
    budgets: installed ? [{ scope_type: 'run', scope_id: RUN,
      period: 'per_run', mode: 'enforce', limit_credits: '12.125000',
      block_humans_when_over: true, degrade_model: null, degrade_provider: null }] : [] })
  const client = {
    register: async (_identity: unknown, scope: { scope_id: string }) => {
      calls.push(`register:${scope.scope_id}`)
      if (input.failRegister) throw new Error('UOA unavailable')
    },
    list: async () => { calls.push('list'); return budget() },
    put: async () => { calls.push('put'); installed = true; return budget() },
  }
  const deps = { client, loadIdentity: async () => identity,
    teamMatches: async () => !input.revoked }
  return { prisma, deps, calls, isReleased: () => released }
}

test('a failed or revoked authority never releases a capped run', async () => {
  const failed = setup({ failRegister: true })
  await assert.rejects(prepareRunCreditBudget(failed.prisma as never,
    payload as never, failed.deps as never), /UOA unavailable/)
  assert.equal(failed.isReleased(), false)

  const revoked = setup({ revoked: true })
  await assert.rejects(prepareRunCreditBudget(revoked.prisma as never,
    payload as never, revoked.deps as never), /current linked UOA team/)
  assert.equal(revoked.calls.length, 0)
  assert.equal(revoked.isReleased(), false)
})

test('lost UOA acknowledgement reads the exact cap and releases once', async () => {
  const state = setup({ installed: true })
  await prepareRunCreditBudget(state.prisma as never, payload as never,
    state.deps as never)
  assert.deepEqual(state.calls, [`register:${ROOT}`, `register:${RUN}`, 'list'])
  assert.equal(state.isReleased(), true)
  await prepareRunCreditBudget(state.prisma as never, payload as never,
    state.deps as never)
  assert.deepEqual(state.calls, [`register:${ROOT}`, `register:${RUN}`, 'list'])
})

test('a new cap installs once after both frozen scopes and confirms readback', async () => {
  const state = setup()
  await prepareRunCreditBudget(state.prisma as never, payload as never,
    state.deps as never)
  assert.deepEqual(state.calls, [`register:${ROOT}`, `register:${RUN}`,
    'list', 'put', 'list'])
  assert.equal(state.isReleased(), true)
})

test('a root in another project releases the cap; a root in another team holds it', async () => {
  const specialist = setup({ rootScope: { projectId: '00000000-0000-4000-8000-000000000009' } })
  await prepareRunCreditBudget(specialist.prisma as never, payload as never,
    specialist.deps as never)
  assert.equal(specialist.isReleased(), true)

  const foreign = setup({ rootScope: { teamId: '00000000-0000-4000-8000-000000000099' } })
  await assert.rejects(prepareRunCreditBudget(foreign.prisma as never,
    payload as never, foreign.deps as never), /original root billing proof/)
  assert.equal(foreign.calls.length, 0)
  assert.equal(foreign.isReleased(), false)
})

test('a member-owned physical continuation preserves another owner’s root ceiling', async () => {
  const state = setup({ changedOwner: true, selfOwned: true })
  const memberPayload = { ...payload, authorizerActorContext: {
    ...manager, actor: { ...manager.actor, roles: ['member'] },
  } }
  await prepareRunCreditBudget(state.prisma as never, memberPayload as never,
    state.deps as never)
  assert.deepEqual(state.calls, [`register:${RUN}`, 'list', 'put', 'list'])
  assert.equal(state.isReleased(), true)
})
