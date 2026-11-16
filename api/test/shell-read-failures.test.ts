import assert from 'node:assert/strict'
import test from 'node:test'
import { UoaRosterUnavailableError } from '@nessie/team-admin'
import { themeFailureOf } from '../src/routes/custom-themes.js'
import { tenantTeamFailureOf } from '../src/routes/tenant-hosts.js'
import { siteAgentFailureOf } from '../src/routes/site-agent-conversation.js'
import { billingFailureOf } from '../src/routes/billing-request.js'
import { ThemeCatalogError } from '../src/services/custom-themes.js'
import { SiteAgentError } from '../src/services/site-agent-error.js'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'

test('shell members project the existing HTTP domain refusals without a reply object', () => {
  assert.deepEqual(themeFailureOf(new ThemeCatalogError(403, 'Fixture theme refusal')),
    { status: 403, code: 'INVALID_THEME', message: 'Fixture theme refusal' })
  assert.deepEqual(tenantTeamFailureOf(new UoaRosterUnavailableError('Fixture outage')),
    { status: 503, code: 'UOA_AUTHORIZATION_UNAVAILABLE',
      message: 'This address could not be verified. Please retry.' })
  assert.deepEqual(siteAgentFailureOf(new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Fixture pilot refusal')),
    { status: 403, code: 'SITE_AGENT_SCOPE_REQUIRED', message: 'Fixture pilot refusal' })
  assert.deepEqual(billingFailureOf(new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Fixture billing refusal', 403)),
    { status: 403, code: 'UOA_BILLING_FORBIDDEN', message: 'Fixture billing refusal' })
})

test('unknown errors do not become shell member refusals', () => {
  const unknown = new Error('Unexpected fixture failure')
  for (const project of [themeFailureOf, tenantTeamFailureOf, siteAgentFailureOf, billingFailureOf]) {
    assert.equal(project(unknown), null)
  }
})
