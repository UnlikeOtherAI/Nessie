import assert from 'node:assert/strict'
import test from 'node:test'
import { createUoaOrganisationBillingClient } from '@nessie/team-admin/uoa-billing'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'
import { NESSIE_UOA_BILLING_APP_KEY_ENV } from '../src/services/uoa-billing-client.js'

const orgActor = () => ({ ...actorContext,
  tenant: { organizationId: actorContext.tenant.organizationId },
  actionContext: { ...actorContext.actionContext,
    uoaIdentity: { ...actorContext.actionContext.uoaIdentity, assuranceCredentialId: 'original-custody' } },
})
const orgPrisma = () => ({ ...prisma(),
  organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
})

test('org-only finance retains original custody while signing null financial team and one lifecycle key', async () => {
  const requests: string[] = []
  const client = await createUoaOrganisationBillingClient(orgPrisma() as never, orgActor() as never, {
    env: { ...env, UOA_DOMAIN: 'nessie.test' },
    assuranceResolver: async (scope) => {
      assert.equal(scope.teamId, 'uoa-team', 'custody provenance is never changed to the financial null')
      assert.equal(scope.assuranceCredentialId, 'original-custody')
      return 'synthetic-original-assurance'
    },
    fetchImpl: (async (input, init) => {
      const path = new URL(String(input)).pathname
      requests.push(path)
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
      const actor = headers.get('x-uoa-actor')!
      const payload = JSON.parse(Buffer.from(actor.split('.')[1]!, 'base64url').toString())
      assert.equal(payload.team_id, null)
      assert.equal(payload.financial_scope, 'organisation')
      assert.equal(payload.assurance_ref, 'synthetic-original-assurance')
      assert.equal(payload.aud, `https://1.1.1.1${path}`)
      return new Response(JSON.stringify({ accepted: true }))
    }) as typeof fetch,
  })
  assert.equal(client.subject.teamId, null)
  await client.post('/billing/v1/organisation/overview', { ...subjectBody, team_id: null })
  await client.post('/billing/v1/credits/top-up-checkout', { ...subjectBody, team_id: null,
    offer_id: 'synthetic-offer', billing_context: 'original-displayed-context' })
  for (const path of ['/billing/v1/service-access/confirm', '/billing/v1/sms/numbers/begin',
    '/billing/v1/voice/grant', '/billing/v1/credit-budgets/scopes']) {
    await assert.rejects(client.post(path, {}), { code: 'UOA_BILLING_ACTION_INVALID' })
  }
  assert.deepEqual(requests, ['/billing/v1/organisation/overview', '/billing/v1/credits/top-up-checkout'])
})

test('a mismatched organisation can never borrow an org-only financial actor', async () => {
  await assert.rejects(createUoaOrganisationBillingClient({ ...orgPrisma(),
    organization: { findUnique: async () => ({ externalOrgId: 'another-org' }) },
  } as never, orgActor() as never, { env,
    fetchImpl: async () => { throw new Error('a mismatched org must not reach upstream') },
  }), { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
})

test('organisation finance has no legacy paid-key prerequisite', async () => {
  const client = await createUoaOrganisationBillingClient(prisma() as never, actorContext as never, {
    env: { ...env, [NESSIE_UOA_BILLING_APP_KEY_ENV]: undefined },
    fetchImpl: (async (_input, init) => {
      assert.equal(new Headers(init?.headers).get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
      return Response.json({ checked: true })
    }) as typeof fetch,
  })
  assert.deepEqual(await client.post('/billing/v1/organisation/capabilities', subjectBody), { checked: true })
})
