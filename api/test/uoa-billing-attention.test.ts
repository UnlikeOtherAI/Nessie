import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billingCreditsV1ConformanceFixture,
  type BillingCreditFundingRequestActionV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  createUoaBillingFundingRequest,
} from '../src/services/uoa-billing-funding.js'
import {
  reserveUoaBillingAttentionGeneration,
  reconcileUoaBillingAttentionAlerts,
} from '../src/services/uoa-billing-alerts.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const credits = (fundingRequest: BillingCreditFundingRequestActionV1) => ({
  ...billingCreditsV1ConformanceFixture,
  subject: { user_id: 'uoa-user', organisation_id: 'uoa-org', team_id: 'uoa-team' },
  storefront: { ...billingCreditsV1ConformanceFixture.storefront, identifier: 'nessie' },
  funding_request: fundingRequest,
})

const fundingAction = (overrides: Partial<BillingCreditFundingRequestActionV1> = {}) => ({
  label: 'Ask the billing manager',
  enabled: true,
  disabled_reason: null,
  request: { method: 'POST', path: '/billing/v1/credits/funding-request', body: subjectBody },
  ...overrides,
}) satisfies BillingCreditFundingRequestActionV1

test('credits attention reconciliation is source scoped, deduplicated, and preserves read state', async () => {
  const upserts: Array<Record<string, unknown>> = []
  const deletes: Array<Record<string, unknown>> = []
  const fences: Array<Record<string, unknown>> = []
  const transaction = {
    billingAttentionReconciliation: {
      updateMany: async (value: Record<string, unknown>) => {
        fences.push(value)
        return { count: 1 }
      },
    },
    userAlert: {
      upsert: async (value: Record<string, unknown>) => { upserts.push(value) },
      deleteMany: async (value: Record<string, unknown>) => { deletes.push(value) },
    },
  }
  const fakePrisma = {
    $transaction: async (run: (tx: typeof transaction) => Promise<void>) => run(transaction),
  }
  const attention = [{ event_key: 'source-alert-123', kind: 'card_expired' as const }]

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, undefined, undefined)
  assert.equal(upserts.length, 0)
  assert.equal(deletes.length, 0)

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, attention, 1n)
  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, attention, 1n)
  assert.equal(upserts.length, 2)
  assert.equal(deletes.length, 2)
  const write = upserts[0]
  assert.deepEqual((write.create as { metadata: unknown }).metadata, { kind: 'card_expired' })
  assert.equal((write.create as { billingTeamId: string }).billingTeamId, actorContext.tenant.teamId)
  assert.equal(Object.hasOwn(write.update as object, 'readAt'), false)
  assert.match(((write.where as { userId_eventKey: { eventKey: string } }).userId_eventKey.eventKey),
    /^billing-attention:00000000-0000-4000-8000-000000000004:source-alert-123$/)

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, [], 1n)
  assert.equal((deletes[2]?.where as { eventKey?: unknown }).eventKey, undefined,
    'an explicitly empty source list clears this recipient’s current-team attention')
  assert.deepEqual(fences[0]?.where, {
    organizationId: actorContext.tenant.organizationId,
    teamId: actorContext.tenant.teamId,
    userId: actorContext.actor.actorId,
    generation: 1n,
  })
  assert.ok((fences[0]?.data as { updatedAt: unknown }).updatedAt instanceof Date)
})

test('billing attention generation is scoped to the authenticated recipient and team', async () => {
  let write: Record<string, unknown> | undefined
  const fakePrisma = {
    billingAttentionReconciliation: {
      upsert: async (value: Record<string, unknown>) => {
        write = value
        return { generation: 9n }
      },
    },
  }
  const generation = await reserveUoaBillingAttentionGeneration(fakePrisma as never, actorContext as never)
  assert.equal(generation, 9n)
  assert.deepEqual(write, {
    where: { organizationId_teamId_userId: {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId,
    } },
    create: {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId,
    },
    update: { generation: { increment: 1n } },
    select: { generation: true },
  })
})

test('funding request re-fetches and relays the exact enabled UOA action, then deduplicates its recipients', async () => {
  const action = fundingAction()
  const projection = credits(action)
  const writes: Array<Record<string, unknown>> = []
  const requestBodies: Array<{ path: string; body: unknown }> = []
  const basePrisma = prisma()
  const fakePrisma = {
    ...basePrisma,
    productAccountLink: {
      ...basePrisma.productAccountLink,
      findMany: async (query: unknown) => {
        assert.deepEqual(query, {
          select: { userId: true },
          where: {
            organizationId: actorContext.tenant.organizationId,
            productSlug: 'nessie',
            status: 'linked',
            uoaSub: { in: ['uoa-manager-a', 'uoa-manager-b'] },
            user: { is: {
              organizationMembers: { some: {
                deactivatedAt: null,
                organizationId: actorContext.tenant.organizationId,
              } },
              teamMembers: { some: { teamId: actorContext.tenant.teamId } },
            } },
          },
        })
        return [{ userId: 'manager-local' }, { userId: 'manager-local' }]
      },
    },
    userAlert: { upsert: async (write: Record<string, unknown>) => { writes.push(write) } },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run({
      userAlert: { upsert: async (write: Record<string, unknown>) => { writes.push(write) } },
    }),
  }
  const fetchImpl = (async (input, init) => {
    const path = new URL(input.toString()).pathname
    const body = JSON.parse(String(init?.body)) as unknown
    requestBodies.push({ path, body })
    return new Response(JSON.stringify(path === '/billing/v1/credits'
      ? projection
      : { schema_version: 1, request_id: 'request-opaque-123', recipient_user_ids: ['uoa-manager-a', 'uoa-manager-b'] }))
  }) as typeof fetch

  const result = await createUoaBillingFundingRequest(fakePrisma as never, actorContext as never, {
    env,
    fetchImpl,
  })

  assert.deepEqual(result, { delivered: true })
  assert.deepEqual(requestBodies, [
    { path: '/billing/v1/credits', body: subjectBody },
    { path: '/billing/v1/credits/funding-request', body: action.request.body },
  ])
  assert.equal(writes.length, 1, 'duplicate local links to one source recipient create one row')
  assert.equal((writes[0]?.create as { kind: string }).kind, 'billing_funding_request')
  assert.equal((writes[0]?.create as { billingTeamId: string }).billingTeamId, actorContext.tenant.teamId)
  assert.match((writes[0]?.where as { userId_eventKey: { eventKey: string } }).userId_eventKey.eventKey,
    /^billing-funding-request:00000000-0000-4000-8000-000000000004:request-opaque-123$/)
})

test('funding request reports no delivery when no exact active team recipient is linked', async () => {
  const basePrisma = prisma()
  const fakePrisma = {
    ...basePrisma,
    productAccountLink: { ...basePrisma.productAccountLink, findMany: async () => [] },
    $transaction: async () => assert.fail('must not write when no recipient maps'),
  }
  const result = await createUoaBillingFundingRequest(fakePrisma as never, actorContext as never, {
    env,
    fetchImpl: (async (input) => new Response(JSON.stringify(
      new URL(input.toString()).pathname === '/billing/v1/credits'
        ? credits(fundingAction())
        : { schema_version: 1, request_id: 'request-no-local-recipient', recipient_user_ids: ['uoa-only'] },
    ))) as typeof fetch,
  })
  assert.deepEqual(result, { delivered: false })
})

test('funding request refuses a forged or disabled action before calling its endpoint', async () => {
  const body = { ...subjectBody, team_id: 'other-team' }
  const responses = [
    credits(fundingAction({ request: { method: 'POST', path: '/billing/v1/credits/funding-request', body } })),
    credits(fundingAction({ enabled: false, disabled_reason: 'Not available' })),
  ]
  for (const projection of responses) {
    let requestCalled = false
    await assert.rejects(createUoaBillingFundingRequest(prisma() as never, actorContext as never, {
      env,
      fetchImpl: (async (input) => {
        const path = new URL(input.toString()).pathname
        if (path !== '/billing/v1/credits') requestCalled = true
        return new Response(JSON.stringify(projection))
      }) as typeof fetch,
    }))
    assert.equal(requestCalled, false)
  }
})
