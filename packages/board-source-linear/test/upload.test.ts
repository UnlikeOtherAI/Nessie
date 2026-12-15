import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConnectionContext, SourceAssetUploadInput } from '@nessie/board-sources'
import { createLinearAdapter } from '../src/adapter.js'
import type { LinearGraphQl } from '../src/lanes.js'
import { uploadLinearAsset } from '../src/upload.js'

const ctx: ConnectionContext = {
  connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner', provider: 'linear',
  externalAccountId: 'person', externalTenantId: 'workspace', credential: { accessToken: 'private-api-token', scopes: [] },
}
const screenshot = () => ({ filename: 'screen.png', mime: 'image/png', bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]) })
const file = () => ({
  uploadUrl: 'https://uploads.linear.app/workspace/image?signature=private-signature',
  assetUrl: 'https://uploads.linear.app/workspace/image',
  headers: [
    { key: 'x-amz-meta-original-filename', value: 'screen.png' },
    { key: 'x-goog-content-length-range', value: '0,4194304' },
    { key: 'Cache-Control', value: 'public, max-age=31536000' },
    { key: 'Content-Disposition', value: 'inline; filename="screen.png"' },
  ],
})

const harness = (upload = file()) => {
  const calls: { token: string; query: string; variables: Record<string, unknown> }[] = []
  const puts: SourceAssetUploadInput[] = []
  const gql: LinearGraphQl = async <T>(token: string, query: string, variables?: Record<string, unknown>) => {
    calls.push({ token, query, variables: variables ?? {} })
    return { fileUpload: { success: true, uploadFile: upload } } as T
  }
  return { calls, puts, gql, put: async (input: SourceAssetUploadInput) => { puts.push(input) } }
}

test('Linear advertises upload and requests private storage before a credential-free signed PUT', async () => {
  const h = harness()
  assert.equal(typeof createLinearAdapter({ graphQl: h.gql }).uploadAsset, 'function')
  const phases: number[] = []
  const result = await uploadLinearAsset(h.gql, ctx, {
    ...screenshot(), beforeEffect: async () => { phases.push(h.calls.length) },
  }, h.put)
  assert.deepEqual(result, { assetUrl: file().assetUrl })
  assert.deepEqual(phases, [0, 1])
  assert.equal(h.calls[0]?.token, ctx.credential.accessToken)
  assert.match(h.calls[0]?.query ?? '', /makePublic: false/)
  assert.deepEqual(h.calls[0]?.variables, { contentType: 'image/png', filename: 'screen.png', size: 9 })
  assert.equal(h.puts.length, 1)
  assert.deepEqual(h.puts[0]?.asset.bytes, screenshot().bytes)
  assert.equal(h.puts[0]?.headers['authorization'], undefined)
  assert.equal(h.puts[0]?.headers['x-amz-meta-original-filename'], 'screen.png')
  assert.equal(h.puts[0]?.headers['x-goog-content-length-range'], '0,4194304')
  assert.equal(h.puts[0]?.headers['Cache-Control'], 'public, max-age=31536000')
  assert.equal(h.puts[0]?.headers['Content-Disposition'], 'inline; filename="screen.png"')
  assert.ok(!JSON.stringify(h.puts).includes(ctx.credential.accessToken))
})

test('caller mutation during the GraphQL await cannot change uploaded bytes', async () => {
  const asset = screenshot()
  const h = harness()
  const gql: LinearGraphQl = async <T>(...args: Parameters<LinearGraphQl>) => {
    const response = await h.gql<T>(...args)
    asset.bytes[8] = 99
    return response
  }
  await uploadLinearAsset(gql, ctx, asset, h.put)
  assert.equal(h.puts[0]?.asset.bytes[8], 1)
})

test('the observed Google storage host preserves signed fields without forwarding Linear credentials', async () => {
  const upload = {
    ...file(), uploadUrl: 'https://storage.googleapis.com/linear-storage/image?signature=private-signature',
    headers: [
      { key: 'x-goog-content-length-range', value: '0,4194304' },
      { key: 'Content-Disposition', value: 'inline; filename="screen.png"' },
    ],
  }
  const h = harness(upload)
  await uploadLinearAsset(h.gql, ctx, screenshot(), h.put)
  assert.equal(new URL(h.puts[0]?.url ?? '').hostname, 'storage.googleapis.com')
  for (const header of upload.headers) assert.equal(h.puts[0]?.headers[header.key], header.value)
  assert.ok(!JSON.stringify(h.puts).includes(ctx.credential.accessToken))
  const malicious = harness({ ...upload, uploadUrl: upload.uploadUrl.replace('.com/', '.com.evil.test/') })
  await assert.rejects(uploadLinearAsset(malicious.gql, ctx, screenshot(), malicious.put))
  assert.equal(malicious.puts.length, 0)
})

test('revocation between requesting the target and uploading prevents the PUT', async () => {
  const h = harness()
  await assert.rejects(uploadLinearAsset(h.gql, ctx, {
    ...screenshot(), beforeEffect: async () => { if (h.calls.length) throw new Error('work revoked') },
  }, h.put), /work revoked/)
  assert.equal(h.puts.length, 0)
})

test('initial revocation or a mismatched connection provider never requests storage', async () => {
  const h = harness()
  await assert.rejects(uploadLinearAsset(h.gql, ctx, {
    ...screenshot(), beforeEffect: async () => { throw new Error('work revoked') },
  }, h.put), /work revoked/)
  await assert.rejects(uploadLinearAsset(h.gql, { ...ctx, provider: 'github' }, screenshot(), h.put))
  assert.equal(h.calls.length, 0)
})

test('invalid screenshot type, size or filename never requests a signed URL', async () => {
  const h = harness()
  for (const asset of [
    { ...screenshot(), mime: 'image/jpeg' }, { ...screenshot(), bytes: new Uint8Array() },
    { ...screenshot(), bytes: new Uint8Array(4 * 1024 * 1024 + 1) },
    { ...screenshot(), filename: '../screen.png' }, { ...screenshot(), filename: 'bad\r\nname.png' },
  ]) await assert.rejects(uploadLinearAsset(h.gql, ctx, asset, h.put))
  assert.equal(h.calls.length, 0)
})

test('unsafe upload or asset URLs are refused without exposing signed URLs', async () => {
  for (const change of [
    { uploadUrl: 'http://uploads.linear.app/image?signature=private-signature' },
    { uploadUrl: 'https://uploads.linear.app.evil.test/image?signature=private-signature' },
    { uploadUrl: 'https://other-bucket.s3.amazonaws.com/image?signature=private-signature' },
    { uploadUrl: 'https://user:password@uploads.linear.app/image?signature=private-signature' },
    { uploadUrl: 'https://uploads.linear.app:444/image?signature=private-signature' },
    { uploadUrl: 'https://uploads.linear.app/image?x-goog-acl=public-read&signature=private-signature' },
    { uploadUrl: 'https://uploads.linear.app/image?x-amz-grant-read=AllUsers&signature=private-signature' },
    { assetUrl: 'https://public.linear.app/image' },
    { assetUrl: 'https://uploads.linear.app/image?signature=private-signature' },
  ]) {
    const h = harness({ ...file(), ...change })
    await assert.rejects(uploadLinearAsset(h.gql, ctx, screenshot(), h.put), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.ok(!error.message.includes('private-signature'))
      return true
    })
    assert.equal(h.puts.length, 0)
  }
})

test('returned credential headers, conflicting MIME and duplicate headers never reach PUT', async () => {
  for (const headers of [
    [{ key: 'Authorization', value: ctx.credential.accessToken }],
    [{ key: 'Cookie', value: 'private' }], [{ key: 'Host', value: 'evil.test' }],
    [{ key: 'content-type', value: 'text/html' }],
    [{ key: 'x-amz-acl', value: 'public-read' }],
    [{ key: 'X-Goog-Acl', value: 'public-read' }],
    [{ key: 'x-goog-acl', value: 'authenticated-read' }],
    [{ key: 'x-amz-grant-read', value: 'uri="http://acs.amazonaws.com/groups/global/AllUsers"' }],
    [{ key: 'x-amz-grant-full-control', value: 'id="another-principal"' }],
    [{ key: 'x-amz-copy-source', value: '/other-bucket/private-object' }],
    [{ key: 'x-goog-website-redirect-location', value: 'https://evil.test' }],
    [{ key: 'x-goog-unknown-operation', value: 'true' }],
    [{ key: 'x-goog-content-length-range', value: '10,20' }],
    [{ key: 'x-amz-meta-original-filename', value: 'first' }, { key: 'X-Amz-Meta-Original-Filename', value: 'second' }],
    [{ key: 'x-amz-meta-original-filename', value: 'bad\r\nheader' }],
  ]) {
    const h = harness({ ...file(), headers })
    await assert.rejects(uploadLinearAsset(h.gql, ctx, screenshot(), h.put))
    assert.equal(h.puts.length, 0)
  }
})

test('provider refusal and uncertain PUT failure never return an asset or disclose provider secrets', async () => {
  const h = harness()
  const refused: LinearGraphQl = async () => { throw new Error('private-api-token private-signature') }
  await assert.rejects(uploadLinearAsset(refused, ctx, screenshot(), h.put), /Linear could not accept/)
  await assert.rejects(uploadLinearAsset(h.gql, ctx, screenshot(), async () => {
    throw new Error(file().uploadUrl)
  }), (error: unknown) => error instanceof Error && !error.message.includes('private-signature'))
  assert.equal(h.puts.length, 0)
})
