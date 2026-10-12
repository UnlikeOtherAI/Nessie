import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_ORG_REGION_PATH } from '@unlikeotherai/billing-statement-protocol'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'
import { getUoaBillingRegion, setUoaBillingRegion } from '../src/services/uoa-billing-region.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

// A sample lifecycle key for the injected transport; no request leaves the test.
const lifecycleKey = `uoa_app_${'l'.repeat(32)}`
const regionEnv = { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: lifecycleKey }
const unset = { region: null, currency: null, suggested_region: 'UK', suggested_currency: 'GBP', can_set: true }
type Seen = { url: string; appKey: string | null; audience: string; protocol: string | null
  body: Record<string, unknown> }
const transport = (respond: () => Response) => {
  const seen: Seen[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const actor = headers.get('x-uoa-actor') ?? ''
    const payload = JSON.parse(Buffer.from(actor.split('.')[1] ?? '', 'base64url').toString('utf8')) as
      Record<string, unknown>
    seen.push({ url: input.toString(), appKey: headers.get('x-uoa-app-key'), audience: String(payload.aud),
      protocol: headers.get('x-uoa-billing-region-protocol'),
      body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return respond()
  }) as typeof fetch
  return { seen, deps: { env: regionEnv, fetchImpl } }
}

test('the region is read from the organisation-billing view with the lifecycle key and its own audience', async () => {
  const { seen, deps } = transport(() => Response.json({ organisation_id: 'uoa-org', active: true,
    assumed_at: null, released_at: null, billing_region: unset }))
  assert.deepEqual(await getUoaBillingRegion(prisma() as never, actorContext as never, deps), unset)
  assert.equal(seen[0]?.url, 'https://1.1.1.1/billing/v1/organisation-billing')
  assert.equal(seen[0]?.appKey, lifecycleKey)
  assert.equal(seen[0]?.audience, 'https://1.1.1.1/billing/v1/organisation-billing')
  assert.deepEqual(seen[0]?.body, subjectBody)
})

test('choosing a region posts the subject and the region, signed for exactly that endpoint', async () => {
  const chosen = { region: 'EUROPE', currency: 'EUR', suggested_region: 'UK', suggested_currency: 'GBP',
    can_set: false }
  const { seen, deps } = transport(() => Response.json(chosen))
  assert.deepEqual(await setUoaBillingRegion(prisma() as never, actorContext as never, 'EUROPE', deps), chosen)
  assert.equal(seen[0]?.url, `https://1.1.1.1${BILLING_ORG_REGION_PATH}`)
  assert.equal(seen[0]?.appKey, lifecycleKey)
  assert.equal(seen[0]?.audience, `https://1.1.1.1${BILLING_ORG_REGION_PATH}`)
  assert.deepEqual(seen[0]?.body, { ...subjectBody, region: 'EUROPE' })
})

test('UOA\'s refusals arrive by their own codes, and an answer off the protocol is refused', async () => {
  for (const [status, code] of [[409, 'BILLING_REGION_IMMUTABLE'], [403, 'BILLING_ORG_MANAGER_REQUIRED']] as const) {
    const { deps } = transport(() => Response.json({ error: 'Request failed', code }, { status }))
    await assert.rejects(setUoaBillingRegion(prisma() as never, actorContext as never, 'UK', deps),
      (error: unknown) => error instanceof UoaBillingError && error.code === code && error.statusCode === status)
  }
  const forbidden = transport(() => Response.json({ error: 'Request failed' }, { status: 403 }))
  await assert.rejects(setUoaBillingRegion(prisma() as never, actorContext as never, 'UK', forbidden.deps),
    (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_FORBIDDEN')
  const offProtocol = transport(() => Response.json({ ...unset, region: 'MARS' }))
  await assert.rejects(setUoaBillingRegion(prisma() as never, actorContext as never, 'UK', offProtocol.deps),
    (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_RESPONSE_INVALID')
  const missing = transport(() => Response.json({ organisation_id: 'uoa-org' }))
  await assert.rejects(getUoaBillingRegion(prisma() as never, actorContext as never, missing.deps),
    (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_RESPONSE_INVALID')
})

test('without the lifecycle key nothing is sent', async () => {
  const { seen } = transport(() => Response.json(unset))
  await assert.rejects(getUoaBillingRegion(prisma() as never, actorContext as never, { env,
    fetchImpl: (async () => Response.json(unset)) as typeof fetch }),
  (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_UNCONFIGURED')
  assert.equal(seen.length, 0)
})

test('both region calls ask for region protocol 1.1.0, and its suggested_from is relayed as UOA states it', async () => {
  for (const suggested_from of ['billing_country', null] as const) {
    const view = { ...unset, suggested_region: 'US', suggested_currency: 'USD', suggested_from }
    const read = transport(() => Response.json({ organisation_id: 'uoa-org', active: true, assumed_at: null,
      released_at: null, billing_region: view }))
    assert.deepEqual(await getUoaBillingRegion(prisma() as never, actorContext as never, read.deps), view)
    const set = transport(() => Response.json({ ...view, region: 'US', currency: 'USD', can_set: false }))
    await setUoaBillingRegion(prisma() as never, actorContext as never, 'US', set.deps)
    assert.deepEqual([read.seen[0]?.protocol, set.seen[0]?.protocol], ['1.1.0', '1.1.0'])
  }
  const offProtocol = transport(() => Response.json({ ...unset, suggested_from: 'visitor_country' }))
  await assert.rejects(setUoaBillingRegion(prisma() as never, actorContext as never, 'UK', offProtocol.deps),
    (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_RESPONSE_INVALID')
})
