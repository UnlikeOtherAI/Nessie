// Reviewed against Twilio's business/mobile guidelines on 2026-10-08.
// Fixtures illustrate response-driven forms; they are not a production regulation catalogue.
const documentLabels = {
  'government-id': 'Government-issued ID', 'commercial-register': 'Commercial register excerpt',
  'business-register-excerpt': 'Business-register excerpt', 'power-of-attorney': 'Authority to act for the business',
}
const field = (key, label, hint = '', type = 'text', alternatives = []) => ({
  key, label, hint, type, alternatives, required: true, options: [],
  documentTypes: alternatives.map((value) => ({ value, label: documentLabels[value] ?? value.replaceAll('-', ' '), fields: [] })),
})
export const requirements = (country) => {
  const common = [field('businessName', 'Legal business name'),
    { ...field('businessCountry', 'Country of incorporation', '', 'select'), options: [
      { value: 'GB', label: 'United Kingdom' }, { value: 'CZ', label: 'Czechia' }, { value: 'DE', label: 'Germany' },
      { value: 'FR', label: 'France' }, { value: 'IE', label: 'Ireland' }, { value: 'US', label: 'United States' },
      { value: 'CA', label: 'Canada' }, { value: 'AU', label: 'Australia' },
    ] }, field('businessAddress', 'Registered business address'),
    field('registrationNumber', 'Business registration number'), field('representative', 'Authorised representative')]
  if (country === 'GB') return [...common,
    field('registrationAuthority', 'Registration authority'), field('website', 'Business website'),
    field('representativePhone', 'Representative’s mobile number', 'A mobile phone that can receive texts, not a virtual number.'),
    field('email', 'Representative’s work email', '', 'email'),
    { ...field('classification', 'Business classification', '', 'select'), options: [
      { value: 'direct', label: 'Direct customer' }, { value: 'reseller', label: 'ISV / reseller / partner' },
    ] },
    { ...field('assignToCustomers', 'Will numbers be assigned to end customers?', 'Required for an ISV / reseller.', 'select'),
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }],
      when: { key: 'classification', equals: 'reseller' } },
  ]
  if (country === 'CZ') return [...common, field('representativeAddress', 'Representative’s address'),
    field('registration', 'Business-register excerpt', 'Evidence of the registered business.', 'document', ['business-register-excerpt']),
    field('identity', 'Representative’s identity', 'Government-issued ID or passport.', 'document', ['government-id', 'passport']),
    field('authority', 'Authority to act for the business', 'Power of attorney or evidence of director / country-manager status.',
      'document', ['power-of-attorney', 'director-evidence']),
  ]
  if (country === 'DE') return [...common,
    field('localBusinessAddress', 'Local business address in Germany',
      'Enter the German business address shown on your official evidence. PO boxes are not accepted.'),
    { ...field('businessAddressCountry', 'Business address country', 'A German business address is required.', 'select'),
      options: [{ value: 'DE', label: 'Germany' }] },
    field('email', 'Representative’s email', '', 'email'),
    field('germanRegistration', 'German business evidence', 'Commercial-register excerpt, trade licence or tax notification.',
      'document', ['commercial-register', 'trade-licence', 'tax-notification']),
    field('germanAddress', 'German address evidence', 'The German address must match the official business evidence. No PO boxes.',
      'document', ['commercial-register', 'trade-licence', 'tax-notification']),
  ]
  return []
}

export const eligibility = (business, applications) => ['GB', 'CZ', 'DE', 'FR', 'US'].map((country) => {
  const matches = applications.filter((row) => row.businessId === business?.id && row.country === country)
  const application = matches.find((row) => row.status === 'approved') ?? matches[0]
  let state = country === 'FR' ? 'unknown' : country === 'US' ? 'unavailable' : 'application'
  let reason = country === 'DE' ? 'German mobile numbers require a German address and matching German business evidence.'
    : country === 'FR' ? 'Current requirements have not been verified for this sample. Number creation is unavailable.'
      : country === 'US' ? 'No SMS-capable mobile-number inventory in this sample. Local numbers are not substituted.'
        : 'A business registered outside this country may apply. We will check for an existing approval for the chosen business.'
  if (application) {
    state = application.status === 'approved' ? 'ready' : ['pending', 'reviewing'].includes(application.status)
      ? 'pending' : application.status === 'draft' ? 'application' : 'action'
    reason = state === 'ready' ? 'A matching approved business/mobile application is available for this country.'
      : state === 'pending' ? 'An application already exists and is awaiting review.' : 'Continue the existing application.'
  }
  return { country, name: ({ GB: 'United Kingdom', CZ: 'Czechia', DE: 'Germany', FR: 'France', US: 'United States' })[country],
    state, reason, source: 'https://www.twilio.com/en-us/guidelines/' + country.toLowerCase() + '/regulatory',
    checkedAt: '2026-10-08T10:00:00.000Z', applicationId: application?.id ?? null, requirements: requirements(country) }
})
