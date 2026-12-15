import assert from 'node:assert/strict'
import test from 'node:test'
import { validatePublicHostname, resolveVettedAddresses } from '../src/url-safety.js'

test('stored discovery addresses share the dialer structural rules without contacting a server', () => {
  for (const host of ['localhost', 'service.local', '10.0.0.1', '127.0.0.1', '[::1]',
    'host.docker.internal', '169.254.169.254', '[fd00::1]']) {
    assert.throws(() => validatePublicHostname(host))
  }
  assert.equal(validatePublicHostname('EXAMPLE.COM'), 'example.com')
})

test('public-looking hostnames must still pass real DNS admission at the dial boundary', async () => {
  assert.equal(validatePublicHostname('example.com'), 'example.com')
  await assert.rejects(resolveVettedAddresses('example.com', { resolveHost: async () => ['127.0.0.1'] }))
  assert.deepEqual(await resolveVettedAddresses('example.com', { resolveHost: async () => ['93.184.216.34'] }),
    ['93.184.216.34'])
})
