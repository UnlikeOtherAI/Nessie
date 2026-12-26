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
import { stripImageContainerMetadata } from '../src/files/strip-image-container-metadata.js'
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

  // Public IPv6, public IPv4 outside exact IANA /24 special prefixes, and hostnames remain allowed.
  assert.equal(validatePublicHostname('2606:4700:4700::1111'), '2606:4700:4700::1111')
  assert.deepEqual(await resolveVettedAddresses('2606:4700:4700::1111'), ['2606:4700:4700::1111'])
  for (const allowedIpv4 of ['192.0.1.1', '192.0.3.1', '198.51.101.1', '203.0.114.1']) {
    assert.equal(validatePublicHostname(allowedIpv4), allowedIpv4)
  }
  for (const blockedIpv4 of ['192.0.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1']) {
    assert.throws(() => validatePublicHostname(blockedIpv4), UrlSafetyError, `expected blocked IPv4: ${blockedIpv4}`)
  }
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

test('stripImageContainerMetadata removes JPEG APP1/COM, PNG eXIf/tEXt, and WebP EXIF/XMP without decoding pixels', () => {
  // JPEG with APP1 (EXIF) + APP2 (ICC) + COM + SOS + EOI
  const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x0a, ...Buffer.from('Exif\0\0GPS', 'latin1').subarray(0, 8)])
  const app2 = Buffer.from([0xff, 0xe2, 0x00, 0x06, 0x49, 0x43, 0x43, 0x00])
  const com = Buffer.from([0xff, 0xfe, 0x00, 0x05, 0x61, 0x62, 0x63])
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0xaa, 0xbb, 0xff, 0xd9])
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, app2, com, sos])
  const strippedJpeg = stripImageContainerMetadata(jpeg)
  assert.ok(strippedJpeg)
  assert.equal(strippedJpeg.includes(Buffer.from('Exif')), false)
  assert.equal(strippedJpeg.includes(Buffer.from('abc')), false)
  assert.equal(strippedJpeg.includes(Buffer.from('ICC')), true)
  assert.equal(strippedJpeg.subarray(strippedJpeg.length - 2).equals(Buffer.from([0xff, 0xd9])), true)

  // PNG with IHDR + eXIf + tEXt + IEND
  const pngChunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'ascii')
    data.copy(out, 8)
    return out
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13)),
    pngChunk('eXIf', Buffer.from('GPS_FIX')),
    pngChunk('tEXt', Buffer.from('Comment\0secret')),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  const strippedPng = stripImageContainerMetadata(png)
  assert.ok(strippedPng)
  assert.equal(strippedPng.includes(Buffer.from('GPS_FIX')), false)
  assert.equal(strippedPng.includes(Buffer.from('secret')), false)
  assert.equal(strippedPng.includes(Buffer.from('IHDR')), true)
  assert.equal(strippedPng.includes(Buffer.from('IEND')), true)

  // WebP with VP8X (EXIF+XMP bits set) + EXIF + XMP  + VP8L
  const webpChunk = (fourCC: string, data: Buffer) => {
    const pad = data.length & 1
    const out = Buffer.alloc(8 + data.length + pad)
    out.write(fourCC, 0, 'ascii')
    out.writeUInt32LE(data.length, 4)
    data.copy(out, 8)
    return out
  }
  const vp8x = Buffer.alloc(10)
  vp8x[0] = 0x2c // ICC (0x20) | EXIF (0x08) | XMP (0x04)
  const webpBody = Buffer.concat([
    webpChunk('VP8X', vp8x),
    webpChunk('EXIF', Buffer.from('GPS_WEBP')),
    webpChunk('XMP ', Buffer.from('<xmp>loc</xmp>')),
    webpChunk('VP8L', Buffer.from([0x2f, 0x00, 0x00, 0x00])),
  ])
  const riff = Buffer.alloc(12)
  riff.write('RIFF', 0, 'ascii')
  riff.writeUInt32LE(4 + webpBody.length, 4)
  riff.write('WEBP', 8, 'ascii')
  const strippedWebp = stripImageContainerMetadata(Buffer.concat([riff, webpBody]))
  assert.ok(strippedWebp)
  assert.equal(strippedWebp.includes(Buffer.from('GPS_WEBP')), false)
  assert.equal(strippedWebp.includes(Buffer.from('<xmp>')), false)
  assert.equal(strippedWebp.includes(Buffer.from('VP8L')), true)
  // VP8X byte 0 retains ICC (0x20) while EXIF (0x08) and XMP (0x04) are cleared.
  assert.equal(strippedWebp[20], 0x20)
  assert.equal(strippedWebp.readUInt32LE(4), strippedWebp.length - 8)
})
