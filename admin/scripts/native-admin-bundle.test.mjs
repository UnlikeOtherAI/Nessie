import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { writeNativeAdminBundle } from './native-admin-bundle.mjs'

test('inventories the entire runtime and public files; regenerates the exact same release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-admin-'))
  const bundle = (versionBase = '1.0.0') => writeNativeAdminBundle(root, { versionBase })
  try {
    await mkdir(join(root, 'admin-assets'))
    await mkdir(join(root, 'e2e'))
    for (const [path, body] of Object.entries({
      'index.html': '<!doctype html><head></head><body></body>', 'boot-theme.js': 'theme()',
      'admin-assets/unvisited.js': 'export const screen = 1', 'admin-assets/de.js': 'export default "Deutsch"',
      'admin-assets/worker.js': 'self.onmessage = () => {}', 'admin-assets/font.woff2': 'font',
      'admin-assets/grid.wasm': 'wasm', 'sw.js': 'worker', 'native-admin-cache-worker.js': 'cache worker',
      'html-prototype-preview.html': 'sandboxed preview served by nginx',
      'builderella.html': 'isolated Builderella dashboard served by nginx',
      'e2e/fixture.html': 'preview only', 'admin-assets/unvisited.js.map': 'source map',
      'admin-assets/unvisited.br.js': 'compressed copy',
    })) await writeFile(join(root, path), body)
    const first = await bundle()
    assert.equal(first.files, 7)
    assert.deepEqual(await bundle(), first)
    assert.equal(await readFile(join(root, '.nessie-native-admin/release-id'), 'utf8'), first.version)
    assert.equal(await readFile(join(root, '.nessie-native-admin/release-base'), 'utf8'), '1.0.0')
    const descriptor = JSON.parse(await readFile(join(root, '.nessie-native-admin-version.json'), 'utf8'))
    const raw = await readFile(join(root, '.nessie-native-admin/manifests', `${first.version}.json`))
    assert.equal(createHash('sha256').update(raw).digest('hex'), descriptor.manifestSha256)
    const { files } = JSON.parse(raw)
    assert.deepEqual(files.filter(({ url }) => url.endsWith('.html')).map(({ url }) => url), ['/index.html'])
    assert.equal(await readFile(join(root, 'html-prototype-preview.html'), 'utf8'), 'sandboxed preview served by nginx')
    for (const file of files) {
      const bytes = await readFile(join(root, file.url.slice(1)))
      assert.equal(bytes.length, file.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
      assert.deepEqual(await readFile(join(root, '.nessie-native-admin/objects',
        `${file.sha256}${extname(file.url) || '.bin'}`)), bytes)
    }
    await writeFile(join(root, 'admin-assets/unvisited.js'), 'export const screen = 2')
    assert.notEqual((await bundle()).version, first.version)
    const firstManifest = JSON.parse(await readFile(join(root, '.nessie-native-admin/manifests', `${first.version}.json`)))
    for (const file of firstManifest.files) {
      const bytes = await readFile(join(root, '.nessie-native-admin/objects', `${file.sha256}${extname(file.url) || '.bin'}`))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, 'old releases remain repairable')
    }
    const patch = await bundle()
    await writeFile(join(root, 'sw.js'), 'updated cache controller')
    const controllerUpdate = await bundle()
    assert.notEqual(controllerUpdate.version, patch.version, 'controller-only changes receive a new admin release')
    await writeFile(join(root, 'e2e/fixture.html'), 'changed preview only')
assert.deepEqual(await bundle(), controllerUpdate, 'preview changes do not create a release')
    const minor = await bundle('1.1.0')
    assert.notEqual(minor.version, controllerUpdate.version, 'a changed release series is a distinct bundle')
    assert.deepEqual(await bundle('1.1.0'), minor)
    await assert.rejects(bundle('1.1.1'), /MAJOR.MINOR.0/)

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

test('an unexpected HTML document stops publication before an installed updater can discover it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-admin-html-'))
  try {
    await writeFile(join(root, 'index.html'), '<!doctype html><head></head><body></body>')
    const installed = await writeNativeAdminBundle(root)
    const pointerPath = join(root, '.nessie-native-admin-version.json')
    await writeFile(join(root, 'another-entry.html'), '<!doctype html><title>Another entry</title>')
    await assert.rejects(writeNativeAdminBundle(root), /cannot cache this HTML document: another-entry\.html/)
    assert.equal(JSON.parse(await readFile(pointerPath, 'utf8')).version, installed.version)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('note-only changes create a new release without entering the native startup inventory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-note-bundle-'))
  const root = join(directory, 'dist')
  const notesDirectory = join(directory, 'notes')
  try {
    await mkdir(root)
    await mkdir(join(notesDirectory, '2026/11'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<!doctype html><head></head><body></body>')
    const add = (name, audience = 'system') => writeFile(join(notesDirectory, '2026/11/2026-11-07-' + name + '.json'),
      JSON.stringify({ schema: 1, audience, title: name, changes: ['A concrete change.'] }))
    await add('first')
    const first = await writeNativeAdminBundle(root, { notesDirectory })
    const firstPath = join(root, '.nessie-native-admin/notes', first.version + '.json')
    const catalog = await readFile(firstPath, 'utf8')
    for (const audience of ['internal', 'ios', 'android']) await add(audience, audience)
    assert.deepEqual(await writeNativeAdminBundle(root, { notesDirectory }), first)
    const allowlist = await readFile(join(root, '.nessie-native-admin/note-objects'), 'utf8')
    assert.equal(allowlist.trim().split('\n').length, 2, 'only the system entry and its index')
    await add('second')
    const second = await writeNativeAdminBundle(root, { notesDirectory })
    assert.notEqual(first.version, second.version)
    assert.equal(await readFile(firstPath, 'utf8'), catalog, 'the accepted release keeps its exact notes')
    assert.equal(first.files, 1)
    assert.equal(second.files, 1, 'notes never preload with the native runtime')
    assert.deepEqual(await writeNativeAdminBundle(root, { notesDirectory }), second, 'retries are deterministic')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
