import assert from 'node:assert/strict'
import test from 'node:test'

import { companiesHouseApiKey } from '../src/companies-house-key.js'
import { GbCompaniesHouseRegisterAdapter } from '../src/finance-register-adapters.js'

const KEY_NAME = 'NESSIE_COMPANIES_HOUSE_API_KEY'

test('the key has one name, and an empty value is no key', () => {
  assert.equal(companiesHouseApiKey({ [KEY_NAME]: ' sample-key ' }), 'sample-key')
  assert.equal(companiesHouseApiKey({ [KEY_NAME]: '  ' }), null)
  assert.equal(companiesHouseApiKey({ COMPANIES_HOUSE_API_KEY: 'sample-key' }), null)
})

test('an automatic register check signs in with the key the deployment sets', async () => {
  const previous = process.env[KEY_NAME]
  process.env[KEY_NAME] = 'sample-key'
  try {
    let authorization: string | undefined
    const snapshot = await new GbCompaniesHouseRegisterAdapter().fetchSnapshot('01234567', {
      fetchFn: async (_url, init) => {
        authorization = (init?.headers as Record<string, string> | undefined)?.Authorization
        return new Response(JSON.stringify({ company_name: 'EXAMPLE TRADING LTD', company_status: 'active' }),
          { headers: { 'content-type': 'application/json' }, status: 200 })
      },
    })
    assert.equal(snapshot.legalName, 'EXAMPLE TRADING LTD')
    assert.equal(authorization, `Basic ${Buffer.from('sample-key:').toString('base64')}`)
  } finally {
    if (previous === undefined) delete process.env[KEY_NAME]
    else process.env[KEY_NAME] = previous
  }
})
