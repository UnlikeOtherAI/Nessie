import assert from 'node:assert/strict'
import test from 'node:test'

import { BILLING_CREDIT_PURCHASE_STATUS_PATH } from '@unlikeotherai/billing-statement-protocol'
import { getUoaBillingCreditPurchaseStatus } from '../src/services/uoa-billing-purchase-status.js'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const status = {
  schema_version: 1,
  purchase_id: 'opaque-purchase-123',
  state: 'succeeded',
  title: 'Payment confirmed',
  message: 'Credits are available.',
  awaiting_confirmation: false,
}

test('purchase status forwards the signed active subject and exact opaque id with locale headers', async () => {
  let captured: { body: unknown; headers: Headers; path: string } | null = null
  const result = await getUoaBillingCreditPurchaseStatus(
    prisma() as never,
    actorContext as never,
    status.purchase_id,
    {
      env,
      presentationLocale: 'cs',
      fetchImpl: (async (input, init) => {
        captured = {
          body: JSON.parse(String(init?.body)) as unknown,
          headers: new Headers(init?.headers),
          path: new URL(input.toString()).pathname,
        }
        return new Response(JSON.stringify(status))
      }) as typeof fetch,
    },
  )

  assert.deepEqual(result, status)
  assert.deepEqual(captured?.body, { ...subjectBody, purchase_id: status.purchase_id })
  assert.equal(captured?.path, BILLING_CREDIT_PURCHASE_STATUS_PATH)
  assert.equal(captured?.headers.get('x-uoa-billing-presentation'), '1.5.0')
  assert.equal(captured?.headers.get('x-uoa-billing-locale'), 'cs')
  assert.ok(captured?.headers.has('x-uoa-actor'))
})

test('a response for another purchase cannot be shown as this return status', async () => {
  await assert.rejects(
    getUoaBillingCreditPurchaseStatus(
      prisma() as never,
      actorContext as never,
      status.purchase_id,
      {
        env,
        fetchImpl: (async () => new Response(JSON.stringify({
          ...status,
          purchase_id: 'different-purchase',
        }))) as typeof fetch,
      },
    ),
    (error: unknown) => error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_RESPONSE_INVALID',
  )
})

test('the source status must satisfy its strict public schema', async () => {
  await assert.rejects(
    getUoaBillingCreditPurchaseStatus(
      prisma() as never,
      actorContext as never,
      status.purchase_id,
      {
        env,
        fetchImpl: (async () => new Response(JSON.stringify({ ...status, success: true }))) as typeof fetch,
      },
    ),
    (error: unknown) => error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_RESPONSE_INVALID',
  )
})

test('an open status exposes only a validated continuation for the exact purchase', async () => {
  const redirect = {
    purchase_id: status.purchase_id,
    redirect_url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic',
  }
  const result = await getUoaBillingCreditPurchaseStatus(
    prisma() as never,
    actorContext as never,
    status.purchase_id,
    {
      env,
      fetchImpl: (async () => new Response(JSON.stringify({
        ...status, awaiting_confirmation: true, continuation: redirect, state: 'open',
      }))) as typeof fetch,
    },
  )
  assert.deepEqual((result as typeof result & { continuation?: unknown }).continuation, redirect)
})

test('a continuation for another purchase or an untrusted host is refused', async () => {
  for (const continuation of [
    { purchase_id: 'different-purchase', redirect_url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic' },
    { purchase_id: status.purchase_id, redirect_url: 'https://evil.example/checkout' },
  ]) {
    await assert.rejects(
      getUoaBillingCreditPurchaseStatus(
        prisma() as never,
        actorContext as never,
        status.purchase_id,
        {
          env,
          fetchImpl: (async () => new Response(JSON.stringify({
            ...status, awaiting_confirmation: true, continuation, state: 'open',
          }))) as typeof fetch,
        },
      ),
      (error: unknown) => error instanceof UoaBillingError
        && error.code === 'UOA_BILLING_RESPONSE_INVALID',
    )
  }
})

test('processing purchases cannot expose a continuation that could reopen checkout', async () => {
  await assert.rejects(
    getUoaBillingCreditPurchaseStatus(
      prisma() as never,
      actorContext as never,
      status.purchase_id,
      {
        env,
        fetchImpl: (async () => new Response(JSON.stringify({
          ...status,
          state: 'processing',
          awaiting_confirmation: true,
          continuation: {
            purchase_id: status.purchase_id,
            redirect_url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic',
          },
        }))) as typeof fetch,
      },
    ),
    (error: unknown) => error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_RESPONSE_INVALID',
  )
})
