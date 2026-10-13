import assert from 'node:assert/strict'
import test from 'node:test'

import {
  confirmUoaDirectServiceAccess,
  UoaBillingError,
} from '../src/services/uoa-billing-client.js'
import { getUoaBillingStatement } from '../src/services/uoa-billing-statement.js'
import {
  actorContext,
  env,
  prisma,
  subjectBody,
} from './uoa-billing-statement-fixtures.js'

test('preserves UOA actor 401 for one session renewal while keeping 403 forbidden', async () => {
  for (const expected of [
    { code: 'UOA_BILLING_REAUTH_REQUIRED', status: 401 },
    { code: 'UOA_BILLING_FORBIDDEN', status: 403 },
  ] as const) {
    await assert.rejects(
      getUoaBillingStatement(
        prisma() as never,
        actorContext as never,
        undefined,
        {
          env,
          fetchImpl: (async () => new Response(null, {
            status: expected.status,
          })) as typeof fetch,
        },
      ),
      (error: unknown) =>
        error instanceof UoaBillingError
        && error.code === expected.code
        && error.statusCode === expected.status,
    )
  }
})

test('confirms direct Nessie access only through the exact 204 no-store seam', async () => {
  let requestUrl = ''
  let requestBody: unknown
  let requestKey: string | null = null
  const result = confirmUoaDirectServiceAccess({
    organizationId: 'uoa-org',
    teamId: 'uoa-team',
    tokenVersion: 7,
    userId: 'uoa-user',
  }, {
    env,
    fetchImpl: (async (input, init) => {
      requestUrl = input.toString()
      requestBody = JSON.parse(String(init?.body)) as unknown
      requestKey = new Headers(init?.headers).get('X-UOA-App-Key')
      return new Response(null, {
        headers: { 'Cache-Control': 'private, no-store' },
        status: 204,
      })
    }) as typeof fetch,
  })
  await assert.doesNotReject(result)
  assert.equal(
    requestUrl,
    'https://1.1.1.1/billing/v1/service-access/confirm',
  )
  assert.deepEqual(requestBody, subjectBody)
  assert.equal(requestKey, env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)

  await assert.rejects(
    confirmUoaDirectServiceAccess({
      organizationId: 'uoa-org',
      teamId: 'uoa-team',
      tokenVersion: 7,
      userId: 'uoa-user',
    }, {
      env,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ ok: true }))) as typeof fetch,
    }),
    (error: unknown) =>
      error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_RESPONSE_INVALID',
  )
})

test('credential-bearing UOA billing calls never follow redirects', async () => {
  let calls = 0
  await assert.rejects(
    confirmUoaDirectServiceAccess({
      organizationId: 'uoa-org',
      teamId: 'uoa-team',
      tokenVersion: 7,
      userId: 'uoa-user',
    }, {
      env,
      fetchImpl: async () => {
        calls += 1
        return new Response(null, {
          headers: { Location: 'https://attacker.example/steal' },
          status: 307,
        })
      },
    }),
    (error: unknown) =>
      error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_UPSTREAM_REJECTED',
  )
  assert.equal(calls, 1)
})

test('company bootstrap requires its lifecycle key and recovers through the same exact confirmation', async () => {
  let calls = 0
  const settings = { ...env }
  delete (settings as Partial<typeof env>).UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE
  const confirm = () => confirmUoaDirectServiceAccess({ organizationId: 'uoa-org', teamId: 'uoa-team',
    tokenVersion: 7, userId: 'uoa-user' }, { env: settings, fetchImpl: async () => {
    calls += 1
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } })
  } })
  await assert.rejects(confirm(), { code: 'UOA_BILLING_UNCONFIGURED' })
  assert.equal(calls, 0, 'a generic billing key cannot be used as an enrollment fallback')
  settings.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE = env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE
  await confirm()
  assert.equal(calls, 1)
})
