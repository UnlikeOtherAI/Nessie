import { sampleQuote } from './quotes.mjs'
import { requirements } from './requirements.mjs'

export const teamId = '88888888-8888-4888-8888-888888888888'
export const otherTeamId = '88888888-8888-4888-8888-888888888889'
export const agentId = '77777777-7777-4777-8777-777777777777'
export const now = '2026-10-08T10:00:00.000Z'
const document = (id, kind, name, status = 'ready', attributes = {}) => ({
  id, kind, name, status, uploadedAt: now, attributes, reason: status === 'expired' ? 'This sample evidence has expired.' : null,
})
const address = (id, business, street, city, postalCode, country) => ({ id, customerName: business, street, city,
  region: '', postalCode, country, state: 'ready', operationId: null })
const verification = () => ({ state: 'not-required', mode: 'manual', url: null, qrImage: null, expiresAt: null,
  provider: 'Twilio', detail: 'No separate camera-based identity check is asserted by this sample country application.' })
/** The answers a business has already given, keyed by the provider's machine keys. */
export const businessFields = (business) => {
  const [first = '', ...rest] = business.representative.split(' ')
  return Object.fromEntries(Object.entries({ business_name: business.name,
    business_registration_number: business.registration, business_id: business.registration,
    business_website: business.website,
    first_name: first, last_name: rest.join(' '), email: business.email }).filter(([, value]) => value))
}
/** A seeded application already carries its answers; a new one starts empty and is prefilled by the form. */
export const makeApplication = (id, business, country, status = 'draft', numberType = 'mobile', fields = businessFields(business)) => ({
  id, revision: 1, businessId: business.id, country, numberType, status,
  fields: Object.fromEntries(Object.entries(fields).filter(([key]) => requirements(country, numberType)
    .some((row) => row.key === key && row.type !== 'document'))),
  documentIds: [], requirements: requirements(country, numberType), contactEmail: null, operation: null,
  issues: [], submittedAt: status === 'draft' ? null : now, updatedAt: now, validUntil: null,
  numberId: null, verification: verification(), history: [{ at: now, status, detail: 'Sample application created.' }],
})

export const makeNumber = (id, business, application, overrides = {}) => ({
  id, revision: 1, number: '+44 7700 900123', name: 'Sales', description: 'First enquiries and follow-ups with UK clients.',
  country: application.country, businessId: business.id, businessName: business.name, applicationId: application.id,
  teamId, teamName: 'Support', agentId, agentName: 'Alex · client assistant', automaticReplies: true,
  voiceCapable: true, voiceAllowed: false, voiceAgentId: null, voiceAgentName: null,
  personalOwnerSubject: null, personalOwnerName: null,
  voiceInboundEnabled: false, voiceOutboundEnabled: false, voiceRevision: null,
  status: 'active', monthlyQuote: sampleQuote(application.country, 'monthly', '5.50'), operation: null, routingReady: true, registrationReady: true,
  serviceName: 'UK client messages', serviceNumbers: ['+44 7700 900123'], smartEncoding: true,
  validityPeriod: 36000, canManage: true,
  destinations: [
    { country: 'GB', name: 'United Kingdom', enabled: true, providerState: 'ready', twoWay: 'supported' },
    { country: 'CZ', name: 'Czechia', enabled: true, providerState: 'ready', twoWay: 'carrier' },
    { country: 'DE', name: 'Germany', enabled: false, providerState: 'blocked', twoWay: 'carrier' },
    { country: 'US', name: 'United States', enabled: false, providerState: 'registration', twoWay: 'rewritten' },
    { country: 'FR', name: 'France', enabled: false, providerState: 'unknown', twoWay: 'carrier' },
  ], ...overrides,
})

export const createState = () => {
  const ukAddress = 'b1f0c2d3-1111-4aaa-8bbb-000000000001', czAddress = 'b1f0c2d3-1111-4aaa-8bbb-000000000002'
  const uk = { id: '5cc81f55-3405-45e7-8685-112fe460ffff', revision: 1, name: 'UnlikeOtherAI Ltd', country: 'GB', registration: 'DEMO-UK-001',
    address: '10 Example Street', city: 'London', postalCode: 'SW1A 1AA', website: 'https://example.com',
    representative: 'Alex Example', email: 'alex@example.com', archived: false,
    addresses: [address(ukAddress, 'UnlikeOtherAI Ltd', '10 Example Street', 'London', 'SW1A 1AA', 'GB')],
    documents: [document('2ad1f429-9e71-439f-8b59-49dc248238de', 'business_registration', 'Sample Companies House extract.pdf'),
      document('9bf91ea2-9a6c-4fda-844a-0069a58b1ba0', 'government_issued_document', 'Sample representative ID.pdf'),
      document('53297846-cb83-4399-879f-7151fdfe0462', 'power_of_attorney', 'Sample director authority.pdf'),
      document('e5b0a7f2-6c55-4c1e-9a43-5f1d3c1a2b01', 'business_address', 'Business address', 'ready',
        { address_sids: [ukAddress] }),
      document('d8aae487-699d-4df6-8906-6e55ceefbaf6', 'utility_bill', 'Old address evidence.pdf', 'expired')] }
  const cz = { ...uk, id: '51116d69-9e0e-4605-8f3d-8f2cdd417736', name: 'UnlikeOtherAI s.r.o.', country: 'CZ', registration: 'DEMO-CZ-002',
    address: 'Ukázková 12', city: 'Praha', postalCode: '110 00',
    addresses: [address(czAddress, 'UnlikeOtherAI s.r.o.', 'Ukázková 12', 'Praha', '110 00', 'CZ')],
    documents: [document('f0b4a3bc-475c-407d-865a-6b1cbb68af65', 'business_registration', 'Sample business-register excerpt.pdf'),
      document('c001bd41-67c3-4ca2-89e2-545d5df61805', 'passport', 'Sample representative passport.pdf'),
      document('32d56e81-a09a-4dde-8cc1-82561a226378', 'power_of_attorney', 'Sample power of attorney.pdf'),
      document('e5b0a7f2-6c55-4c1e-9a43-5f1d3c1a2b02', 'business_address', 'Business address', 'ready',
        { address_sids: [czAddress] })] }
  const approved = makeApplication('9e90726b-163e-4bd9-869f-c986ae966e5e', uk, 'GB', 'approved')
  const pending = makeApplication('fa3b0969-d3ce-477b-8931-9723e9fc3534', cz, 'CZ', 'reviewing')
  const identity = makeApplication('b4360372-a950-4de6-8d08-f0e2763777d6', uk, 'CZ')
  approved.fields = { ...approved.fields, phone_number: '+447700900900', comments: '' }
  approved.documentIds = ['e5b0a7f2-6c55-4c1e-9a43-5f1d3c1a2b01']
  approved.contactEmail = 'alex@example.com'
  pending.documentIds = cz.documents.map((row) => row.id)
  // Saved evidence of every accepted type exists, but this draft has not chosen any yet: the form uses it.
  identity.verification = { ...verification(), state: 'required', mode: 'hosted', provider: 'Simulated provider',
    detail: 'Handoff UX example only. A Twilio QR or hosted-link capability must be confirmed for the chosen programme.' }
  return { businesses: [uk, cz], applications: [approved, pending, identity], numbers: [
    makeNumber('fabd48a1-edf1-4c02-8d96-149f39809735', uk, approved),
    makeNumber('53abcde6-d806-4ebb-8d6e-62cc00dae834', uk, approved, { number: '+44 7700 900456', name: 'Support',
      description: 'Customer support line awaiting a team.', teamId: null, teamName: null,
      agentId: null, agentName: null, automaticReplies: false, status: 'setup', serviceName: 'Support messages',
      serviceNumbers: ['+44 7700 900456'] }),
  ], teams: [{ id: teamId, name: 'Support' }, { id: otherTeamId, name: 'Billing' }] }
}
