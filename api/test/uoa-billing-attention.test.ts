import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createUoaBillingFundingRequest,
} from '../src/services/uoa-billing-funding.js'
import {
  billingAttentionScopeKey,
  reserveUoaBillingAttentionGeneration,
  reconcileUoaBillingAttentionAlerts,
} from '../src/services/uoa-billing-alerts.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'
import { NESSIE_UOA_BILLING_APP_KEY_ENV } from '../src/services/uoa-billing-client.js'

const financialScope = { kind: 'organisation' as const, organisation_id: 'uoa-org', mode: 'live' as const,
  epoch: '2026-11-07T00:00:00.000Z', revision: 0 }

test('credits attention reconciliation is source scoped, deduplicated, and preserves read state', async () => {
  const upserts: Array<Record<string, unknown>> = []
  const deletes: Array<Record<string, unknown>> = []
  const fences: Array<Record<string, unknown>> = []
  const transaction = {
    billingOrganizationAttentionReconciliation: {
      updateMany: async (value: Record<string, unknown>) => {
        fences.push(value)
        return { count: 1 }
      },
    },
    userAlert: {
      upsert: async (value: Record<string, unknown>) => {
        upserts.push(value)
        return { id: '00000000-0000-4000-8000-0000000000b1' }
      },
      deleteMany: async (value: Record<string, unknown>) => { deletes.push(value) },
    },
    // The row's live delivery is queued in the same transaction.
    $executeRaw: async () => 1,
  }
  const fakePrisma = {
    $transaction: async (run: (tx: typeof transaction) => Promise<void>) => run(transaction),
  }
  const attention = [{ event_key: 'source-alert-123', kind: 'card_expired' as const }]

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never,
    undefined, undefined, financialScope)
  assert.equal(upserts.length, 0)
  assert.equal(deletes.length, 0)

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, attention, 1n, financialScope)
  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, attention, 1n, financialScope)
  assert.equal(upserts.length, 2)
  assert.equal(deletes.length, 2)
  const write = upserts[0]
  assert.deepEqual((write.create as { metadata: unknown }).metadata, { kind: 'card_expired',
    financial_scope: 'organisation', scope_key: billingAttentionScopeKey(financialScope) })
  assert.equal((write.create as { billingTeamId: string }).billingTeamId, null)
  assert.equal(Object.hasOwn(write.update as object, 'readAt'), false)
  assert.match(((write.where as { userId_eventKey: { eventKey: string } }).userId_eventKey.eventKey),
    /^billing-org-attention:00000000-0000-4000-8000-000000000002:[a-f0-9]{64}:source-alert-123$/)

  await reconcileUoaBillingAttentionAlerts(fakePrisma as never, actorContext as never, [], 1n, financialScope)
  assert.equal((deletes[2]?.where as { eventKey?: unknown }).eventKey, undefined,
    'an explicitly empty source list clears this recipient’s organisation attention')
  assert.deepEqual(fences[0]?.where, {
    organizationId: actorContext.tenant.organizationId,
    userId: actorContext.actor.actorId,
    generation: 1n,
  })
  assert.ok((fences[0]?.data as { updatedAt: unknown }).updatedAt instanceof Date)
})

test('billing attention generation is scoped to the authenticated organisation recipient', async () => {
  let write: Record<string, unknown> | undefined
  const fakePrisma = {
    billingOrganizationAttentionReconciliation: {
      upsert: async (value: Record<string, unknown>) => {
        write = value
        return { generation: 9n }
      },
    },
  }
  const generation = await reserveUoaBillingAttentionGeneration(fakePrisma as never, actorContext as never)
  assert.equal(generation, 9n)
  assert.deepEqual(write, {
    where: { organizationId_userId: {
      organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
    } },
    create: {
      organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
    },
    update: { generation: { increment: 1n } },
    select: { generation: true },
  })
})

test('member funding request posts directly without financial reads and deduplicates current UOA recipients', async () => {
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
          },
        })
        return [{ userId: 'manager-local' }, { userId: 'manager-local' }]
      },
    },
    userAlert: { upsert: async (write: Record<string, unknown>) => { writes.push(write) } },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run({
      userAlert: { upsert: async (write: Record<string, unknown>) => {
        writes.push(write)
        return { id: '00000000-0000-4000-8000-0000000000b2' }
      } },
      $executeRaw: async () => 1,
    }),
  }
  const fetchImpl = (async (input, init) => {
    const path = new URL(input.toString()).pathname
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
    assert.equal(headers.has('x-uoa-billing-mode-protocol'), false)
    const assertion = JSON.parse(Buffer.from(headers.get('x-uoa-actor')!.split('.')[1]!, 'base64url').toString())
    assert.equal(assertion.financial_scope, undefined, 'a member request never borrows the financial actor realm')
    const body = JSON.parse(String(init?.body)) as unknown
    requestBodies.push({ path, body })
    assert.equal(path, '/billing/v1/credits/funding-request')
    return Response.json({ schema_version: 1, request_id: 'request-opaque-123',
      recipient_user_ids: ['uoa-manager-a', 'uoa-manager-b'] })
  }) as typeof fetch

  const result = await createUoaBillingFundingRequest(fakePrisma as never, actorContext as never, {
    env: { ...env, [NESSIE_UOA_BILLING_APP_KEY_ENV]: undefined },
    fetchImpl,
  })

  assert.deepEqual(result, { delivered: true })
  assert.deepEqual(requestBodies, [
    { path: '/billing/v1/credits/funding-request', body: subjectBody },
  ])
  assert.equal(writes.length, 1, 'duplicate local links to one source recipient create one row')
  assert.equal((writes[0]?.create as { kind: string }).kind, 'billing_funding_request')
  assert.equal((writes[0]?.create as { billingTeamId: string }).billingTeamId, actorContext.tenant.teamId)
  assert.match((writes[0]?.where as { userId_eventKey: { eventKey: string } }).userId_eventKey.eventKey,
    /^billing-funding-request:00000000-0000-4000-8000-000000000002:request-opaque-123$/)
})

test('funding request reports no delivery when no UOA-named organisation manager is linked', async () => {
  const basePrisma = prisma()
  const fakePrisma = {
    ...basePrisma,
    productAccountLink: { ...basePrisma.productAccountLink, findMany: async () => [] },
    $transaction: async () => assert.fail('must not write when no recipient maps'),
  }
  const result = await createUoaBillingFundingRequest(fakePrisma as never, actorContext as never, {
    env,
    fetchImpl: (async () => Response.json({ schema_version: 1, request_id: 'request-no-local-recipient',
      recipient_user_ids: ['uoa-only'] })) as typeof fetch,
  })
  assert.deepEqual(result, { delivered: false })
})

test('a manager or revoked member refusal does not read money or deliver a local notification', async () => {
  let calls = 0
  const fake = { ...prisma(), productAccountLink: { findMany: async () => assert.fail('must not map recipients') } }
  await assert.rejects(createUoaBillingFundingRequest(fake as never, actorContext as never, {
    env, fetchImpl: (async (input) => {
      assert.equal(new URL(String(input)).pathname, '/billing/v1/credits/funding-request')
      calls++
      return Response.json({ code: 'BILLING_FUNDING_REQUEST_MEMBER_REQUIRED' }, { status: 403 })
    }) as typeof fetch,
  }), { code: 'UOA_BILLING_FORBIDDEN' })
  assert.equal(calls, 1)
})
