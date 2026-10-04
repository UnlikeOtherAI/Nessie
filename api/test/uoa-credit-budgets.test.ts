import assert from 'node:assert/strict'
import test from 'node:test'
import { billingCreditBudgetV1ConformanceFixture } from '@unlikeotherai/billing-statement-protocol'

import {
  listUoaCreditBudgets,
  putUoaCreditBudget,
} from '../src/services/uoa-credit-budgets.js'
import { actorContext, env, prisma } from './uoa-billing-statement-fixtures.js'

const list = {
  ...billingCreditBudgetV1ConformanceFixture,
  product: 'nessie', organization_id: 'uoa-org', team_id: 'uoa-team',
  budgets: billingCreditBudgetV1ConformanceFixture.budgets.map((budget) => ({
    ...budget, scope_id: 'uoa-team',
  })),
}

test('credit budgets use the selected signed subject and preserve UOA credit values', async () => {
  const requests: Array<{ method: string; path: string; query: string; body: unknown; aud: string }> = []
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input.toString())
    const actor = new Headers(init?.headers).get('x-uoa-actor')
    assert.ok(actor)
    const claims = JSON.parse(Buffer.from(actor.split('.')[1]!, 'base64url').toString()) as { aud: string }
    requests.push({ method: init?.method ?? '', path: url.pathname, query: url.search,
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null, aud: claims.aud })
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  const result = await listUoaCreditBudgets(prisma() as never, actorContext as never, deps)
  assert.equal(result.budgets[0]?.remaining_credits, list.budgets[0]?.remaining_credits)
  assert.deepEqual(requests, [{ method: 'GET', path: '/billing/v1/credit-budgets',
    query: '?product=nessie&organization_id=uoa-org&team_id=uoa-team', body: null,
    aud: 'https://1.1.1.1/billing/v1/credit-budgets' }])
})

test('credit budget writes cannot choose another product, organisation, team, or human exemption', async () => {
  const requests: Array<Record<string, unknown>> = []
  const deps = { env, fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      requests.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return new Response(JSON.stringify(list.budgets[0]))
    }
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  await putUoaCreditBudget(prisma() as never, actorContext as never, {
    scope_type: 'team', period: 'monthly', mode: 'enforce', limit_credits: '1000.25',
    warn_threshold_percent: 80, degrade_model: null, degrade_provider: null,
  }, deps)
  assert.deepEqual(requests[0], {
    product: 'nessie', organization_id: 'uoa-org', team_id: 'uoa-team',
    scope_type: 'team', scope_id: 'uoa-team', period: 'monthly', mode: 'enforce',
    limit_credits: '1000.25', warn_threshold_percent: 80,
    degrade_model: null, degrade_provider: null, block_humans_when_over: true,
  })
  await assert.rejects(listUoaCreditBudgets(prisma() as never, actorContext as never, {
    env, fetchImpl: (async () => new Response(JSON.stringify({ ...list, team_id: 'another-team' }))) as typeof fetch,
  }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('a manager registers the immutable selected-team project before a finite cap', async () => {
  const projectId = '00000000-0000-4000-8000-000000000005'
  const createdAt = new Date('2026-10-04T18:00:00.123Z')
  const calls: Array<{ path: string; method: string; body: Record<string, unknown>;
    claims: Record<string, unknown> }> = []
  const fakePrisma = {
    ...prisma(),
    project: {
      findFirst: async () => ({ id: projectId }),
      findUniqueOrThrow: async () => ({ createdAt }),
    },
  }
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input.toString()).pathname
    const method = init?.method ?? ''
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    const actor = new Headers(init?.headers).get('x-uoa-actor')!
    const claims = JSON.parse(Buffer.from(actor.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>
    calls.push({ path, method, body, claims })
    if (path.endsWith('/scopes')) return new Response(JSON.stringify({
      status: 'registered', scope_type: 'project', scope_id: projectId,
      created_at: createdAt.toISOString(),
    }), { status: 201 })
    if (method === 'PUT') return new Response(JSON.stringify(list.budgets[0]))
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  await putUoaCreditBudget(fakePrisma as never, actorContext as never, {
    scope_type: 'project', scope_id: projectId, period: 'monthly', mode: 'enforce',
    limit_credits: '500', warn_threshold_percent: 80,
    degrade_model: null, degrade_provider: null,
  }, deps)
  assert.deepEqual(calls.map(({ method, path }) => `${method} ${path}`), [
    'POST /billing/v1/credit-budgets/scopes',
    'PUT /billing/v1/credit-budgets',
    'GET /billing/v1/credit-budgets',
  ])
  assert.deepEqual(calls[0]?.claims.native_scope, calls[0]?.body)
  assert.equal(calls[0]?.body.created_at, createdAt.toISOString())
  assert.equal(calls[0]?.claims.aud,
    'https://1.1.1.1/billing/v1/credit-budgets/scopes')
})
