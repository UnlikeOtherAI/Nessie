import assert from 'node:assert/strict'
import test from 'node:test'

import sharp from 'sharp'

import { renderEmailPicture } from '../src/files/email-picture.js'

test('a play picture is resized, composited, re-encoded and stripped of metadata', async () => {
  const source = await sharp({ create: { width: 1400, height: 700, channels: 3, background: '#cceeff' } })
    .withMetadata().webp().toBuffer()
  const still = await renderEmailPicture(source, 'image/webp', true)
  const plain = await renderEmailPicture(source, 'image/webp', false)
  assert.equal(still?.width, 1200)
  assert.equal(still?.height, 600)
  assert.equal(still?.mime, 'image/jpeg')
  assert.notDeepEqual(still?.data, plain?.data)
  assert.ok(still)
  assert.equal((await sharp(still.data).metadata()).exif, undefined)
  assert.equal(await renderEmailPicture(source, 'image/jpeg', false), null)
})

test('a tall picture fits inside the email rendition bounds', async () => {
  const source = await sharp({ create: { width: 100, height: 7200, channels: 3, background: '#eceef0' } })
    .png().toBuffer()
  const rendition = await renderEmailPicture(source, 'image/png', false)
  assert.equal(rendition?.height, 6000)
  assert.ok(rendition.width < 100)
})

test('WebP with transparency becomes PNG and a plain GIF keeps its bytes', async () => {
  const transparent = await sharp({ create: { width: 12, height: 12, channels: 4, background: '#00000000' } }).webp().toBuffer()
  assert.equal((await renderEmailPicture(transparent, 'image/webp', false))?.mime, 'image/png')
  const gif = await sharp({ create: { width: 15, height: 9, channels: 3, background: '#f33' } }).gif().toBuffer()
  assert.deepEqual((await renderEmailPicture(gif, 'image/gif', false))?.data, gif)
})
