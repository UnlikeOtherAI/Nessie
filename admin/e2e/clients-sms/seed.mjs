import { sampleQuote } from './quotes.mjs'
import { requirements } from './requirements.mjs'

export const teamId = '88888888-8888-4888-8888-888888888888'
export const otherTeamId = '88888888-8888-4888-8888-888888888889'
export const agentId = '77777777-7777-4777-8777-777777777777'
export const now = '2026-10-08T10:00:00.000Z'
const document = (id, kind, name, status = 'ready') => ({
  id, kind, name, status, uploadedAt: now, attributes: {}, reason: status === 'expired' ? 'This sample evidence has expired.' : null,
})
const verification = () => ({ state: 'not-required', mode: 'manual', url: null, qrImage: null, expiresAt: null,
  provider: 'Twilio', detail: 'No separate camera-based identity check is asserted by this sample country application.' })
export const makeApplication = (id, business, country, status = 'draft') => ({
  id, revision: 1, businessId: business.id, country, status,
  fields: { businessName: business.name, businessCountry: business.country,
    businessAddress: [business.address, business.city, business.postalCode, business.country].filter(Boolean).join(', '),
    registrationNumber: business.registration, representative: business.representative, email: business.email,
    website: business.website, registrationAuthority: '', representativePhone: '',
    classification: '', assignToCustomers: '', representativeAddress: '' },
  documentIds: business.documents.filter((row) => row.status === 'ready').map((row) => row.id), requirements: requirements(country),
  issues: [], submittedAt: status === 'draft' ? null : now, updatedAt: now, validUntil: null,
  numberId: null, verification: verification(), history: [{ at: now, status, detail: 'Sample application created.' }],
})

export const makeNumber = (id, business, application, overrides = {}) => ({
  id, revision: 1, number: '+44 7700 900123', name: 'Sales', description: 'First enquiries and follow-ups with UK clients.',
  country: application.country, businessId: business.id, businessName: business.name, applicationId: application.id,
  teamId, teamName: 'Support', agentId, agentName: 'Alex · client assistant', automaticReplies: true,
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
  const uk = { id: '5cc81f55-3405-45e7-8685-112fe460ffff', revision: 1, name: 'UnlikeOtherAI Ltd', country: 'GB', registration: 'DEMO-UK-001',
    address: '10 Example Street', city: 'London', postalCode: 'SW1A 1AA', website: 'https://example.com',
    representative: 'Alex Example', email: 'alex@example.com', archived: false, addresses: [],
    documents: [document('2ad1f429-9e71-439f-8b59-49dc248238de', 'business-register-excerpt', 'Sample Companies House extract.pdf'),
      document('9bf91ea2-9a6c-4fda-844a-0069a58b1ba0', 'government-id', 'Sample representative ID.pdf'),
      document('53297846-cb83-4399-879f-7151fdfe0462', 'power-of-attorney', 'Sample director authority.pdf'),
      document('d8aae487-699d-4df6-8906-6e55ceefbaf6', 'proof-of-address', 'Old address evidence.pdf', 'expired')] }
  const cz = { ...uk, id: '51116d69-9e0e-4605-8f3d-8f2cdd417736', name: 'UnlikeOtherAI s.r.o.', country: 'CZ', registration: 'DEMO-CZ-002',
    address: 'Ukázková 12', city: 'Praha', postalCode: '110 00', addresses: [],
    documents: [document('f0b4a3bc-475c-407d-865a-6b1cbb68af65', 'business-register-excerpt', 'Sample business-register excerpt.pdf'),
      document('c001bd41-67c3-4ca2-89e2-545d5df61805', 'government-id', 'Sample representative passport.pdf'),
      document('32d56e81-a09a-4dde-8cc1-82561a226378', 'power-of-attorney', 'Sample power of attorney.pdf')] }
  const approved = makeApplication('9e90726b-163e-4bd9-869f-c986ae966e5e', uk, 'GB', 'approved')
  const pending = makeApplication('fa3b0969-d3ce-477b-8931-9723e9fc3534', cz, 'CZ', 'reviewing')
  const identity = makeApplication('b4360372-a950-4de6-8d08-f0e2763777d6', uk, 'CZ')
  approved.fields = { ...approved.fields, registrationAuthority: 'Companies House',
    representativePhone: '+447700900900', classification: 'reseller', assignToCustomers: 'yes' }
  identity.fields.representativeAddress = 'Sample address, London, GB'
  pending.fields.representativeAddress = 'Ukázková 12, Praha, CZ'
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
