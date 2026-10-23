import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { createUoaBillingClient } from '../src/services/uoa-billing-client.js'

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


test('billing request preserves captured assurance custody through the client and actor signer', async () => {
  const encryption = toEncryptionKeyRing('isolated-assurance-billing-test-key')
  const assuranceCredentialId = randomUUID()
  const sealed = encryptWithKeyRing(encryption, 'uoa.assurance', 'confidential-billing-proof')
  let stored = { id: assuranceCredentialId, subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-team',
    tokenVersion: 7, clientDomain: 'api.nessie.example', ...sealed,
    expiresAt: new Date(Date.now() + 60_000), revokedAt: null }
  const assuranceResolver = createUoaAssuranceResolver(
    { uoaAssuranceCredential: { findUnique: async () => stored } } as never, encryption)
  const actor = { ...actorContext, actionContext: { ...actorContext.actionContext,
    uoaIdentity: { ...actorContext.actionContext.uoaIdentity, assuranceCredentialId } } }
  let calls = 0
  const client = await createUoaBillingClient(prisma() as never, actor as never, {
    env: { ...env, UOA_DOMAIN: stored.clientDomain }, assuranceResolver,
    fetchImpl: (async (_input, init) => {
      calls++
      const assertion = new Headers(init?.headers).get('X-UOA-Actor')!
      const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
      assert.equal(payload.assurance_ref, 'confidential-billing-proof')
      assert.equal(payload.assuranceCredentialId, undefined)
      assert.ok(!String(init?.body).includes('confidential-billing-proof'))
      return new Response(JSON.stringify({ ok: true }))
    }) as typeof fetch })
  await client.requestJson('GET', '/billing/v1/statement')
  assert.equal(calls, 1)
  stored = { ...stored, teamId: 'other-team' }
  await assert.rejects(client.requestJson('GET', '/billing/v1/statement'), /UOA_ASSURANCE_REQUIRED/)
  assert.equal(calls, 1)
})
