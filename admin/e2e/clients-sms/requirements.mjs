// Shaped like the server's projection of Twilio's regulation metadata (machine keys, provider friendly names
// and descriptions, internal keys Nessie answers itself), reviewed against Twilio's GB/CZ/DE business mobile
// regulations on 2026-10-11. Fixtures illustrate response-driven forms; they are not a regulation catalogue.
const text = (key, label, hint = '', type = 'text') => ({ key, label, hint, type, required: true,
  alternatives: [], options: [], documentTypes: [], internal: false, value: null })
const internal = (key, label) => ({ ...text(key, label), internal: true })
const choice = (key, label, hint, values) => ({ ...text(key, label, hint, 'select'),
  options: values.map((value) => ({ value, label: value })) })
const address = { key: 'address_sids', label: 'Business Address sid', hint: '', required: true, type: 'address' }
const person = [{ key: 'first_name', label: 'First Name', hint: 'The first name as seen in the document.', required: true,
  type: 'text' }, { key: 'last_name', label: 'Last Name', hint: 'The last name as seen in the document.', required: true,
  type: 'text' }]
const type = (value, label, fields = []) => ({ value, label, fileRequirement: 'unknown', fields })
const evidence = (key, name, hint, types) => ({ ...text(key, name, hint, 'document'),
  alternatives: types.map((row) => row.value), options: types.map((row) => ({ value: row.value, label: row.label })),
  documentTypes: types })
const representative = [text('first_name', 'Authorized Representative\'s First Name'),
  text('last_name', 'Authorized Representative\'s Last Name')]

export const requirements = (country, numberType = 'mobile') => {
  if (country === 'GB') return [text('business_name', 'Business Name'),
    internal('business_registration_identifier', 'Registration Authority'),
    text('business_registration_number', 'Business Registration Number',
      'Business registration number provided by the Registration Authority'),
    text('business_website', 'Business Website', 'Public facing website or verified social media account'),
    ...representative,
    text('phone_number', 'Authorized Representative\'s Phone Number', 'This must be a valid mobile number only where the'
      + ' customer can be reached. This cannot be a number which you\'ve acquired from a CPaaS provider.'),
    text('email', 'Authorized Representative\'s Work Email', 'Domain should match business name or website', 'email'),
    internal('business_identity', 'Business Classification'),
    internal('is_subassigned', 'Is this number being assigned to the end customer ?'),
    { ...text('comments', 'Comments (Optional)', 'This is an optional field which you can use to specify any additional'
      + ' information that might be useful for vetting your RC Bundle.'), required: false },
    evidence('proof_of_address', 'Proof of Address', 'The registered business address can be outside the United Kingdom.',
      [type('business_address', 'Business address', [address])]),
  ]
  if (country === 'CZ' && ['national', 'toll-free'].includes(numberType)) return [
    text('business_name', 'Business Name'), text('business_id', 'Business ID'), ...representative,
  ]
  if (country === 'CZ') return [text('business_name', 'Business Name'),
    text('business_registration_number', 'Business ID', 'Identification number (IČO) of the business'),
    ...representative,
    evidence('business_name_info', 'Business Name', 'Excerpt from the commercial register, not older than 3 months.',
      [type('business_registration', 'Business registration', [{ key: 'business_name', label: 'Business Name', hint: '',
        required: true, type: 'text' }])]),
    evidence('name_of_auth_rep_info', 'Name of Authorized Representative', 'Identity document of the authorised representative.',
      [type('government_issued_document', 'Government-issued ID', person), type('passport', 'Passport', person)]),
    evidence('auth_of_auth_rep_info', 'Authorization of Authorized Representative',
      'Power of attorney, or evidence that the representative is a director.', [type('power_of_attorney', 'Power of attorney')]),
    evidence('proof_of_address', 'Business Address', 'Registered address of the business.',
      [type('business_address', 'Business address', [address])]),
  ]
  if (country === 'DE') return [text('business_name', 'Business Name'),
    text('business_registration_number', 'Business Registration Number'),
    // Twilio states the values only in the description; the server makes them the choice and drops that sentence.
    choice('business_entity_type', 'Business Entity Type', '', ['SOLE_TRADER', 'PARTNERSHIP', 'COMPANY']),
    text('business_tax_id', 'Business Tax ID', 'Steuernummer or USt-IdNr. exactly as printed on the official evidence.'),
    text('email', 'Contact Email', '', 'email'),
    evidence('business_registration_info', 'German Business Evidence', 'Commercial-register excerpt, trade licence or tax notification.',
      [type('commercial_register', 'Commercial register excerpt'), type('trade_licence', 'Trade licence'),
        type('tax_notification', 'Tax notification')]),
    evidence('proof_of_address', 'German Address', 'The German address must match the official business evidence. No PO boxes.',
      [type('business_address', 'Business address', [address])]),
  ]
  return []
}

const countryNames = { GB: 'United Kingdom', CZ: 'Czechia', DE: 'Germany', FR: 'France', US: 'United States',
  AT: 'Austria', NL: 'Netherlands', SE: 'Sweden', SK: 'Slovakia' }

export const eligibility = (business, applications, numberType = 'mobile') => Object.keys(countryNames).map((country) => {
  const matches = applications.filter((row) => row.businessId === business?.id && row.country === country
    && row.numberType === numberType && row.status !== 'cancelled')
  const application = matches.find((row) => row.status === 'approved') ?? matches[0]
  let state = country === 'FR' ? 'unknown' : country === 'US' ? 'unavailable' : 'application'
  let reason = country === 'DE' ? 'German mobile numbers require a German address and matching German business evidence.'
    : country === 'FR' ? 'Current requirements have not been verified for this sample. Number creation is unavailable.'
      : country === 'US' ? 'No SMS-capable mobile-number inventory in this sample. Local numbers are not substituted.'
        : 'A business registered outside this country may apply. We will check for an existing approval for the chosen business.'
  if (application) {
    state = application.status === 'approved' ? 'ready' : ['pending', 'reviewing'].includes(application.status)
      ? 'pending' : application.status === 'draft' ? 'application' : 'action'
    reason = state === 'ready' ? 'A matching approved business application is available for this country.'
      : state === 'pending' ? 'An application already exists and is awaiting review.' : 'Continue the existing application.'
  }
  return { country, name: countryNames[country],
    state, reason, numberType, addressPolicy: ['AT', 'DE'].includes(country) ? 'domestic' : 'worldwide',
    source: 'https://www.twilio.com/en-us/guidelines/' + country.toLowerCase() + '/regulatory',
    checkedAt: '2026-10-08T10:00:00.000Z', applicationId: application?.id ?? null, requirements: requirements(country, numberType) }
})
