import assert from 'node:assert/strict'
import test from 'node:test'

import { sourceUploadAsset, type SourceAssetUploadInput } from '../src/asset-upload.js'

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
    { headers: { 'content-type': 'image/png', Authorization: 'private-api-token' } },
    { headers: { 'content-type': 'image/png', cookie: 'secret' } },
    { headers: { 'content-type': 'image/png', 'x-amz-acl': 'public-read' } },
  ]) {
    let resolutions = 0
    await assert.rejects(sourceUploadAsset({ ...input(), ...changed }, {
      resolveHost: async () => { resolutions += 1; return ['93.184.216.34'] },
      fetchImpl: async () => new Response(null, { status: 204 }),
    }))
    assert.equal(resolutions, 0)
  }
})

test('deadline covers stalled DNS as well as the response without exposing signed URL', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = sourceUploadAsset(input(), { resolveHost: () => new Promise(() => {}) })
  const assertion = assert.rejects(pending, (error: unknown) => error instanceof Error
    && !error.message.includes('private-signature'))
  t.mock.timers.tick(10_000)
  await assertion
})
