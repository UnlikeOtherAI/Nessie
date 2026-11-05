import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { writeNativeAdminBundle } from './native-admin-bundle.mjs'

test('inventories the entire runtime and public files; regenerates the exact same release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-admin-'))
  try {
    await mkdir(join(root, 'admin-assets'))
    await mkdir(join(root, 'e2e'))
    for (const [path, body] of Object.entries({
      'index.html': '<!doctype html><head></head><body></body>', 'boot-theme.js': 'theme()',
      'admin-assets/unvisited.js': 'export const screen = 1', 'admin-assets/de.js': 'export default "Deutsch"',
      'admin-assets/worker.js': 'self.onmessage = () => {}', 'admin-assets/font.woff2': 'font',
      'admin-assets/grid.wasm': 'wasm', 'sw.js': 'worker', 'native-admin-cache-worker.js': 'cache worker',
      'e2e/fixture.html': 'preview only', 'admin-assets/unvisited.js.map': 'source map',
      'admin-assets/unvisited.br.js': 'compressed copy',
    })) await writeFile(join(root, path), body)
    const first = await writeNativeAdminBundle(root)
    assert.equal(first.files, 7)
    assert.deepEqual(await writeNativeAdminBundle(root), first)
    const descriptor = JSON.parse(await readFile(join(root, 'admin-version.json'), 'utf8'))
    const raw = await readFile(join(root, 'native-admin-bundles', `${first.version}.json`))
    assert.equal(createHash('sha256').update(raw).digest('hex'), descriptor.manifestSha256)
    for (const file of JSON.parse(raw).files) {
      const bytes = await readFile(join(root, file.url.slice(1)))
      assert.equal(bytes.length, file.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
    }
    await writeFile(join(root, 'admin-assets/unvisited.js'), 'export const screen = 2')
    assert.notEqual((await writeNativeAdminBundle(root)).version, first.version)
  } finally { await rm(root, { recursive: true, force: true }) }
})
