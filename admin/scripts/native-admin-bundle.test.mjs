import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { writeNativeAdminBundle } from './native-admin-bundle.mjs'

test('inventories the entire runtime and public files; regenerates the exact same release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-admin-'))
  const generate = (versionBase = '2.3.0') => writeNativeAdminBundle(root, { versionBase })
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
    const first = await generate()
    assert.equal(first.files, 7)
    assert.deepEqual(await generate(), first)
    assert.equal(await readFile(join(root, '.nessie-native-admin/release-id'), 'utf8'), first.version)
    assert.equal(await readFile(join(root, '.nessie-native-admin/release-base'), 'utf8'), '2.3.0')
    const descriptor = JSON.parse(await readFile(join(root, '.nessie-native-admin-version.json'), 'utf8'))
    const raw = await readFile(join(root, '.nessie-native-admin/manifests', `${first.version}.json`))
    assert.equal(createHash('sha256').update(raw).digest('hex'), descriptor.manifestSha256)
    for (const file of JSON.parse(raw).files) {
      const bytes = await readFile(join(root, file.url.slice(1)))
      assert.equal(bytes.length, file.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
      assert.deepEqual(await readFile(join(root, '.nessie-native-admin/objects',
        `${file.sha256}${extname(file.url) || '.bin'}`)), bytes)
    }
    await writeFile(join(root, 'admin-assets/unvisited.js'), 'export const screen = 2')
    assert.notEqual((await generate()).version, first.version)
    const firstManifest = JSON.parse(await readFile(join(root, '.nessie-native-admin/manifests', `${first.version}.json`)))
    for (const file of firstManifest.files) {
      const bytes = await readFile(join(root, '.nessie-native-admin/objects', `${file.sha256}${extname(file.url) || '.bin'}`))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, 'old releases remain repairable')
    }
    const patch = await generate()
    await writeFile(join(root, 'sw.js'), 'updated cache controller')
    const controllerUpdate = await generate()
    assert.notEqual(controllerUpdate.version, patch.version, 'controller-only changes receive a new admin release')
    await writeFile(join(root, 'e2e/fixture.html'), 'changed preview only')
    assert.deepEqual(await generate(), controllerUpdate, 'preview changes do not create a release')
    const minor = await generate('2.4.0')
    assert.notEqual(minor.version, controllerUpdate.version, 'a changed release series is a distinct bundle')
    assert.deepEqual(await generate('2.4.0'), minor)
    await assert.rejects(generate('2.4.1'), /MAJOR.MINOR.0/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the default bundle uses the declared admin release series', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-admin-declaration-'))
  try {
    await writeFile(join(root, 'index.html'), '<!doctype html><head></head><body></body>')
    const { version } = JSON.parse(await readFile(new URL('../release-version.json', import.meta.url), 'utf8'))
    const bundle = await writeNativeAdminBundle(root)
    assert.equal(await readFile(join(root, '.nessie-native-admin/release-base'), 'utf8'), version)
    assert.deepEqual(await writeNativeAdminBundle(root, { versionBase: version }), bundle)
  } finally { await rm(root, { recursive: true, force: true }) }
})
