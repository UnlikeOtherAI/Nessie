import assert from 'node:assert/strict'
import test from 'node:test'

import { billingAuthority } from './uoa-billing-authority-fixtures.js'

import {
  capabilityFromUoaOrganisation,
  getUoaBillingCapability,
} from '../src/services/uoa-billing-capability.js'
import {
  actorContext,
  env,
  prisma,
} from './uoa-billing-statement-fixtures.js'

test('UOA billing role wins over the local OrganizationMember role', async () => {
  const response = billingAuthority()
  const capability = await getUoaBillingCapability(
    prisma() as never,
    { ...actorContext, actor: { ...actorContext.actor, roles: ['member'] } } as never,
    { env, fetchImpl: (async (input, init) => {
      assert.equal(new URL(String(input)).pathname, '/billing/v1/organisation/capabilities')
      assert.equal(new Headers(init?.headers).get('x-uoa-billing-authority-protocol'), '1.0.0')
      assert.equal(new Headers(init?.headers).get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
      return new Response(JSON.stringify(response))
    }) as typeof fetch },
  )
  assert.equal(capability.canManageBilling, true)
  assert.equal(capability.canReadStatement, true)
  assert.equal(capability.scope.teamId, 'uoa-team')
})

test('a local owner receives no management capability when UOA makes them a member', () => {
  const capability = capabilityFromUoaOrganisation(
    {
      subject: {
        user_id: 'uoa-user',
        organisation_id: 'uoa-org',
        team_id: 'uoa-team-b',
      },
      access: 'none',
    } as never,
    7,
  )
  assert.equal(capability.canManageBilling, false)
  assert.equal(capability.canReadStatement, false)
  assert.equal(capability.scope.teamId, 'uoa-team-b')
})
