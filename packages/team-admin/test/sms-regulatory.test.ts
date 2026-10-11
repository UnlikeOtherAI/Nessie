import assert from 'node:assert/strict'
import test from 'node:test'
import { smsApplicationFields, smsRegulatoryRequirements, smsValidateApplicationEvidence } from '../src/sms-regulatory-requirements.js'
import { smsCreateAddress } from '../src/sms-provider-addresses.js'
import { smsAcquireNumber } from '../src/sms-provider-numbers.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

const account = 'AC' + 'a'.repeat(32)
const context = (body: unknown): SmsProviderContext => ({ config: {
  accountSid: account, apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'test-only-key',
    webhookAuthToken: 'test-only-token',
}, fetchImpl: async () => new Response(JSON.stringify(body)) })
const regulation = { sid: 'RN' + 'a'.repeat(32), iso_country: 'DE', number_type: 'mobile' as const,
  end_user_type: 'business' as const, requirements: {
    end_user: [{ fields: ['business_name'], detailed_fields: [{ machine_name: 'business_name',
      friendly_name: 'Business name', description: 'Registered business name' }] }],
    supporting_document: [[{ name: 'Address', type: 'document', requirement_name: 'proof_of_address',
      description: 'Matching accepted address evidence', accepted_documents: [{ name: 'Address validation',
        type: 'address',
        url: 'https://numbers.twilio.com/v2/RegulatoryCompliance/DocumentTypes/address', fields: ['address_sids'],
        detailed_fields: [{ machine_name: 'address_sids', friendly_name: 'Address sid(s)',
          description: 'Address SID' }] }] }]],
  } }

test('documented regulatory groups retain alternatives and require detailed fields', () => {
  const mapped = smsRegulatoryRequirements(regulation)
  assert.equal(mapped.requirements[0]?.key, 'business_name')
  assert.deepEqual(mapped.requirements[1]?.alternatives, ['address'])
  assert.deepEqual(smsValidateApplicationEvidence(regulation, { business_name: 'Example' }, [
    { kind: 'address', status: 'ready', attributes: { address_sids: ['AD' + 'a'.repeat(32)] } },
  ]), [])
  assert.equal(smsValidateApplicationEvidence(regulation, {}, []).length, 2)
  assert.throws(() => smsRegulatoryRequirements({ ...regulation, requirements: {} }),
    { code: 'REGULATORY_METADATA_UNSUPPORTED' })
})
test('successful malformed or mismatched acquisition receipts are uncertain', async () => {
  for (const body of [{}, { sid: 'PN' + 'c'.repeat(32), account_sid: account, phone_number: '+420777123456' }]) {
    await assert.rejects(smsAcquireNumber(context(body), { number: '+447700900123', operationId: 'test-operation',
      bundleSid: null, inboundUrl: 'https://api.example.test/sms/inbound' }), { uncertain: true })
  }
})
test('regular Nessie businesses cannot classify themselves as resellers and optional comments do not block approval', () => {
  const keys = ['business_name', 'business_identity', 'is_subassigned', 'comments', 'business_registration_identifier']
  const uk = { ...regulation, iso_country: 'GB', requirements: { ...regulation.requirements,
    end_user: [{ fields: keys, detailed_fields: keys.map((key) => ({ machine_name: key,
      friendly_name: key === 'comments' ? 'Comments (Optional)' : key, description: '' })) }],
  } }
  const visible = smsRegulatoryRequirements(uk).requirements
  assert.deepEqual(visible.filter((field) => field.type !== 'document').map((field) => field.key),
    ['business_name', 'business_registration_identifier'])
  assert.equal(visible.find((field) => field.key === 'business_registration_identifier')?.type, 'select')
  assert.deepEqual(smsApplicationFields(uk, { business_identity: 'INDEPENDENT_SOFTWARE_VENDOR',
    is_subassigned: 'YES', business_name: 'UnlikeOtherAI s.r.o.', business_registration_identifier: 'OTHER' }), {
    business_name: 'UnlikeOtherAI s.r.o.', business_registration_identifier: 'OTHER',
    business_identity: 'DIRECT_CUSTOMER', is_subassigned: 'NO', comments: '',
  })
  assert.deepEqual(smsValidateApplicationEvidence(uk, { business_name: 'UnlikeOtherAI s.r.o.',
    business_registration_identifier: 'OTHER' }, [
    { kind: 'address', status: 'ready', attributes: { address_sids: ['AD' + 'a'.repeat(32)] } },
  ]), [])
  // Unrelated country metadata is never given undeclared provider fields.
  assert.deepEqual(smsApplicationFields(regulation, { business_name: 'Example' }), { business_name: 'Example' })
})
test('structured address creation disables automatic correction and binds response', async () => {
  const details = { customerName: 'Example company', street: '1 Example Street', city: 'Berlin', region: 'Berlin',
    postalCode: '10115', country: 'DE' }
  let request: RequestInit | undefined
  const ctx = context({ sid: 'AD' + 'c'.repeat(32), account_sid: account, customer_name: details.customerName,
    street: details.street, city: details.city, region: details.region, postal_code: details.postalCode,
    iso_country: 'DE', friendly_name: 'Nessie test-operation', validated: true, verified: false })
  const original = ctx.fetchImpl!
  ctx.fetchImpl = async (url, init) => { request = init; return original(url, init) }
  const result = await smsCreateAddress(ctx, details, 'test-operation')
  assert.equal(result.iso_country, 'DE')
  assert.equal(new URLSearchParams(String(request?.body)).get('AutoCorrectAddress'), 'false')
  await assert.rejects(smsCreateAddress(context({}), details, 'test-operation'), { uncertain: true })
})
