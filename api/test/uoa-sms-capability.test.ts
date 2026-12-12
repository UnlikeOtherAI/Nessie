import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_SMS_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { createUoaBillingClient, UoaBillingError } from '../src/services/uoa-billing-client.js'
import { actorContext, env, prisma } from './uoa-billing-statement-fixtures.js'

const entitlement = `uoa_app_${'e'.repeat(32)}`
const lifecycle = `uoa_app_${'c'.repeat(32)}`
const smsEnv = { ...env, UOA_SMS_ENTITLEMENT_APP_KEY_NESSIE: entitlement,
  UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: lifecycle }

test('SMS transport selects exact capability and signs the actual session and endpoint', async () => {
  const client = await createUoaBillingClient(prisma() as never, actorContext as never, {
    env: smsEnv, fetchImpl: async (url, init) => {
      const path = new URL(String(url)).pathname
      const headers = new Headers(init?.headers)
      const lifecyclePaths: readonly string[] = [BILLING_SMS_PATHS.numberBegin,
        BILLING_SMS_PATHS.standingHold, BILLING_SMS_PATHS.grant]
      assert.equal(headers.get('X-UOA-App-Key'), lifecyclePaths.includes(path) ? lifecycle : entitlement)
      const assertion = JSON.parse(Buffer.from(headers.get('X-UOA-Actor')!.split('.')[1]!, 'base64url').toString())
      assert.equal(assertion.aud, `${smsEnv.UOA_BASE_URL}${path}`)
      assert.equal(assertion.tv, actorContext.actionContext.uoaIdentity.tokenVersion)
      return Response.json({})
    },
  })
  for (const path of [BILLING_SMS_PATHS.quote, BILLING_SMS_PATHS.verifyQuote,
    BILLING_SMS_PATHS.numberStatus, BILLING_SMS_PATHS.reserve, BILLING_SMS_PATHS.numberBegin,
    BILLING_SMS_PATHS.standingHold, BILLING_SMS_PATHS.grant]) await client.post(path, {})
})

test('SMS financial refusal is recognized only from the strict official error contract', async () => {
  for (const [body, expected] of [
    [{ code: 'BILLING_SMS_INSUFFICIENT_CREDITS', reason: 'insufficient_prepaid_credits', can_dispatch: false }, 402],
    [{ code: 'BILLING_SMS_INSUFFICIENT_CREDITS', reason: 'insufficient_prepaid_credits', can_dispatch: true }, 502],
    [{ message: 'Payment failed' }, 502],
  ] as const) {
    const client = await createUoaBillingClient(prisma() as never, actorContext as never, {
      env: smsEnv, fetchImpl: async () => Response.json(body, { status: 402 }),
    })
    await assert.rejects(client.post(BILLING_SMS_PATHS.reserve, {}), (error: unknown) =>
      error instanceof UoaBillingError && error.statusCode === expected)
  }
})

test('missing SMS purpose keys fail closed without borrowing generic billing or machine keys', async () => {
  let calls = 0
  const client = await createUoaBillingClient(prisma() as never, actorContext as never, {
    env: { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: undefined,
      UOA_SMS_ENTITLEMENT_APP_KEY_NESSIE: undefined },
    fetchImpl: async () => { calls++; return Response.json({}) },
  })
  await assert.rejects(client.post(BILLING_SMS_PATHS.numberBegin, {}), { code: 'UOA_BILLING_UNCONFIGURED' })
  await assert.rejects(client.post(BILLING_SMS_PATHS.claim, {}), { code: 'UOA_BILLING_ACTION_INVALID' })
  assert.equal(calls, 0)
})
