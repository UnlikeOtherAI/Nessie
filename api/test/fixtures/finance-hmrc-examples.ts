import type { CountryTaxCalculationRequest } from '@nessie/schemas/finance-country-tax'
import { GbCountryFinanceHandler } from '../../src/services/finance-country/variants/west-islands.js'
import { callback, SandboxError, type SandboxOptions } from '../../src/services/finance-hmrc-vat/sandbox.js'

import { describeDesktop } from './finance-hmrc-desktop.js'

// Exercise the same formatter as the desktop without reading local identifiers.
// Reserved test addresses stay in memory in the offline transport only.
function syntheticDesktop() {
  const fixed = describeDesktop(JSON.stringify({
    manufacturer: 'Fixture', model: 'Example', screens: [{ width: 1280, height: 900, scale: 1, depth: 24 }],
    window: { width: 920, height: 720 },
  }), {
    id: '4f0bbafd-8e74-4c37-a3c3-ee6934cb45f6', family: 'Test OS', osVersion: '1', osUser: 'fixture', version: 'test',
  })
  return {
    ...fixed,
    'Gov-Client-Local-IPs': '192.0.2.1',
    'Gov-Client-Local-IPs-Timestamp': '2026-04-14T16:30:00.000Z',
    'Gov-Client-MAC-Addresses': '02%3A00%3A00%3A00%3A00%3A01',
    'Gov-Client-Timezone': 'UTC+00:00',
  }
}

// Fixed synthetic sales and purchases only. HMRC can return canned historical
// periods outside our tax engine's years. Never reinterpret those as tax years.
export function exampleBoxes(name: string) {
  if (!['payment', 'repayment', 'nil'].includes(name)) throw new SandboxError('Unknown VAT example.')
  const request: CountryTaxCalculationRequest = {
    countryCode: 'GB', entityName: 'Nessie sandbox', entityKind: 'company', taxYear: 2026,
    gbVatScheme: 'standard', vatRegistered: true, isSme: true, priorLossesBroughtForward: 0, employees: [],
    periodStart: '2026-01-01', periodEnd: '2026-03-31',
    invoices: name === 'nil' ? [] : [{
      id: 'i1', number: 'I1', date: '2026-01-09', customerName: 'Test customer', customerCountry: 'GB',
      netAmount: 1200.50, vatRatePercent: 20, vatTreatment: 'domestic_standard',
    }],
    receipts: name === 'nil' ? [] : [{
      id: 'p1', number: 'P1', date: '2026-02-16', supplierName: 'Test supplier', supplierCountry: 'GB',
      category: 'operating_expense', netAmount: name === 'payment' ? 400.25 : 1600.75,
      vatRatePercent: 20, vatDeductiblePercent: 100, reverseCharge: false,
    }],
  }
  return new GbCountryFinanceHandler().calculateVat(request).boxes
}

export function demoOptions(): SandboxOptions {
  return {
    clientId: 'offline', clientSecret: 'offline', testVrn: '000000000',
    authorise: async url => {
      const result = new URL(callback)
      result.searchParams.set('code', 'offline')
      result.searchParams.set('state', url.searchParams.get('state')!)
      return result
    },
    deviceHeaders: syntheticDesktop,
    transport: async (url, init) => {
      const path = new URL(url).pathname
      if (path === '/oauth/token') {
        return Response.json({ token_type: 'bearer', access_token: 'offline', scope: 'read:vat write:vat' })
      }
      if (path === '/test/fraud-prevention-headers/validate') {
        const supplied = new Headers(init.headers)
        const complete = Object.keys(syntheticDesktop()).every(header => supplied.get(header))
        return Response.json({ code: complete ? 'VALID_HEADERS' : 'INVALID_HEADERS' })
      }
      if (path.endsWith('/obligations')) {
        return Response.json({ obligations: [
          { start: '2025-10-01', end: '2025-12-31', due: '2026-02-07', status: 'F', periodKey: '25A4' },
          { start: '2026-01-01', end: '2026-03-31', due: '2026-05-07', status: 'O', periodKey: '#001' },
        ] })
      }
      if (path.endsWith('/returns') && init.method === 'POST') {
        return Response.json({ processingDate: '2026-04-14T16:30:00.000+0000', formBundleNumber: '000000000000' },
          { status: 201 })
      }
      throw new Error('Unexpected demo request')
    },
  }
}
