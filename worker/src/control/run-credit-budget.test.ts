import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareRunCreditBudget } from './run-credit-budget.js'

const RUN = '00000000-0000-4000-8000-000000000011'
const payload = {
  runId: RUN,
  authorizerActorContext: {
    actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: '00000000-0000-4000-8000-000000000002',
      teamId: '00000000-0000-4000-8000-000000000004' },
    actionContext: { requestId: 'request-1' },
  },
}

const setup = (heldRows: number) => {
  const updates: unknown[] = []
  const notified: unknown[] = []
  const prisma = {
    queueJob: {
      updateMany: async (input: unknown) => {
        updates.push(input)
        return { count: heldRows }
      },
    },
    $executeRaw: async (query: unknown) => { notified.push(query); return 1 },
  }
  return { prisma, updates, notified }
}

test('an earlier held run is released without asking UnlikeOtherAI for a cap', async () => {
  const state = setup(1)
  await prepareRunCreditBudget(state.prisma as never, payload as never)
  assert.deepEqual(state.updates, [{
    where: { topic: 'run.execute', status: 'budget_held', payload: { path: ['runId'], equals: RUN } },
    data: { status: 'pending' },
  }])
  assert.equal(state.notified.length, 1, 'the released run is announced so a consumer claims it')
})

test('a run already released, running or finished is left alone', async () => {
  const state = setup(0)
  await prepareRunCreditBudget(state.prisma as never, payload as never)
  assert.equal(state.updates.length, 1)
  assert.equal(state.notified.length, 0)
})
