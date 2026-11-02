import assert from 'node:assert/strict'
import test from 'node:test'

import {
  signaturePublicObjectUrl,
  unreadableSignaturePublicImages,
  type PublicImageProbe,
} from '../src/email-signature-public-check.js'

const BASE = 'https://assets.nessie.test/nessie/'
const KEY = 'public/email-signature/org-1/logo.png'

const check = (probe: PublicImageProbe, sizeBytes = 5910) =>
  unreadableSignaturePublicImages(probe, { publicAssetUrl: BASE, images: [{ publicKey: KEY, sizeBytes }] })

test('the public URL is the base without its trailing slash, then the key', () => {
  assert.equal(signaturePublicObjectUrl(BASE, KEY), 'https://assets.nessie.test/nessie/public/email-signature/org-1/logo.png')
})

test('a copy a stranger reads back exactly is readable', async () => {
  const seen: string[] = []
  assert.deepEqual(await check(async (url) => {
    seen.push(url)
    return { status: 200, contentType: 'image/png', bytes: 5910 }
  }), [])
  assert.deepEqual(seen, [signaturePublicObjectUrl(BASE, KEY)])
})

test('every way a provider can refuse the anonymous read counts as unreadable', async () => {
  // Block Public Access or a missing bucket policy: S3 and MinIO answer 403 with XML.
  assert.deepEqual(await check(async () => ({ status: 403, contentType: 'application/xml', bytes: 243 })), [KEY])
  // The prefix is not served at this base at all.
  assert.deepEqual(await check(async () => ({ status: 404, contentType: 'text/html', bytes: 0 })), [KEY])
  // A 200 that is not the picture: a CDN error page, a login wall.
  assert.deepEqual(await check(async () => ({ status: 200, contentType: 'text/html', bytes: 5910 })), [KEY])
  // A 200 image of the wrong size: a stale or truncated object.
  assert.deepEqual(await check(async () => ({ status: 200, contentType: 'image/png', bytes: 12 })), [KEY])
  // The address does not resolve or refuses the connection.
  assert.deepEqual(await check(async () => { throw new Error('ENOTFOUND') }), [KEY])
})
