import assert from 'node:assert/strict'
import test from 'node:test'
import { getUoaBillingOrganisationOverview } from '../src/services/uoa-billing-organisation.js'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'
import { organisationOverview } from './uoa-billing-organisation-fixtures.js'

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
