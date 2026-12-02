import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkCustomDomainDns, customHostname } from '../src/services/team-custom-domain-dns.js'

const host = 'workspace.customer.com'
const target = 'studio.nessie.works'
const proof = 'nessie-domain=example'
const dns = {
  resolveTxt: async () => [['nessie-domain=', 'example']],
  resolveCname: async () => [target.toUpperCase() + '.'],
  resolve4: async () => ['192.0.2.1'],
  resolve6: async () => [],
}

test('accepts customer domains and subdomains while reserving all product names', () => {
  for (const valid of ['CUSTOMER.COM.', host]) assert.equal(customHostname(valid, 'nessie.works'), valid.toLowerCase().replace(/\.$/, ''))
  for (const invalid of ['*.customer.com', 'a/../b.com', 'api.nessie.works', 'nessie.works',
    '127.0.0.1', 'local', 'https://domain.com', 'co.uk', 'customer.com:443', 'customer.com@other.com']) {
    assert.equal(customHostname(invalid, 'nessie.works'), null, invalid)
  }
})

test('requires the exact TXT and a matching destination independently', async () => {
  assert.deepEqual(await checkCustomDomainDns(host, target, proof, dns), { ownership: true, routing: true })
  const wrong = { ...dns, resolveTxt: async () => [['wrong']], resolveCname: async () => ['wrong.com'] }
  assert.deepEqual(await checkCustomDomainDns(host, target, proof, wrong), { ownership: false, routing: false })
})

test('accepts a flattened apex and rejects mixed edge and foreign addresses', async () => {
  const flattened = { ...dns, resolveCname: async () => [] }
  assert.deepEqual(await checkCustomDomainDns(host, target, proof, flattened), { ownership: true, routing: true })
  const mixed = { ...flattened, resolve6: async (name: string) => name === host ? ['2001:db8::1'] : [] }
  assert.equal((await checkCustomDomainDns(host, target, proof, mixed)).routing, false)
})

test('reports a resolver outage separately from a missing record', async () => {
  const fail = (code: string) => async (): Promise<string[][]> => { throw Object.assign(new Error(code), { code }) }
  assert.equal((await checkCustomDomainDns(host, target, proof, { ...dns, resolveTxt: fail('ENODATA') })).ownership, false)
  await assert.rejects(checkCustomDomainDns(host, target, proof, { ...dns, resolveTxt: fail('ETIMEOUT') }))
})
