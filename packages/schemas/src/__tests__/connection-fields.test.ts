import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addressTemplateIssue,
  ConnectionFieldSchema,
  ConnectionFieldsSchema,
  fillAddressTemplate,
  ODOO_CONNECTION_FIELDS,
  parseConnectionFieldValues,
  type ConnectionField,
} from '../index.js'

const subdomain: ConnectionField = {
  key: 'subdomain', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'yourcompany',
  required: true,
}

test('a field outside the closed vocabulary, or with a loose pattern or bad example, is refused', () => {
  assert.equal(ConnectionFieldSchema.safeParse(subdomain).success, true)
  for (const field of [
    { ...subdomain, kind: 'region' },
    { ...subdomain, kind: 'url_path' },
    { ...subdomain, pattern: '[a-z]+' },
    { ...subdomain, pattern: '^([a-z$' },
    { ...subdomain, example: 'your.company' },
    { ...subdomain, key: 'apiKey' },
    { ...subdomain, key: 'Sub-domain' },
    { ...subdomain, label: 'Your subdomain' },
  ]) assert.equal(ConnectionFieldSchema.safeParse(field).success, false, JSON.stringify(field))
  assert.equal(ConnectionFieldsSchema.safeParse([subdomain, subdomain]).success, false)
})

test('values are normalised by kind, matched to their pattern, and undeclared keys refused', () => {
  assert.deepEqual(parseConnectionFieldValues([subdomain], { subdomain: '  Acme ' }), {
    success: true, values: { subdomain: 'acme' },
  })
  assert.deepEqual(parseConnectionFieldValues([subdomain], {}), {
    success: false, issues: [{ key: 'subdomain', code: 'required' }],
  })
  for (const value of ['acme.evil', 'acme/x', 'a b', 'acme@x', '-acme', 'https://acme']) {
    assert.deepEqual(parseConnectionFieldValues([subdomain], { subdomain: value }), {
      success: false, issues: [{ key: 'subdomain', code: 'invalid' }],
    }, value)
  }
  assert.deepEqual(parseConnectionFieldValues([subdomain], { subdomain: 'acme', host: 'evil.example' }), {
    success: false, issues: [{ key: 'host', code: 'unknown' }],
  })
  assert.deepEqual(parseConnectionFieldValues(ODOO_CONNECTION_FIELDS,
    { baseUrl: 'https://ODOO.example.com:8443/', database: ' DemoDB ' }),
  { success: true, values: { baseUrl: 'https://odoo.example.com:8443', database: 'DemoDB' } })
})

test('an address template names only declared address fields, each where its kind belongs', () => {
  assert.equal(addressTemplateIssue('https://{subdomain}.freshdesk.com/api/v2', [subdomain]), null)
  assert.equal(addressTemplateIssue('{baseUrl}', ODOO_CONNECTION_FIELDS), null)
  assert.match(addressTemplateIssue('https://{tenant}.freshdesk.com/api/v2', [subdomain]) ?? '', /not a declared/)
  assert.match(addressTemplateIssue('https://api.example.com/{subdomain}', [subdomain]) ?? '', /stands where/)
  assert.match(addressTemplateIssue('https://{subdomain}/api', [subdomain]) ?? '', /stands where/)
  assert.match(addressTemplateIssue('https://x{subdomain}.example.com', [subdomain]) ?? '', /stands where/)
  assert.match(addressTemplateIssue('https://{database}.example.com', ODOO_CONNECTION_FIELDS) ?? '',
    /cannot be part of an address/)
  assert.match(addressTemplateIssue('http://{subdomain}.example.com', [subdomain]) ?? '', /HTTPS address/)
})

test('filling a template never lets a value move the host or the path', () => {
  const template = 'https://{subdomain}.freshdesk.com/api/v2'
  assert.equal(fillAddressTemplate(template, [subdomain], { subdomain: 'acme' }), 'https://acme.freshdesk.com/api/v2')
  for (const value of ['evil.com#', 'evil.com/', 'evil.com?', 'a.evil', 'evil.com@x', 'ACME', '']) {
    assert.equal(fillAddressTemplate(template, [subdomain], { subdomain: value }), null, value)
  }
  assert.equal(fillAddressTemplate(template, [subdomain], {}), null)
  assert.equal(fillAddressTemplate('{baseUrl}', ODOO_CONNECTION_FIELDS, { baseUrl: 'https://odoo.example.com' }),
    'https://odoo.example.com')
  assert.equal(fillAddressTemplate('{baseUrl}', ODOO_CONNECTION_FIELDS, { baseUrl: 'https://odoo.example.com/x' }), null)
})

// ─── A sign-in name, and an account id as one path segment ──────────────────

const companyId: ConnectionField = {
  key: 'companyId', kind: 'company_id', pattern: '^[0-9]{1,20}$', example: '9130355377388236', required: true,
}
const userName: ConnectionField = {
  key: 'userName', kind: 'username', pattern: '^[^\\s:]{1,60}$', example: 'shop-admin', required: true,
}

test('a company id stands only as one whole path segment, and a user name nowhere in an address', () => {
  const base = 'https://quickbooks.api.intuit.com/v3/company/{companyId}'
  assert.equal(addressTemplateIssue(base, [companyId]), null)
  assert.equal(addressTemplateIssue('https://{subdomain}.example.com/v1/{companyId}/api', [subdomain, companyId]), null)
  assert.match(addressTemplateIssue('https://{companyId}.example.com/v3', [companyId]) ?? '', /stands where/)
  assert.match(addressTemplateIssue('https://api.example.com/v3/x{companyId}', [companyId]) ?? '', /whole segment/)
  assert.match(addressTemplateIssue('https://api.example.com/v3/{companyId}.json', [companyId]) ?? '', /whole segment/)
  assert.match(addressTemplateIssue('https://api.example.com/{userName}', [userName]) ?? '', /cannot be part/)
  assert.match(addressTemplateIssue(base, [{ ...companyId, required: false }]) ?? '', /required field/)
})

test('filling a company id never lets the value leave its segment', () => {
  const base = 'https://quickbooks.api.intuit.com/v3/company/{companyId}'
  assert.equal(fillAddressTemplate(base, [companyId], { companyId: '123145' }),
    'https://quickbooks.api.intuit.com/v3/company/123145')
  for (const value of ['../123', '123/../../x', '123?x=1', '123#x', '%2e%2e', '12 3', '', 'abc']) {
    assert.equal(fillAddressTemplate(base, [companyId], { companyId: value }), null, value)
  }
  assert.deepEqual(parseConnectionFieldValues([companyId], { companyId: ' 123145 ' }),
    { success: true, values: { companyId: '123145' } })
})

test('a user name keeps its case and refuses a colon or a control character', () => {
  assert.deepEqual(parseConnectionFieldValues([userName], { userName: ' Shop-Admin ' }),
    { success: true, values: { userName: 'Shop-Admin' } })
  const loose = { ...userName, pattern: '^.{1,200}$' }
  assert.deepEqual(parseConnectionFieldValues([loose], { userName: ' Jana Nováková ' }),
    { success: true, values: { userName: 'Jana Nováková' } })
  for (const value of ['jana:secret', 'jana\u0000', 'line\nbreak']) {
    assert.deepEqual(parseConnectionFieldValues([loose], { userName: value }),
      { success: false, issues: [{ key: 'userName', code: 'invalid' }] }, value)
  }
})

test('account, phone number and manager account ids: where each may stand, and how a value is written', () => {
  const accountSid: ConnectionField = { key: 'accountSid', kind: 'account_id', pattern: '^AC[0-9a-fA-F]{32}$',
    example: 'AC0123456789abcdef0123456789abcdef', required: true }
  const phoneNumberId: ConnectionField = { key: 'phoneNumberId', kind: 'phone_number_id', pattern: '^[0-9]{5,20}$',
    example: '106540352242922', required: true }
  const manager: ConnectionField = { key: 'loginCustomerId', kind: 'manager_account_id', pattern: '^[0-9]{10}$',
    example: '1234567890', required: false }
  assert.equal(addressTemplateIssue('https://api.twilio.com/2010-04-01/Accounts/{accountSid}', [accountSid]), null)
  assert.equal(addressTemplateIssue('https://graph.facebook.com/v27.0/{phoneNumberId}', [phoneNumberId]), null)
  assert.match(addressTemplateIssue('https://{accountSid}.twilio.com', [accountSid]) ?? '', /stands where/)
  const requiredManager = { ...manager, required: true }
  assert.match(addressTemplateIssue('https://ads.example.com/{loginCustomerId}', [requiredManager]) ?? '',
    /cannot be part of an address/)
  assert.deepEqual(parseConnectionFieldValues([manager], { loginCustomerId: '123-456 7890' }),
    { success: true, values: { loginCustomerId: '1234567890' } })
  assert.deepEqual(parseConnectionFieldValues([manager], {}), { success: true, values: {} })
  for (const [field, value] of [[accountSid, 'AC0123:abc'], [phoneNumberId, '1065/4035'],
    [manager, '123\r\nX-Evil: 1']] as const) {
    assert.deepEqual(parseConnectionFieldValues([field], { [field.key]: value }),
      { success: false, issues: [{ key: field.key, code: 'invalid' }] }, value)
  }
})
