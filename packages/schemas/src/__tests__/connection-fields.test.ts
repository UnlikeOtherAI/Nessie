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
  assert.match(addressTemplateIssue('https://api.example.com/{subdomain}', [subdomain]) ?? '', /only in the address host/)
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
