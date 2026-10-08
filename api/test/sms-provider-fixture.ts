import { randomUUID } from 'node:crypto'
import type { SmsProviderContext } from '@nessie/team-admin'

/** Injected official wire shapes only. No request can escape to Twilio. */
export const smsProviderFixture = () => {
  const accountSid = 'AC' + randomUUID().replaceAll('-', '')
  const regulationSid = 'RN' + randomUUID().replaceAll('-', '')
  const bundleSid = 'BU' + randomUUID().replaceAll('-', '')
  const requests: { path: string; method: string }[] = []
  const requirements = { end_user: [{ fields: ['business_name'], detailed_fields: [{
    machine_name: 'business_name', friendly_name: 'Business name', description: 'Registered legal business name',
  }] }], supporting_document: [[{ name: 'Business address', type: 'document', requirement_name: 'address',
    description: 'Accepted legal address evidence', accepted_documents: [{ name: 'Address validation', type: 'address',
      url: 'https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents',
      fields: ['address_sids'], detailed_fields: [{ machine_name: 'address_sids', friendly_name: 'Legal address',
        description: 'Select the registered business address' }] }] }]] }
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
  const provider: SmsProviderContext = { config: { accountSid, apiKeySid: 'SK' + 'a'.repeat(32),
    apiKeySecret: 'isolated-sms-provider-fixture', webhookAuthToken: 'isolated-sms-signature-fixture' },
  fetchImpl: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname, method = init?.method ?? 'GET'
    if (!['api.twilio.com', 'numbers.twilio.com', 'numbers-upload.twilio.com', 'messaging.twilio.com',
      'pricing.twilio.com'].includes(url.hostname)) throw new Error('Unexpected fixture provider host')
    requests.push({ path, method })
    if (path.includes('/Messages/')) return json({ sid: path.split('/').at(-1)?.replace('.json', ''),
      account_sid: accountSid, from: '+447700900999', to: '+447700900123', direction: 'inbound',
      date_created: new Date(Date.now() - 5000).toUTCString() })
    if (path.endsWith('/AvailablePhoneNumbers.json')) return json({ countries: [{ country: 'United Kingdom',
      country_code: 'GB', subresource_uris: { mobile: `/2010-04-01/Accounts/${accountSid}/AvailablePhoneNumbers/GB/Mobile.json` },
    }], next_page_uri: null })
    if (path.endsWith('/AvailablePhoneNumbers/GB/Mobile.json')) return json({ available_phone_numbers: [{
      phone_number: '+447700900123', iso_country: 'GB', address_requirements: 'none', capabilities: { sms: true },
    }] })
    if (path.endsWith('/Regulations')) return json({ results: [{ sid: regulationSid, iso_country: 'GB',
      number_type: 'mobile', end_user_type: 'business', requirements }], meta: { next_page_url: null } })
    if (path.endsWith(`/Bundles/${bundleSid}`)) return json({ sid: bundleSid, account_sid: accountSid,
      regulation_sid: regulationSid, status: 'twilio-approved', valid_until: null })
    if (path.endsWith('/PhoneNumbers/Countries/GB')) return json({ iso_country: 'GB', price_unit: 'EUR',
      phone_number_prices: [{ number_type: 'mobile', current_price: '4.123456789' }] })
    if (path.endsWith('/Messaging/Countries/GB')) return json({ iso_country: 'GB', price_unit: 'EUR',
      inbound_sms_prices: [{ number_type: 'mobile', current_price: '0.000001' }], outbound_sms_prices: [{
        carrier: 'Fixture carrier', mcc: '234', mnc: '01', prices: [{ number_type: 'mobile', current_price: '0.000001' }],
      }] })
    return json({ code: 20404 }, 404)
  } }
  return { provider, requests, regulationSid, bundleSid, requirements }
}
