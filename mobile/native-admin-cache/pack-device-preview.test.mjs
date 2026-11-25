import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { packDevicePreview } from './pack-device-preview.mjs'

test('the direct build includes only verified immutable release files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-device-pack-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  const files = join(root, '.nessie-native-admin')
  await mkdir(join(files, 'objects'), { recursive: true })
  await mkdir(join(files, 'manifests'))
  const entry = Buffer.from('<html lang="en"></html>')
  const sha256 = digest(entry)
  const asset = join(files, 'objects', sha256 + '.html')
  const version = 'a'.repeat(64)
  const manifest = JSON.stringify({ schema: 1, version, files: [{ url: '/index.html', sha256, bytes: entry.length }] })
  await writeFile(join(root, '.nessie-native-admin-version.json'), JSON.stringify({ schema: 1, version, manifestSha256: digest(manifest) }))
  await writeFile(join(files, 'manifests', version + '.json'), manifest)
  await writeFile(asset, entry)
  const output = join(root, 'preview.gz')
  const receipt = await packDevicePreview(root, output)
  const packed = await readFile(output)
  assert.deepEqual(receipt, { size: packed.length, sha256: digest(packed) })
  const data = gunzipSync(packed)
  const end = 4 + data.readUInt32BE(0)
  assert.deepEqual(JSON.parse(data.subarray(4, end)), [['/index.html', 'text/html', 0, entry.length]])
  assert.deepEqual(data.subarray(end), entry)
  await writeFile(asset, Buffer.alloc(entry.length))
  await assert.rejects(packDevicePreview(root, output), /resource hash mismatch/)
  await writeFile(join(files, 'manifests', version + '.json'), '{}')
  await assert.rejects(packDevicePreview(root, output), /manifest hash mismatch/)
})
