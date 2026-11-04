import assert from 'node:assert/strict'
import test from 'node:test'
import { customerProviderForAuthority } from '../src/comms-customer-provider-resolution.js'
import { CustomerProviderError } from '../src/comms-customer-provider.js'

test('a historical HubSpot CRM binding refuses before reading a credential or calling either service', async () => {
  await assert.rejects(customerProviderForAuthority({
    authority: {
      provider: 'hubspot', organizationId: 'org', teamId: 'team', externalOrgId: 'uoa-org', externalTeamId: 'uoa-team',
      connectionRef: 'legacy-hubspot-token', objectType: null, displayNameAttribute: null,
      emailAttribute: null, phoneAttribute: null,
    },
    secretResolver: { resolve: async () => { throw new Error('Must not read a legacy credential') } },
    deepCrmCall: () => { throw new Error('Must not reinterpret HubSpot record IDs as DeepCRM IDs') },
  }), (error: unknown) => error instanceof CustomerProviderError && error.code === 'UNAVAILABLE')
})
