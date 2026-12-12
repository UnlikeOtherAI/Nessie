import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMetaGraphClient } from '../src/client.js'
import { META_PICTURE_MAX_BYTES, pictureMimeOf } from '../src/client-pictures.js'
import { config, fakeGraph } from './fake-graph.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')])
const URL_OF_PICTURE = 'https://scontent.xx.fbcdn.net/v/t1.30497-1/profile.jpg?oh=signed&oe=expiry'

const image = (bytes: Buffer, type = 'image/jpeg', status = 200) =>
  new Response(new Uint8Array(bytes), { status, headers: { 'content-type': type } })

test('the bytes decide the image type, never the server’s label', () => {
  assert.equal(pictureMimeOf(JPEG), 'image/jpeg')
  assert.equal(pictureMimeOf(PNG), 'image/png')
  assert.equal(pictureMimeOf(WEBP), 'image/webp')
  assert.equal(pictureMimeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
  assert.equal(pictureMimeOf(Buffer.from('GIF89a')), null)
  assert.equal(pictureMimeOf(Buffer.alloc(0)), null)
})

test('a profile picture is fetched with no token, through the pinned transport, following a CDN redirect', async () => {
  const graph = fakeGraph([image(PNG, 'image/jpeg')])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const picture = await client.customerPicture({ url: URL_OF_PICTURE })
  assert.deepEqual(picture, { bytes: PNG, mime: 'image/png' })
  const [request] = graph.requests
  assert.equal(request?.url.toString(), URL_OF_PICTURE)
  assert.equal(request?.headers.get('authorization'), null)
  assert.deepEqual(request?.options, { redirectPolicy: 'follow', maxRedirects: 3 })
})

test('anything that is not a small JPEG, PNG or WebP over HTTPS answers null', async () => {
  const tooLarge = Buffer.concat([JPEG, Buffer.alloc(META_PICTURE_MAX_BYTES)])
  const graph = fakeGraph([
    image(JPEG, 'image/jpeg', 404),
    image(Buffer.from('<html>login</html>'), 'text/html'),
    image(Buffer.from('<svg/>'), 'image/svg+xml'),
    image(tooLarge),
    new Error('ECONNREFUSED 10.0.0.1'),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(await client.customerPicture({ url: URL_OF_PICTURE }), null)
  }
  assert.equal(await client.customerPicture({ url: 'http://scontent.xx.fbcdn.net/plain.jpg' }), null)
  assert.equal(await client.customerPicture({ url: 'not a url' }), null)
  assert.equal(graph.requests.length, 5, 'a plain-HTTP or malformed address is never dialled')
})
