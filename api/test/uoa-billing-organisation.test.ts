import assert from 'node:assert/strict'
import test from 'node:test'
import { getUoaBillingOrganisationOverview } from '../src/services/uoa-billing-organisation.js'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'
import { organisationOverview } from './uoa-billing-organisation-fixtures.js'
import { parseOrganisationFinancial } from '../src/services/uoa-billing-organisation-protocol.js'
import { billingCyclesListV2ConformanceFixture } from '@unlikeotherai/billing-statement-protocol'

const read = (value: unknown) => getUoaBillingOrganisationOverview(prisma() as never, actorContext as never,
  undefined, { env, fetchImpl: (async (input, init) => {
    assert.equal(new URL(String(input)).pathname, '/billing/v1/organisation/overview')
    assert.deepEqual(JSON.parse(String(init?.body)), subjectBody)
    return new Response(JSON.stringify(value))
  }) as typeof fetch })

test('a held organisation bill preserves independently confirmed credits and funding', async () => {
  const result = await read(organisationOverview())
  assert.equal(result.sections.accrued_bill.state, 'pending_reconciliation')
  assert.equal(result.sections.credits.state, 'confirmed')
  assert.equal(result.sections.funding.state, 'confirmed')
  assert.equal('data' in result.sections.accrued_bill, false)
})

test('strict organisation funding retains source-authorized disable without quotes or collection', async () => {
  const value = organisationOverview()
  assert.equal(value.sections.funding.state, 'confirmed')
  if (value.sections.funding.state !== 'confirmed') throw new Error('expected source funding')
  const funding = value.sections.funding.data
  funding.capabilities = { can_top_up: false, can_manage_automatic_top_up: true }
  funding.collection.stripe_collection_enabled = false
  funding.funding_policy.offers = []
  funding.automatic_top_up.options = []
  assert.equal(funding.automatic_top_up.disable_action?.enabled, true)
  const result = await read(value)
  assert.deepEqual(result.sections.funding, value.sections.funding)
})

test('disabled collection cannot expose funding or subscription controls from the opposite mode', async () => {
  for (const name of ['funding', 'subscription'] as const) {
    const value = organisationOverview()
    const section = value.sections[name]
    assert.equal(section.state, 'confirmed')
    if (section.state !== 'confirmed') throw new Error('expected confirmed controls')
    section.data.collection.stripe_collection_enabled = false
    section.data.collection.stripe_mode = 'test'
    await assert.rejects(read(value), { code: 'UOA_BILLING_RESPONSE_INVALID', statusCode: 502 })
  }
})

test('the overview refuses financial scope, actor, history and held-total contamination', async () => {
  for (const alter of [
    (value: ReturnType<typeof organisationOverview>) => { value.financial_scope.organisation_id = 'another-org' },
    (value: ReturnType<typeof organisationOverview>) => { value.subject.team_id = 'another-team' },
    (value: ReturnType<typeof organisationOverview>) => { value.subject.product = 'deepwater' },
    (value: ReturnType<typeof organisationOverview>) => {
      if (value.sections.funding.state === 'confirmed') value.sections.funding.data.collection.stripe_mode = 'test'
    },
    (value: ReturnType<typeof organisationOverview>) => {
      if (value.sections.history.state === 'confirmed') {
        value.sections.history.data.cycles_request.body.user_id = 'another-user'
      }
    },
    (value: ReturnType<typeof organisationOverview>) => {
      Object.assign(value.sections.accrued_bill, { data: { totals: [] } })
    },
  ]) {
    const value = organisationOverview()
    alter(value)
    await assert.rejects(read(value), (error: unknown) => error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_RESPONSE_INVALID' && error.statusCode === 502)
  }
})

test('server financial validators accept canonical history and reject malformed documents and oversized cursors', () => {
  const fixture = structuredClone(billingCyclesListV2ConformanceFixture)
  assert.deepEqual(parseOrganisationFinancial('cycles_list_response', fixture), fixture)
  assert.doesNotThrow(() => parseOrganisationFinancial('cycles_list_response', { ...fixture, next_cursor: 'opaque-cursor' }))
  for (const [key, value] of [
    ['cycles_list_response', { cycles: [] }],
    ['invoice_detail_response', { invoice_id: 'unknown' }],
    ['cycles_list_response', { ...fixture, next_cursor: 'x'.repeat(2049) }],
  ] as const) assert.throws(() => parseOrganisationFinancial(key, value), { code: 'UOA_BILLING_RESPONSE_INVALID' })
})
