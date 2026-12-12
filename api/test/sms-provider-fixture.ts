import { randomUUID } from 'node:crypto'
import type { SmsProviderContext } from '@nessie/team-admin'

/** Official wire shapes behind the real services. Fixed-host injected transport cannot reach Twilio. */
export const smsProviderFixture = () => {
  const sid = (prefix: string) => prefix + randomUUID().replaceAll('-', '')
  const accountSid = sid('AC'), regulationSid = sid('RN'), czRegulationSid = sid('RN'), bundleSid = sid('BU')
  const czNationalRegulationSid = sid('RN')
  const requests: { path: string; method: string }[] = []
  const controls = { loseNext: null as string | null, compliant: true, localRentalTypes: ['local', 'national'] }
  const requirements = { end_user: [{ fields: ['business_name'], detailed_fields: [{
    machine_name: 'business_name', friendly_name: 'Business name', description: 'Registered legal business name',
  }] }], supporting_document: [[{ name: 'Business address', type: 'document', requirement_name: 'address',
    description: 'Accepted legal address evidence', accepted_documents: [{ name: 'Address validation', type: 'address',
      url: 'https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents',
      fields: ['address_sids'], detailed_fields: [{ machine_name: 'address_sids', friendly_name: 'Legal address',
        description: 'Select the registered business address' }] }] }]] }
  const endUsers = new Map<string, Record<string, unknown>>(), documents = new Map<string, Record<string, unknown>>()
  const bundles = new Map<string, Record<string, unknown>>(), addresses = new Map<string, Record<string, unknown>>()
  const assignments: Record<string, unknown>[] = [], evaluations: Record<string, unknown>[] = []
  const services = new Map<string, Record<string, unknown>>(), numbers = new Map<string, Record<string, unknown>>()
  const memberships: Record<string, unknown>[] = []
  bundles.set(bundleSid, { sid: bundleSid, account_sid: accountSid, regulation_sid: regulationSid,
    status: 'twilio-approved', valid_until: null, friendly_name: 'Existing legal approval', email: 'legal@example.test',
    status_callback: 'https://sms-api.example.test/api/comms/webhooks/sms/regulatory' })
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
  const page = (rows: unknown[]) => json({ results: rows, meta: { next_page_url: null } })
  const respond = (resource: string, data: unknown) => {
    if (controls.loseNext === resource) { controls.loseNext = null; throw new Error('Injected response loss') }
    return json(data)
  }
  const seedNumber = (numberSid: string, number: string, url: string) => numbers.set(numberSid, {
    sid: numberSid, account_sid: accountSid, phone_number: number, friendly_name: 'Existing number',
    sms_url: url, sms_method: 'POST', capabilities: { sms: true },
  })
  const provider: SmsProviderContext = { config: { accountSid, apiKeySid: 'SK' + 'a'.repeat(32),
    apiKeySecret: 'isolated-sms-provider-fixture', webhookAuthToken: 'isolated-sms-signature-fixture' },
  fetchImpl: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname, method = init?.method ?? 'GET'
    if (!['api.twilio.com', 'numbers.twilio.com', 'numbers-upload.twilio.com', 'messaging.twilio.com',
      'pricing.twilio.com'].includes(url.hostname)) throw new Error('Unexpected fixture provider host')
    requests.push({ path, method })
    const form = init?.body instanceof FormData ? init.body : new URLSearchParams(String(init?.body ?? ''))
    const value = (key: string): string => String(form.get(key) ?? '')
    const attrs = () => JSON.parse(value('Attributes') || '{}') as Record<string, unknown>
    if (path.includes('/Messages/')) return json({ sid: path.split('/').at(-1)?.replace('.json', ''),
      account_sid: accountSid, from: '+447700900999', to: '+447700900123', direction: 'inbound',
      status: 'received', error_code: null,
      date_created: new Date(Date.now() - 5000).toUTCString() })
    const subresources = (country: string) => {
      const base = `/2010-04-01/Accounts/${accountSid}/AvailablePhoneNumbers/${country}`
      return { mobile: `${base}/Mobile.json`, ...(country === 'CZ' ? { local: `${base}/Local.json` } : {}) }
    }
    if (path.endsWith('/AvailablePhoneNumbers.json')) return json({ countries: ['GB', 'CZ'].map((country) => ({
      country: country === 'GB' ? 'United Kingdom' : 'Czech Republic', country_code: country,
      subresource_uris: subresources(country),
    })), uri: path })
    if (path.endsWith('/AvailablePhoneNumbers/CZ.json')) return json({ country_code: 'CZ', subresource_uris: subresources('CZ') })
    if (path.endsWith('/AvailablePhoneNumbers/CZ/Local.json')) return json({ available_phone_numbers: [{
      phone_number: '+420910000123', iso_country: 'CZ', address_requirements: 'none', capabilities: { sms: false, voice: true },
    }] })
    if (path === '/v1/PhoneNumbers/Countries/CZ') return json({ iso_country: 'CZ',
      phone_number_prices: controls.localRentalTypes.map(number_type => ({ number_type, current_price: '3.00' })) })
    if (/AvailablePhoneNumbers\/(GB|CZ)\/Mobile.json$/.test(path)) {
      const country = path.includes('/CZ/') ? 'CZ' : 'GB'
      return json({ available_phone_numbers: [{ phone_number: country === 'GB' ? '+447700900124' : '+420790000123',
        iso_country: country, address_requirements: 'any', capabilities: { sms: true } }] })
    }
    if (path.endsWith('/Regulations')) {
      const country = url.searchParams.get('IsoCountry')
      if (country === 'CZ' && url.searchParams.get('NumberType') === 'national') return page([{
        sid: czNationalRegulationSid, iso_country: country, number_type: 'national', end_user_type: 'business', requirements,
      }])
      return page([{ sid: country === 'CZ' ? czRegulationSid : regulationSid, iso_country: country,
        number_type: 'mobile', end_user_type: 'business', requirements }])
    }
    if (path.endsWith('/EndUsers')) {
      if (method === 'GET') return page([...endUsers.values()])
      const row = { sid: sid('IT'), account_sid: accountSid, friendly_name: value('FriendlyName'),
        type: 'business', attributes: attrs() }
      endUsers.set(row.sid, row); return respond('end-user', row)
    }
    if (path.endsWith('/SupportingDocuments')) {
      if (method === 'GET') return page([...documents.values()])
      const row = { sid: sid('RD'), account_sid: accountSid, friendly_name: value('FriendlyName'),
        type: value('Type'), attributes: attrs() }
      documents.set(row.sid, row); return respond('document', row)
    }
    if (path.includes('/SupportingDocuments/')) return json(documents.get(path.split('/').at(-1)!))
    if (path.endsWith('/Bundles')) {
      if (method === 'GET') return page([...bundles.values()].filter((row) => !url.searchParams.has('FriendlyName')
        || row.friendly_name === url.searchParams.get('FriendlyName')))
      const row = { sid: sid('BU'), account_sid: accountSid, friendly_name: value('FriendlyName'),
        regulation_sid: value('RegulationSid'), email: value('Email'), status_callback: value('StatusCallback'),
        status: 'draft', valid_until: null }
      bundles.set(row.sid, row); return respond('bundle', row)
    }
    const bundleMatch = path.match(/\/Bundles\/(BU[a-f0-9]{32})(?:\/(.*))?$/)
    if (bundleMatch) {
      const bundle = bundles.get(bundleMatch[1]!)
      if (!bundle) return json({ code: 20404 }, 404)
      if (bundleMatch[2] === 'ItemAssignments') {
        if (method === 'GET') return page(assignments.filter((row) => row.bundle_sid === bundleMatch[1]))
        const row = { sid: sid('BV'), account_sid: accountSid, bundle_sid: bundleMatch[1], object_sid: value('ObjectSid') }
        assignments.push(row); return respond('assignment', row)
      }
      if (bundleMatch[2] === 'Evaluations') {
        if (method === 'GET') return page(evaluations.filter((row) => row.bundle_sid === bundleMatch[1]))
        const row = { sid: sid('EL'), account_sid: accountSid, bundle_sid: bundleMatch[1],
          regulation_sid: bundle.regulation_sid, status: controls.compliant ? 'compliant' : 'noncompliant',
          results: controls.compliant ? [] : [{ passed: false, requirement_name: 'address',
            object_type: 'address', failure_reason: 'Provide accepted evidence for the registered business address.',
            invalid: [{ object_field: 'address_sids', failure_reason: 'Choose the accepted business address.' }] }],
          date_created: new Date().toISOString() }
        evaluations.push(row); return respond('evaluation', row)
      }
      if (method === 'POST') { bundle.status = value('Status'); return respond('submit', bundle) }
      if (method === 'DELETE') {
        // Twilio deletes only draft, rejected and approved bundles; a bundle under review stays.
        if (!['draft', 'twilio-rejected', 'twilio-approved'].includes(String(bundle.status))) {
          return json({ code: 21701 }, 400)
        }
        bundles.delete(bundleMatch[1]!); return new Response(null, { status: 204 })
      }
      return json(bundle)
    }
    if (path.endsWith('/Addresses.json')) {
      if (method === 'GET') return json({ addresses: [...addresses.values()], next_page_uri: null })
      const row = { sid: sid('AD'), account_sid: accountSid, friendly_name: value('FriendlyName'),
        customer_name: value('CustomerName'), street: value('Street'), city: value('City'), region: value('Region'),
        postal_code: value('PostalCode'), iso_country: value('IsoCountry'), validated: false, verified: false }
      addresses.set(row.sid, row); return respond('address', row)
    }
    if (path.includes('/Addresses/')) return json(addresses.get(path.split('/').at(-1)!.replace('.json', '')))
    if (path.endsWith('/IncomingPhoneNumbers.json')) {
      if (method === 'GET') return json({ incoming_phone_numbers: [...numbers.values()], next_page_uri: null })
      const row = { sid: sid('PN'), account_sid: accountSid, phone_number: value('PhoneNumber'),
        friendly_name: value('FriendlyName'), sms_url: value('SmsUrl'), sms_method: 'POST', capabilities: { sms: true } }
      numbers.set(row.sid, row); return respond('acquire', row)
    }
    if (path.includes('/IncomingPhoneNumbers/')) {
      const numberSid = path.split('/').at(-1)!.replace('.json', ''), row = numbers.get(numberSid)
      if (!row) return json({ code: 20404 }, 404)
      if (method === 'DELETE') { numbers.delete(numberSid); return new Response(null, { status: 204 }) }
      if (method === 'POST') { row.sms_url = value('SmsUrl'); row.sms_method = value('SmsMethod') }
      return json(row)
    }
    if (path.endsWith('/Services')) {
      if (method === 'GET') return json({ services: [...services.values()], meta: { next_page_url: null } })
      const row = { sid: sid('MG'), account_sid: accountSid, friendly_name: value('FriendlyName'),
        use_inbound_webhook_on_number: value('UseInboundWebhookOnNumber') === 'true',
        smart_encoding: false, validity_period: 14400 }
      services.set(row.sid, row); return respond('service', row)
    }
    const serviceMatch = path.match(/\/Services\/(MG[a-f0-9]{32})(?:\/PhoneNumbers(?:\/(PN[a-f0-9]{32}))?)?$/)
    if (serviceMatch) {
      const service = services.get(serviceMatch[1]!)
      if (!service) return json({ code: 20404 }, 404)
      if (path.includes('/PhoneNumbers')) {
        if (method === 'POST') {
          const numberSid = value('PhoneNumberSid'), number = numbers.get(numberSid)
          const row = { sid: numberSid, account_sid: accountSid, service_sid: serviceMatch[1],
            phone_number: number?.phone_number }
          memberships.push(row); return respond('membership', row)
        }
        if (!serviceMatch[2]) return json({
          phone_numbers: memberships.filter((row) => row.service_sid === serviceMatch[1]),
          meta: { next_page_url: null } })
        const row = memberships.find((item) => item.service_sid === serviceMatch[1] && item.sid === serviceMatch[2])
        return row ? json(row) : json({ code: 20404 }, 404)
      }
      if (method === 'POST') { service.smart_encoding = value('SmartEncoding') === 'true'
        service.validity_period = Number(value('ValidityPeriod')); service.use_inbound_webhook_on_number = true }
      return json(service)
    }
    return json({ code: 20404 }, 404)
  } }
  return { provider, requests, regulationSid, bundleSid, requirements, controls, seedNumber,
    resources: { endUsers, documents, bundles, assignments, evaluations, services, numbers, addresses } }
}
