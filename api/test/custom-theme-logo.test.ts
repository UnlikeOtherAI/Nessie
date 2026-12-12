import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
import AdmZip from 'adm-zip'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { exampleCustomTheme } from '@nessie/schemas'
import { readThemeLogo } from '../src/services/custom-theme-logo.js'
import { readThemeArchive } from '../src/services/custom-theme-archive.js'
import { sendAvatarImage } from '../src/routes/avatar-response.js'

const png = () => PNG.sync.write(new PNG({ width: 2, height: 2 }))
const chunk = (type: string, data: Buffer) => {
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length); result.write(type, 4); data.copy(result, 8)
  let crc = 0xffffffff
  for (const byte of result.subarray(4, -4)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4)
  return result
}

test('canonical PNG keeps pixels and dimensions while removing metadata', () => {
  const original = png()
  const authored = Buffer.concat([original.subarray(0, 33), chunk('tEXt', Buffer.from('Comment\0private')),
    original.subarray(33)])
  const logo = readThemeLogo(authored), canonical = Buffer.from(logo.data, 'base64')
  assert.equal(logo.width, 2); assert.equal(logo.height, 2)
  assert.equal(canonical.includes(Buffer.from('private')), false)
  assert.deepEqual(PNG.sync.read(canonical).data, PNG.sync.read(original).data)
  const corruptMetadata = Buffer.from(authored); corruptMetadata[45] ^= 1
  assert.throws(() => readThemeLogo(corruptMetadata), /valid static PNG/)
})

test('CRC corruption, animation, oversized dimensions and inflated pixels are rejected', () => {
  const broken = png(); broken[29] ^= 1
  assert.throws(() => readThemeLogo(broken), /valid static PNG/)
  const original = png()
  const animated = Buffer.concat([original.subarray(0, 33), chunk('acTL', Buffer.alloc(8)), original.subarray(33)])
  assert.throws(() => readThemeLogo(animated), /valid static PNG/)
  const huge = png(); huge.writeUInt32BE(4096, 16)
  assert.throws(() => readThemeLogo(huge), /1024 pixels/)
  const bomb = Buffer.concat([original.subarray(0, 33), chunk('IDAT', deflateSync(Buffer.alloc(1024 * 1024))),
    chunk('IEND', Buffer.alloc(0))])
  assert.throws(() => readThemeLogo(bomb), /valid static PNG/)
  assert.throws(() => readThemeLogo(Buffer.from('<svg/>')), /valid static PNG/)
})

test('manifest logo references are exact and each asset is independently validated', () => {
  const manifest = { ...exampleCustomTheme(), logos: { organization: 'organization.png', team: 'team.png' } }
  const zip = new AdmZip(); zip.addFile('theme.json', Buffer.from(JSON.stringify(manifest)))
  zip.addFile('organization.png', png())
  assert.throws(() => readThemeArchive(zip.toBuffer()), /team.png/)
  zip.addFile('team.png', png())
  assert.equal(readThemeArchive(zip.toBuffer()).logos?.team?.width, 2)
  zip.addFile('unreferenced.png', png())
  assert.throws(() => readThemeArchive(zip.toBuffer()))
})

test('both downloadable brand ZIPs pass the production archive decoder', () => {
  for (const name of ['skoda-auto', 'digiteq-automotive']) {
    const content = readThemeArchive(readFileSync(new URL(`../../docs/examples/themes/${name}.zip`, import.meta.url)))
    assert.ok(content.logos?.organization); assert.ok(content.logos?.team)
    assert.equal(content.manifest.logos?.organization, 'organization.png')
    assert.equal(content.manifest.logos?.team, 'team.png')
  }
})

test('cross-origin avatar source is readable while preserving existing exposed headers', async () => {
  const app = Fastify()
  await app.register(cors, { origin: 'https://admin.example.test', exposedHeaders: ['x-existing'] })
  app.get('/avatar', (_request, reply) => sendAvatarImage(reply,
    { body: png(), contentType: 'image/png', source: 'generated' }))
  try {
    const response = await app.inject({ url: '/avatar', headers: { origin: 'https://admin.example.test' } })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['access-control-allow-origin'], 'https://admin.example.test')
    assert.equal(response.headers['x-uoa-avatar-source'], 'generated')
    assert.equal(response.headers['access-control-expose-headers'], 'x-existing, x-uoa-avatar-source')
  } finally { await app.close() }
})
