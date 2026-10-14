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
const managerCapability = { canManageBilling: true,
  scope: { organisationId: 'uoa-org', teamId: 'uoa-team', userId: 'uoa-user',
    tokenVersion: 7 } }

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
  }, managerCapability as never, deps)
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
  }, managerCapability as never, deps)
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

for (const projectId of ['project', null]) test(
  `a manager registers physical and root run proof for project scope ${projectId ?? 'none'}`, async () => {
  const rootId = '00000000-0000-4000-8000-000000000010'
  const physicalId = '00000000-0000-4000-8000-000000000011'
  const rootAt = new Date('2026-10-04T18:00:00.123Z')
  const physicalAt = new Date('2026-10-04T19:00:00.123Z')
  const origin = { organizationId: actorContext.tenant.organizationId,
    teamId: actorContext.tenant.teamId, projectId,
    uoaOrgId: 'uoa-org', uoaTeamId: 'uoa-team', ownerSubject: 'original-owner' }
  const rows = new Map([
    [rootId, { ...origin, runId: rootId, budgetRunId: rootId, admittedAt: rootAt }],
    [physicalId, { ...origin, runId: physicalId, budgetRunId: rootId, admittedAt: physicalAt }],
  ])
  const calls: Array<{ method: string; path: string; body: Record<string, unknown>;
    claims: Record<string, unknown> }> = []
  const fakePrisma = { ...prisma(), runBillingOrigin: {
    findUnique: async ({ where }: { where: { runId: string } }) => rows.get(where.runId),
  } }
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input.toString()).pathname
    const method = init?.method ?? ''
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    const token = new Headers(init?.headers).get('x-uoa-actor')!
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>
    calls.push({ method, path, body, claims })
    if (path.endsWith('/scopes')) return new Response(JSON.stringify({
      status: 'registered', scope_type: 'run', scope_id: body.scope_id,
      created_at: body.created_at,
    }), { status: 201 })
    if (method === 'PUT') return new Response(JSON.stringify(list.budgets[0]))
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  await putUoaCreditBudget(fakePrisma as never, actorContext as never, {
    scope_type: 'run', scope_id: physicalId, period: 'per_run', mode: 'enforce',
    limit_credits: '12.5', warn_threshold_percent: 80,
    degrade_model: null, degrade_provider: null,
  }, managerCapability as never, deps)
  assert.deepEqual(calls.map(({ method, path }) => `${method} ${path}`), [
    'POST /billing/v1/credit-budgets/scopes',
    'POST /billing/v1/credit-budgets/scopes',
    'PUT /billing/v1/credit-budgets',
    'GET /billing/v1/credit-budgets',
  ])
  assert.deepEqual(calls.slice(0, 2).map(({ body }) =>
    [body.scope_id, body.created_at, body.owner_sub]), [
    [rootId, rootAt.toISOString(), 'original-owner'],
    [physicalId, physicalAt.toISOString(), 'original-owner'],
  ])
  assert.equal(calls[0]?.claims.sub, 'uoa-user')
  assert.deepEqual(calls[0]?.claims.native_scope, calls[0]?.body)
  assert.equal(calls[2]?.body.scope_id, physicalId)
})

test('a member caps their physical continuation without registering another owner’s root', async () => {
  const rootId = '00000000-0000-4000-8000-000000000010'
  const physicalId = '00000000-0000-4000-8000-000000000011'
  const admittedAt = new Date('2026-10-04T19:00:00.123Z')
  const base = { organizationId: actorContext.tenant.organizationId,
    teamId: actorContext.tenant.teamId, projectId: 'project',
    uoaOrgId: 'uoa-org', uoaTeamId: 'uoa-team' }
  const rows = new Map([
    [rootId, { ...base, runId: rootId, budgetRunId: rootId,
      ownerSubject: 'another-owner', admittedAt }],
    [physicalId, { ...base, runId: physicalId, budgetRunId: rootId,
      ownerSubject: 'uoa-user', admittedAt }],
  ])
  const writes: Array<{ method: string; scopeId?: string }> = []
  const fakePrisma = { ...prisma(), runBillingOrigin: {
    findUnique: async ({ where }: { where: { runId: string } }) => rows.get(where.runId),
  } }
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input.toString()).pathname
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    writes.push({ method: init?.method ?? '', scopeId: body.scope_id as string | undefined })
    if (path.endsWith('/scopes')) return new Response(JSON.stringify({
      status: 'registered', scope_type: 'run', scope_id: body.scope_id,
      created_at: body.created_at,
    }), { status: 201 })
    if (init?.method === 'PUT') return new Response(JSON.stringify(list.budgets[0]))
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  await putUoaCreditBudget(fakePrisma as never, actorContext as never, {
    scope_type: 'run', scope_id: physicalId, period: 'per_run', mode: 'enforce',
    limit_credits: '8', warn_threshold_percent: 80,
    degrade_model: null, degrade_provider: null,
  }, { ...managerCapability, canManageBilling: false } as never, deps)
  assert.deepEqual(writes, [
    { method: 'POST', scopeId: physicalId },
    { method: 'PUT', scopeId: physicalId },
    { method: 'GET', scopeId: undefined },
  ])
})

test('a missing or projectful root blocks a project-free run cap before any UOA policy write', async () => {
  const physicalId = '00000000-0000-4000-8000-000000000011'
  const rootId = '00000000-0000-4000-8000-000000000010'
  const origin = { organizationId: actorContext.tenant.organizationId,
    teamId: actorContext.tenant.teamId, projectId: null,
    uoaOrgId: 'uoa-org', uoaTeamId: 'uoa-team', ownerSubject: 'original-owner',
    runId: physicalId, budgetRunId: rootId, admittedAt: new Date('2026-10-04T19:00:00.123Z') }
  for (const projectfulRoot of [false, true]) {
    const fakePrisma = { ...prisma(), runBillingOrigin: {
      findUnique: async ({ where }: { where: { runId: string } }) => where.runId === physicalId
        ? origin : projectfulRoot ? { ...origin, runId: rootId, budgetRunId: rootId, projectId: 'project' } : null,
    } }
    let sent = false
    await assert.rejects(putUoaCreditBudget(fakePrisma as never, actorContext as never, {
      scope_type: 'run', scope_id: physicalId, period: 'per_run', mode: 'enforce',
      limit_credits: '12.5', warn_threshold_percent: 80,
      degrade_model: null, degrade_provider: null,
    }, managerCapability as never, { env, fetchImpl: (async () => {
      sent = true
      throw new Error('unexpected request')
    }) as typeof fetch }), { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
    assert.equal(sent, false, 'a null project cannot authorize a projectful or missing root')
  }
})

test('a member may enforce only their captured own run, never another owner or ancestor policy', async () => {
  const ownId = '00000000-0000-4000-8000-000000000071'
  const otherId = '00000000-0000-4000-8000-000000000072'
  const writes: string[] = []
  const fakePrisma = { ...prisma(), runBillingOrigin: {
    findUnique: async ({ where }: { where: { runId: string } }) => ({
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId, projectId: 'project',
      uoaOrgId: 'uoa-org', uoaTeamId: 'uoa-team',
      ownerSubject: where.runId === ownId ? 'uoa-user' : 'other-owner',
      runId: where.runId, budgetRunId: where.runId,
      admittedAt: new Date('2026-10-04T19:00:00.123Z'),
    }),
  } }
  const memberCapability = { ...managerCapability, canManageBilling: false }
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input.toString()).pathname
    writes.push(`${init?.method} ${path}`)
    if (path.endsWith('/scopes')) {
      const body = JSON.parse(String(init?.body)) as { scope_id: string; created_at: string }
      return new Response(JSON.stringify({ status: 'registered', scope_type: 'run',
        scope_id: body.scope_id, created_at: body.created_at }), { status: 201 })
    }
    if (init?.method === 'PUT') return new Response(JSON.stringify(list.budgets[0]))
    return new Response(JSON.stringify(list))
  }) as typeof fetch }
  const own = { scope_type: 'run' as const, scope_id: ownId,
    period: 'per_run' as const, mode: 'enforce' as const, limit_credits: '8',
    warn_threshold_percent: 80, degrade_model: null, degrade_provider: null }
  await putUoaCreditBudget(fakePrisma as never, actorContext as never,
    own, memberCapability as never, deps)
  assert.deepEqual(writes.map((entry) => entry.split(' ')[0]), ['POST', 'PUT', 'GET'])
  writes.length = 0
  await assert.rejects(putUoaCreditBudget(fakePrisma as never,
    actorContext as never, { ...own, scope_id: otherId },
    memberCapability as never, deps), { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
  await assert.rejects(putUoaCreditBudget(fakePrisma as never,
    actorContext as never, { ...own, mode: 'warn' },
    memberCapability as never, deps), { code: 'UOA_BILLING_FORBIDDEN' })
  assert.equal(writes.length, 0)
})
