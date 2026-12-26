import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { Readable } from 'node:stream'

import {
  attachmentDisposition,
  normalizeMimeType,
} from '../src/files/download.js'
import {
  isStrippableImageMime,
  prepareImageUpload,
} from '../src/files/strip-image-metadata.js'
import {
  decryptWithKey,
  decryptWithKeyRing,
  deriveSecretKey,
  encryptWithKey,
  encryptWithKeyRing,
} from '../src/secret-crypto.js'
import {
  assertSafeUrl,
  resolveVettedAddresses,
  safeFetch,
  UrlSafetyError,
  validatePublicHostname,
} from '../src/url-safety.js'

test('url-safety blocks uncompressed IPv6, transitional/NAT64 ranges, zone IDs, and trailing dots', async () => {
  const blockedHosts = [
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:0:0:0',
    '::0001',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0:0:0:0:0:ffff:169.254.169.254',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:0:127.0.0.1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::1',
    '::7f00:1',
    '2002:7f00:1::1',
    '2001:0::1',
    '2001:2::1',
    '100::1',
    'fec0::1',
    'ff02::1',
    'fe80::1%eth0',
    'localhost.',
    'metadata.google.internal.',
    'host.docker.internal.',
    'printer.local.',
  ]
  for (const host of blockedHosts) {
    assert.throws(() => validatePublicHostname(host), UrlSafetyError, `expected blocked host: ${host}`)
    await assert.rejects(() => resolveVettedAddresses(host), UrlSafetyError, `expected rejected host: ${host}`)
  }

  // Public IPv6 and hostnames remain allowed.
  assert.equal(validatePublicHostname('2606:4700:4700::1111'), '2606:4700:4700::1111')
  assert.deepEqual(await resolveVettedAddresses('2606:4700:4700::1111'), ['2606:4700:4700::1111'])
  await assert.rejects(
    () => assertSafeUrl('https://public.example/', {
      resolveHost: async () => ['64:ff9b::169.254.169.254'],
    }),
    UrlSafetyError,
  )
  await assert.rejects(
    () => safeFetch('https://public.example/start', undefined, {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () => new Response(null, {
        status: 302,
        headers: { location: 'https://[64:ff9b::169.254.169.254]/latest/meta-data/' },
      }),
    }),
    UrlSafetyError,
  )
})

test('secret-crypto rejects truncated AES-GCM auth tags and malformed IV lengths', () => {
  const key = deriveSecretKey('synthetic-root-key-value')
  const sealed = encryptWithKey(key, 'secret-payload')
  assert.equal(decryptWithKey(key, sealed), 'secret-payload')
  assert.throws(
    () => decryptWithKey(key, { ...sealed, authTag: sealed.authTag.slice(0, 8) }),
    /invalid authTag length/,
  )
  assert.throws(
    () => decryptWithKey(key, { ...sealed, iv: sealed.iv.slice(0, 16) }),
    /invalid iv length/,
  )

  const ring = { activeVersion: 'v1', keys: { v1: 'ring-root-secret' } }
  const wrapped = encryptWithKeyRing(ring, 'mcp.oauth', 'token-value')
  assert.equal(decryptWithKeyRing(ring, 'mcp.oauth', wrapped).plaintext, 'token-value')
  assert.throws(
    () => decryptWithKeyRing(ring, 'mcp.oauth', {
      ...wrapped,
      authTag: crypto.randomBytes(4).toString('hex'),
    }),
    /invalid authTag length/,
  )
})

test('attachmentDisposition and isStrippableImageMime canonicalize MIME case and parameters', () => {
  assert.equal(normalizeMimeType('image/SVG+xml; charset=utf-8'), 'image/svg+xml')
  assert.equal(normalizeMimeType('image/JPEG; charset=binary'), 'image/jpeg')
  assert.equal(normalizeMimeType('not a mime'), 'application/octet-stream')
  assert.equal(attachmentDisposition('image/SVG+xml'), 'attachment')
  assert.equal(attachmentDisposition('image/svg+xml; charset=utf-8'), 'attachment')
  assert.equal(attachmentDisposition('image/PNG'), 'inline')
  assert.equal(attachmentDisposition('application/pdf; version=1.7'), 'inline')
  assert.equal(isStrippableImageMime('image/JPEG; charset=binary'), true)
  assert.equal(isStrippableImageMime('image/svg+xml'), false)
})

test('prepareImageUpload skips non-raster formats disguised as image/png', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40000" height="40000"></svg>')
  const prepared = await prepareImageUpload(Readable.from([svg]))
  assert.equal(prepared.width, null)
  assert.equal(prepared.height, null)
})
