import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { FileService } from '@nessie/runtime'
import { createSmsApplication } from '../src/sms-application-drafts.js'
import { resumeSmsApplicationSubmission } from '../src/sms-application-submission.js'
import type { SmsActor, SmsDomainDeps } from '../src/sms-domain.js'

const actor = { organizationId: randomUUID(), authorizeAdministration: async () => 'allowed' } as SmsActor
const accountSid = 'AC' + '1'.repeat(32)

test('a verified mobile no-bundle rule never authorizes another rental class', async () => {
  let policyReads = 0
  const deps = { provider: { config: { accountSid }, fetchImpl: async () =>
    Response.json({ results: [], meta: { next_page_url: null } }) }, noBundleRequired: async () => {
    policyReads++
    return true
  } } as unknown as SmsDomainDeps
  for (const numberType of ['national', 'toll-free', 'local'] as const) {
    await assert.rejects(createSmsApplication(deps, actor, { country: 'CZ', businessId: randomUUID(), numberType }),
      { code: 'REGULATORY_METADATA_UNAVAILABLE' })
  }
  assert.equal(policyReads, 0)
})

test('submission recovery checks business, country, regulation and rental class', async () => {
  const id = randomUUID(), businessId = randomUUID(), regulationSid = 'RN' + '2'.repeat(32)
  const scope = { country: 'CZ', numberType: 'national', businessId }
  const application = { ...scope, id, regulationSid, documentIds: [], fields: {}, contactEmail: 'admin@example.test' }
  const state = { scope, request: { applicationId: id, contactEmail: application.contactEmail,
    revision: 1, idempotencyKey: randomUUID() }, regulationSid, accountSid, organizationId: actor.organizationId,
    fields: {}, documents: [], endUserSid: null, bundleSid: null, documentSids: {}, assigned: [], evaluated: false,
    submitted: false, flight: null }
  for (const change of [{ scope: { ...scope, country: 'GB' } }, { scope: { ...scope, numberType: 'mobile' } },
    { scope: { ...scope, businessId: randomUUID() } }, { regulationSid: 'RN' + '3'.repeat(32) },
    { scope: undefined }]) {
    const tx = { $executeRaw: async () => 1, smsOperation: { findFirst: async () => ({
      applicationId: id, state: 'uncertain', input: { ...state, ...change },
    }) }, smsApplication: { findFirst: async () => application } }
    const deps = { provider: { config: { accountSid } },
      prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } }
    await assert.rejects(resumeSmsApplicationSubmission(deps as unknown as SmsDomainDeps, actor, {} as FileService,
      randomUUID(), true), { code: 'APPLICATION_CHANGED' })
  }
})
