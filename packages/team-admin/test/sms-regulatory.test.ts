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
  const applicant = { operator: false, registeredCountry: 'DE' }
  assert.deepEqual(smsValidateApplicationEvidence(regulation, { business_name: 'Example' }, [
    { kind: 'address', status: 'ready', attributes: { address_sids: ['AD' + 'a'.repeat(32)] } },
  ], applicant), [])
  assert.equal(smsValidateApplicationEvidence(regulation, {}, [], applicant).length, 2)
  assert.equal(mapped.requirements[1]?.key, 'proof_of_address', 'A document slot is keyed by its requirement name')
  assert.throws(() => smsRegulatoryRequirements({ ...regulation, requirements: {} }),
    { code: 'REGULATORY_METADATA_UNSUPPORTED' })
})
test('Czech national and toll-free applications require four business fields and no document', () => {
  const fields = { business_name: 'Example s.r.o.', business_id: '12345678', first_name: 'Eva', last_name: 'Nováková' }
  const keys = Object.keys(fields)
  const endUser = [{ fields: keys, detailed_fields: keys.map((key) => ({
    machine_name: key, friendly_name: key.replace('_', ' '), description: '',
  })) }]
  const applicant = { operator: false, registeredCountry: 'CZ' }
  for (const numberType of ['national', 'toll-free'] as const) {
    const cz = { ...regulation, iso_country: 'CZ', number_type: numberType,
      requirements: { end_user: endUser, supporting_document: [[]] } }
    const mapped = smsRegulatoryRequirements(cz, applicant).requirements
    assert.deepEqual(mapped.map((entry) => [entry.key, entry.type, entry.required]),
      keys.map((key) => [key, 'text', true]))
    assert.deepEqual(smsValidateApplicationEvidence(cz, fields, [], applicant), [])
    assert.deepEqual(smsValidateApplicationEvidence(cz, {}, [], applicant).map((issue) => issue.key), keys)
  }
  const mixed = { end_user: endUser, supporting_document: [[], ...regulation.requirements.supporting_document] }
  assert.throws(() => smsRegulatoryRequirements({ ...regulation, requirements: mixed }),
    { code: 'REGULATORY_METADATA_UNSUPPORTED' })
})
test('successful malformed or mismatched acquisition receipts are uncertain', async () => {
  for (const body of [{}, { sid: 'PN' + 'c'.repeat(32), account_sid: account, phone_number: '+420777123456' }]) {
    await assert.rejects(smsAcquireNumber(context(body), { number: '+447700900123', operationId: 'test-operation',
      bundleSid: null, inboundUrl: 'https://api.example.test/sms/inbound' }), { uncertain: true })
  }
})
const ukKeys = ['business_name', 'business_identity', 'is_subassigned', 'comments', 'business_registration_identifier',
  'business_registration_number']
const uk = { ...regulation, iso_country: 'GB', requirements: { ...regulation.requirements,
  end_user: [{ fields: ukKeys, detailed_fields: ukKeys.map((key) => ({ machine_name: key,
    friendly_name: key === 'comments' ? 'Comments (Optional)' : key,
    description: key === 'business_identity'
      ? 'Choose any one of the following values: [DIRECT_CUSTOMER, INDEPENDENT_SOFTWARE_VENDOR]. Use ...'
      : key === 'business_registration_identifier' ? 'Choose one of the following values: UK:CRN, US:EIN, OTHER ' : '' })) }],
} }
const operator = { operator: true, registeredCountry: 'CZ' }
const customer = { operator: false, registeredCountry: 'GB' }
test('classification, sub-assignment and registration authority are answered from the applicant, never asked', () => {
  const visible = smsRegulatoryRequirements(uk, customer).requirements.filter((field) => field.type !== 'document')
  assert.deepEqual(visible.filter((field) => field.internal).map((field) => [field.key, field.value]), [
    ['business_identity', 'INDEPENDENT_SOFTWARE_VENDOR'], ['is_subassigned', 'YES'],
    ['business_registration_identifier', 'UK:CRN'],
  ])
  assert.ok(visible.every((field) => !field.internal || (field.hint === '' && field.options.length === 0)))
  assert.equal(visible.find((field) => field.key === 'comments')?.required, false)
  // A saved or forged answer never overrides Nessie's own.
  assert.deepEqual(smsApplicationFields(uk, { business_identity: 'INDEPENDENT_SOFTWARE_VENDOR',
    is_subassigned: 'YES', business_name: 'UnlikeOtherAI s.r.o.', business_registration_identifier: 'UK:CRN',
    business_registration_number: '123' }, operator), {
    business_name: 'UnlikeOtherAI s.r.o.', business_registration_number: '123', business_identity: 'DIRECT_CUSTOMER',
    is_subassigned: 'NO', business_registration_identifier: 'OTHER', comments: '',
  })
  assert.deepEqual(smsValidateApplicationEvidence(uk, { business_name: 'UnlikeOtherAI s.r.o.',
    business_registration_number: '123' }, [
    { kind: 'address', status: 'ready', attributes: { address_sids: ['AD' + 'a'.repeat(32)] } },
  ], operator), [])
  // Without a registered country the registration authority cannot be answered, so the application is incomplete.
  assert.deepEqual(smsValidateApplicationEvidence(uk, { business_name: 'Example', business_registration_number: '1' }, [
    { kind: 'address', status: 'ready', attributes: { address_sids: ['AD' + 'a'.repeat(32)] } },
  ], { operator: false, registeredCountry: '' }).map((issue) => issue.key), ['business_registration_identifier'])
  // Unrelated country metadata is never given undeclared provider fields.
  assert.deepEqual(smsApplicationFields(regulation, { business_name: 'Example' }, operator), { business_name: 'Example' })
})
test('an answer outside the provider\'s current value set is asked instead of sent', () => {
  const changed = { ...uk, requirements: { ...uk.requirements, end_user: [{ fields: ['business_identity'],
    detailed_fields: [{ machine_name: 'business_identity', friendly_name: 'Business Classification',
      description: 'Choose any one of the following values: [RESELLER, END_USER]' }] }] } }
  const [field] = smsRegulatoryRequirements(changed, customer).requirements
  assert.equal(field?.internal, false)
  assert.deepEqual(field?.options.map((option) => option.value), ['RESELLER', 'END_USER'])
  assert.deepEqual(smsApplicationFields(changed, { business_identity: 'END_USER' }, customer),
    { business_identity: 'END_USER' })
  // A registration authority outside the stated set falls back to the provider's own OTHER.
  const others = { ...uk, requirements: { ...uk.requirements, end_user: [{ fields: ['business_registration_identifier'],
    detailed_fields: [{ machine_name: 'business_registration_identifier', friendly_name: 'Registration Authority',
      description: 'Choose one of the following values: US:EIN, OTHER' }] }] } }
  assert.deepEqual(smsApplicationFields(others, {}, customer), { business_registration_identifier: 'OTHER' })
})
test('a closed value set stated only in the provider description becomes a choice for an unknown key', () => {
  const keys = ['business_type']
  const other = { ...regulation, requirements: { ...regulation.requirements, end_user: [{ fields: keys,
    detailed_fields: [{ machine_name: 'business_type', friendly_name: 'Business Type',
      description: 'Choose any one of the following values : [CORPORATION, PARTNERSHIP, SOLE_PROPRIETOR]' }] }] } }
  const [field] = smsRegulatoryRequirements(other).requirements
  assert.equal(field?.type, 'select')
  assert.deepEqual(field?.options.map((option) => option.value), ['CORPORATION', 'PARTNERSHIP', 'SOLE_PROPRIETOR'])
  assert.equal(field?.internal, false)
  assert.equal(field?.hint, '', 'The value list is the choice, never repeated as a hint')
  const listed = smsRegulatoryRequirements({ ...other, requirements: { ...other.requirements, end_user: [{ fields: keys,
    detailed_fields: [{ machine_name: 'business_type', friendly_name: 'Business Type',
      description: 'The legal form. Choose one of the following values: [SOLE_TRADER, COMPANY]. As registered.' }] }] } })
    .requirements[0]
  assert.equal(listed?.hint, 'The legal form. As registered.')
  const prose = smsRegulatoryRequirements({ ...other, requirements: { ...other.requirements, end_user: [{ fields: keys,
    detailed_fields: [{ machine_name: 'business_type', friendly_name: 'Business Type',
      description: 'Describe the following values of your company: size and sector' }] }] } }).requirements[0]
  assert.equal(prose?.type, 'text')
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
const accepted = (type: string, name: string, fields: string[] = []) => ({ name, type,
  url: 'https://numbers.twilio.com/v2/RegulatoryCompliance/DocumentTypes/' + type, fields,
  detailed_fields: fields.map((key) => ({ machine_name: key, friendly_name: key, description: '' })) })
const evidence = (requirementName: string, name: string, documents: ReturnType<typeof accepted>[]) => ({
  name, type: 'document', requirement_name: requirementName, description: name + ' evidence',
  accepted_documents: documents })
test('each supporting-document requirement is its own required slot, as Twilio evaluates it', () => {
  // The Czech mobile business shape: three requirements in one list, each with its own accepted types.
  const cz = { ...regulation, iso_country: 'CZ', requirements: { ...regulation.requirements, supporting_document: [[
    evidence('business_name_info', 'Business Name', [accepted('commercial_registrar_excerpt', 'Excerpt from the'
      + ' commercial register', ['business_name'])]),
    evidence('name_of_auth_rep_info', 'Name of Authorized Representative', [
      accepted('government_issued_document', 'Government-issued ID', ['first_name', 'last_name']),
      accepted('passport', 'Passport', ['first_name', 'last_name'])]),
    evidence('auth_of_auth_rep_info', 'Authorization of Authorized Representative',
      [accepted('power_of_attorney', 'Power of attorney')]),
  ]] } }
  const slots = smsRegulatoryRequirements(cz).requirements.filter((field) => field.type === 'document')
  assert.deepEqual(slots.map((slot) => slot.key), ['business_name_info', 'name_of_auth_rep_info', 'auth_of_auth_rep_info'])
  assert.deepEqual(slots.map((slot) => slot.documentTypes.map((type) => type.value)),
    [['commercial_registrar_excerpt'], ['government_issued_document', 'passport'], ['power_of_attorney']])
  assert.ok(slots.every((slot) => slot.required))
  const applicant = { operator: true, registeredCountry: 'CZ' }
  const register = { kind: 'commercial_registrar_excerpt', status: 'ready', attributes: { business_name: 'Example' } }
  // One document no longer satisfies every requirement: the missing ones are named as Twilio names them.
  assert.deepEqual(smsValidateApplicationEvidence(cz, { business_name: 'Example' }, [register], applicant)
    .map((issue) => issue.key), ['name_of_auth_rep_info', 'auth_of_auth_rep_info'])
  assert.deepEqual(smsValidateApplicationEvidence(cz, { business_name: 'Example' }, [register,
    { kind: 'passport', status: 'ready', attributes: { first_name: 'Alex', last_name: 'Example' } },
    { kind: 'power_of_attorney', status: 'ready', attributes: {} }], applicant), [])
  // The UK shape: one proof-of-address requirement with one accepted type.
  const gb = { ...uk, requirements: { ...uk.requirements, supporting_document: [[evidence('proof_of_address',
    'Proof of Address', [accepted('business_address', 'Business address', ['address_sids'])])]] } }
  const [address] = smsRegulatoryRequirements(gb, customer).requirements.filter((field) => field.type === 'document')
  assert.equal(address?.key, 'proof_of_address')
  assert.deepEqual(address?.documentTypes.map((type) => type.fields.map((field) => field.type)), [['address']])
})
