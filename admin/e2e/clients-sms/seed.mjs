import { requirements } from './requirements.mjs'

export const teamId = '88888888-8888-4888-8888-888888888888'
export const otherTeamId = '88888888-8888-4888-8888-888888888889'
export const agentId = '77777777-7777-4777-8777-777777777777'
export const now = '2026-10-08T10:00:00.000Z'
const document = (id, kind, name, status = 'ready') => ({
  id, kind, name, status, uploadedAt: now, reason: status === 'expired' ? 'This sample evidence has expired.' : null,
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
  status: 'active', rental: 2.5, currency: 'GBP', routingReady: true, registrationReady: true,
  serviceName: 'UK client messages', serviceNumbers: ['+44 7700 900123'], smartEncoding: true,
  validityPeriod: 36000, monthlyBudget: 100, canManage: true,
  destinations: [
    { country: 'GB', name: 'United Kingdom', enabled: true, providerState: 'ready', twoWay: 'supported' },
    { country: 'CZ', name: 'Czechia', enabled: true, providerState: 'ready', twoWay: 'carrier' },
    { country: 'DE', name: 'Germany', enabled: false, providerState: 'blocked', twoWay: 'carrier' },
    { country: 'US', name: 'United States', enabled: false, providerState: 'registration', twoWay: 'rewritten' },
    { country: 'FR', name: 'France', enabled: false, providerState: 'unknown', twoWay: 'carrier' },
  ], ...overrides,
})

export const createState = () => {
  const uk = { id: 'uk', revision: 1, name: 'UnlikeOtherAI Ltd', country: 'GB', registration: 'DEMO-UK-001',
    address: '10 Example Street', city: 'London', postalCode: 'SW1A 1AA', website: 'https://example.com',
    representative: 'Alex Example', email: 'alex@example.com', archived: false,
    documents: [document('uk-reg', 'registration', 'Sample Companies House extract.pdf'),
      document('uk-id', 'identity', 'Sample representative ID.pdf'),
      document('uk-authority', 'authority', 'Sample director authority.pdf'),
      document('uk-address-old', 'address', 'Old address evidence.pdf', 'expired')] }
  const cz = { ...uk, id: 'cz', name: 'UnlikeOtherAI s.r.o.', country: 'CZ', registration: 'DEMO-CZ-002',
    address: 'Ukázková 12', city: 'Praha', postalCode: '110 00',
    documents: [document('cz-reg', 'registration', 'Sample business-register excerpt.pdf'),
      document('cz-id', 'identity', 'Sample representative passport.pdf'),
      document('cz-authority', 'authority', 'Sample power of attorney.pdf')] }
  const approved = makeApplication('approved-uk', uk, 'GB', 'approved')
  const pending = makeApplication('pending-cz', cz, 'CZ', 'reviewing')
  const identity = makeApplication('identity-demo', uk, 'CZ')
  approved.fields = { ...approved.fields, registrationAuthority: 'Companies House',
    representativePhone: '+447700900900', classification: 'reseller', assignToCustomers: 'yes' }
  identity.fields.representativeAddress = 'Sample address, London, GB'
  pending.fields.representativeAddress = 'Ukázková 12, Praha, CZ'
  identity.verification = { ...verification(), state: 'required', mode: 'hosted', provider: 'Simulated provider',
    detail: 'Handoff UX example only. A Twilio QR or hosted-link capability must be confirmed for the chosen programme.' }
  return { businesses: [uk, cz], applications: [approved, pending, identity], numbers: [
    makeNumber('uk-sales', uk, approved),
    makeNumber('uk-support', uk, approved, { number: '+44 7700 900456', name: 'Support',
      description: 'Customer support line awaiting a team.', teamId: null, teamName: null,
      agentId: null, agentName: null, automaticReplies: false, status: 'setup', serviceName: 'Support messages',
      serviceNumbers: ['+44 7700 900456'] }),
  ], teams: [{ id: teamId, name: 'Support' }, { id: otherTeamId, name: 'Billing' }] }
}
