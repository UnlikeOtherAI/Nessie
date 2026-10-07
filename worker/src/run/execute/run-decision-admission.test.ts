import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { serializeDecisionRequest, type DecisionModelClient } from '@nessie/runtime'
import { createAdmittedRunDecision } from './run-decision-admission.js'
import type { RunContext } from './types.js'

test('finite decisions retain protected state and settle physical root usage before returning', async () => {
  let budget = { limits: { maxTokens: 100_000, maxCalls: 20, maxToolCalls: 20,
    maxActiveMs: 1_000_000, maxWallMs: 1_000_000 },
  createdAt: new Date().toISOString(), reservations: [] as Array<{
    state: string; tokens: number; activeMs: number
  }> }
  const root = () => ({ id: 'root', goalOwnerKind: null, goalOwnerId: null, status: 'running',
    createdAt: new Date(), goalBudgetState: budget })
  const tx = { $executeRaw: async () => 1, run: { findUniqueOrThrow: async () => root(),
    update: async ({ data }: { data: { goalBudgetState: typeof budget } }) => {
      budget = data.goalBudgetState
      return root()
    } } }
  const fake = { $transaction: async (work: (value: typeof tx) => Promise<unknown>) => work(tx) }
  const prisma = fake as unknown as PrismaClient
  const order: string[] = []
  const context = { run: { id: 'root' },
    admitProviderContext: async () => {
      order.push('protected')
      return [{ role: 'system' as const, content: 'Exact admitted request, žádné další výdaje.' }]
    }, assertContextSources: async () => { order.push('source') },
  } as unknown as RunContext
  let calls = 0
  const client: DecisionModelClient = { evaluate: async (input) => {
    order.push('provider')
    calls++
    assert.equal(budget.reservations[0]?.state, 'reserved')
    assert.deepEqual(input.state['protectedRunContext'], [
      { role: 'system', content: 'Exact admitted request, žádné další výdaje.' },
    ])
    await input.onUsage?.({ inputTokens: 20, outputTokens: 10 })
    return { q: { type: 'choice', choice: 'yes', probabilities: { yes: 1 } } }
  } }
  const evaluate = createAdmittedRunDecision(prisma, context, client,
    { organizationId: 'fixture-org', actorId: 'fixture-actor', runId: 'root' })
  const input = { state: { result: 'done' }, questions: {
    q: { type: 'choice' as const, instructions: 'Finished?', criteria: { yes: 'Done' } },
  } }
  await evaluate(input)
  assert.deepEqual(order, ['protected', 'source', 'provider'])
  assert.equal(budget.reservations[0]?.state, 'confirmed')
  assert.equal(budget.reservations[0]?.tokens, 30)
  await assert.rejects(evaluate({ ...input, state: { oversized: 'x'.repeat(50_000) } }),
    error => error instanceof Error && error.name === 'DecisionInputLimitError')
  assert.equal(budget.reservations.length, 1, 'oversized exact state must fail before reserving')
  let checks = 0
  context.assertContextSources = async () => { if (++checks === 2) throw new Error('Source revoked before wire') }
  client.evaluate = async (request) => {
    await request.onBeforeRequest?.({ requestId: 'fixture-request',
      body: serializeDecisionRequest('typesafe-ai/jev', request.state, request.questions) })
    throw new Error('Unreachable provider effect')
  }
  await assert.rejects(evaluate(input), /Source revoked before wire/)
  assert.equal(budget.reservations[1]?.state, 'unused')
  assert.equal(budget.reservations[1]?.tokens, 0)
  context.assertContextSources = async () => { throw new Error('Source revoked') }
  await assert.rejects(evaluate(input), /Source revoked/)
  assert.equal(calls, 1)
  assert.equal(budget.reservations.length, 2, 'revoked source cannot reserve or dispatch')
  context.assertContextSources = async () => undefined
  context.admitProviderContext = async () => [{ role: 'user', content: 'Read the actual image.',
    images: [{ mime: 'image/png', dataBase64: 'AA==' }] }]
  await assert.rejects(evaluate(input), /cannot admit visual requirements/)
  assert.equal(budget.reservations.length, 2, 'unsupported protocol cannot reserve or dispatch')
})
