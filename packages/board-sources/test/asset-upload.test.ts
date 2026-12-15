import assert from 'node:assert/strict'
import test from 'node:test'

import {
  privateAssetUploadHeaders, privateAssetUploadUrl, sourceUploadAsset, type SourceAssetUploadInput,
} from '../src/asset-upload.js'

const input = (): SourceAssetUploadInput => ({
  url: 'https://uploads.linear.app/workspace/image?signature=private-signature',
  allowedHosts: ['uploads.linear.app'], headers: { 'content-type': 'image/png' },
  asset: { filename: 'image.png', mime: 'image/png', bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]) },
})
const publicDns = async () => ['93.184.216.34']

test('binary upload uses vetted pinned HTTPS transport without redirects or credential headers', async () => {
  let requests = 0
  await sourceUploadAsset(input(), {
    resolveHost: publicDns,
    fetchImpl: async (url, init) => {
      requests += 1
      assert.equal(url.hostname, 'uploads.linear.app')
      assert.equal(init.redirect, 'manual')
      assert.ok(init.dispatcher)
      assert.equal(init.method, 'PUT')
      assert.deepEqual(new Uint8Array(init.body as ArrayBuffer), input().asset.bytes)
      const headers = new Headers(init.headers)
      assert.equal(headers.get('authorization'), null)
      assert.equal(headers.get('cookie'), null)
      return new Response(null, { status: 204 })
    },
  })
  assert.equal(requests, 1)
})

test('private or mixed DNS answers never reach the network transport', async () => {
  for (const addresses of [['127.0.0.1'], ['10.0.0.2'], ['::1'], ['93.184.216.34', '169.254.169.254']]) {
    let requests = 0
    await assert.rejects(sourceUploadAsset(input(), {
      resolveHost: async () => addresses,
      fetchImpl: async () => { requests += 1; return new Response(null, { status: 204 }) },
    }))
    assert.equal(requests, 0)
  }
})

test('redirects are failures and are never followed', async () => {
  let requests = 0
  await assert.rejects(sourceUploadAsset(input(), {
    resolveHost: publicDns,
    fetchImpl: async () => {
      requests += 1
      return new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/' } })
    },
  }))
  assert.equal(requests, 1)
})

test('success response bodies are bounded too', async () => {
  await assert.rejects(sourceUploadAsset(input(), {
    resolveHost: publicDns,
    fetchImpl: async () => new Response(new Uint8Array(1024 * 1024 + 1), { status: 200 }),
  }))
})

test('unsafe URLs and credential/public ACL headers fail before DNS resolution', async () => {
  for (const changed of [
    { url: 'http://uploads.linear.app/image' }, { url: 'https://uploads.linear.app.evil.test/image' },
    { url: 'https://uploads.linear.app:8443/image' },
    { url: 'https://uploads.linear.app/image?x-goog-acl=public-read' },
    { url: 'https://uploads.linear.app/image?x-amz-acl=authenticated-read' },
    { url: 'https://uploads.linear.app/image?x-amz-grant-read=AllUsers' },
    { url: 'https://uploads.linear.app/image?acl' },
    { url: 'https://uploads.linear.app/image?x-goog-copy-source=other-object' },
    { url: 'https://uploads.linear.app/image?x-amz-website-redirect-location=https%3A%2F%2Fevil.test' },
    { url: 'https://uploads.linear.app/image?uploadId=other-operation' },
    { url: 'https://uploads.linear.app/image?X-Goog-SignedHeaders=host%3Bx-goog-copy-source' },
    { headers: { 'content-type': 'image/png', Authorization: 'private-api-token' } },
    { headers: { 'content-type': 'image/png', cookie: 'secret' } },
    { headers: { 'content-type': 'image/png', 'x-amz-acl': 'public-read' } },
    { headers: { 'content-type': 'image/png', 'X-Goog-Acl': 'public-read' } },
    { headers: { 'content-type': 'image/png', 'x-goog-acl': 'authenticated-read' } },
    { headers: { 'content-type': 'image/png', 'x-amz-grant-read': 'uri="AllUsers"' } },
    { headers: { 'content-type': 'image/png', 'x-amz-grant-full-control': 'id="other"' } },
    { headers: { 'content-type': 'image/png', 'x-goog-copy-source': 'other-object' } },
    { headers: { 'content-type': 'image/png', 'x-amz-website-redirect-location': 'https://evil.test' } },
    { headers: { 'content-type': 'image/png', 'x-goog-unknown-operation': 'true' } },
    { headers: { 'content-type': 'image/png', 'x-goog-content-length-range': '10,20' } },
    { headers: { 'content-type': 'image/png', 'x-goog-content-length-range': '0,NaN' } },
  ]) {
    let resolutions = 0
    await assert.rejects(sourceUploadAsset({ ...input(), ...changed }, {
      resolveHost: async () => { resolutions += 1; return ['93.184.216.34'] },
      fetchImpl: async () => new Response(null, { status: 204 }),
    }))
    assert.equal(resolutions, 0)
  }
})

test('only documented signing query fields preserve a private Google upload URL', () => {
  const query = new URLSearchParams({
    'X-Goog-Algorithm': 'GOOG4-RSA-SHA256', 'X-Goog-Credential': 'service-account/storage/goog4_request',
    'X-Goog-Date': '20261008T120000Z', 'X-Goog-Expires': '60',
    'X-Goog-SignedHeaders': 'content-disposition;host;x-goog-content-length-range', 'X-Goog-Signature': 'a'.repeat(512),
  })
  const url = `https://storage.googleapis.com/linear-storage/image?${query}`
  assert.equal(privateAssetUploadUrl(url, ['storage.googleapis.com']).href, url)
  for (const extra of [
    '&X-Goog-Expires=60', '&x-goog-acl=private', '&unknownOperation=1',
    '&x-amz-copy-source=other-object', '&x-goog-website-redirect-location=https%3A%2F%2Fevil.test',
  ]) assert.throws(() => privateAssetUploadUrl(url + extra, ['storage.googleapis.com']))
})

test('canonical header preparation preserves private signed Google and Amazon fields verbatim', () => {
  const entries = [
    { key: 'X-Goog-Acl', value: 'private' },
    { key: 'x-amz-acl', value: 'bucket-owner-full-control' },
    { key: 'x-goog-content-length-range', value: '0,4194304' },
    { key: 'Content-Type', value: 'image/png' },
  ]
  const prepared = privateAssetUploadHeaders(entries, 'image/png', 8)
  for (const header of entries) assert.equal(prepared[header.key], header.value)
  assert.throws(() => privateAssetUploadHeaders([
    { key: 'X-Goog-Acl', value: 'private' }, { key: 'x-goog-acl', value: 'public-read' },
  ], 'image/png', 8))
})

test('deadline covers stalled DNS as well as the response without exposing signed URL', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = sourceUploadAsset(input(), { resolveHost: () => new Promise(() => {}) })
  const assertion = assert.rejects(pending, (error: unknown) => error instanceof Error
    && !error.message.includes('private-signature'))
  t.mock.timers.tick(10_000)
  await assertion
})

test('deadline does not wait for a stalled successful response or its cancellation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reading: (() => void) | undefined
  const ready = new Promise<void>((resolve) => { reading = resolve })
  let cancelled = false
  const pending = sourceUploadAsset(input(), {
    resolveHost: publicDns,
    fetchImpl: async () => new Response(new ReadableStream({
      pull: () => { reading?.(); return new Promise(() => {}) },
      cancel: () => { cancelled = true; return new Promise(() => {}) },
    }, { highWaterMark: 0 }), { status: 200 }),
  })
  const assertion = assert.rejects(pending, (error: unknown) => error instanceof Error
    && !error.message.includes('private-signature'))
  await ready
  t.mock.timers.tick(10_000)
  await assertion
  assert.equal(cancelled, true)
})
