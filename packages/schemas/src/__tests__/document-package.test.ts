import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPackageDelta, DocumentPackageSchema, PackagePathSchema, type DocumentPackage } from '../document-package.js'
import { starterWireframe } from '../wireframe-starter.js'

const example = (): DocumentPackage => ({
  formatVersion: 1, type: 'wireframe', settings: { mode: 'card' },
  files: { 'content/pages/home.yaml': 'page:\n  id: home\n  title: Home\n',
    'content/components.yaml': 'footer: Old footer\n' },
})

test('precise file deltas preserve other files and never mutate the read snapshot', () => {
  const current = example()
  const updated = applyPackageDelta(current, { revision: 4, operations: [
    { type: 'edit_file', path: 'content/components.yaml', find: 'Old footer', replace: 'Shared footer' },
    { type: 'set_mode', mode: 'line' },
  ] })
  assert.equal(updated.files['content/components.yaml'], 'footer: Shared footer\n')
  assert.equal(updated.files['content/pages/home.yaml'], current.files['content/pages/home.yaml'])
  assert.equal(current.settings.mode, 'card')
  assert.equal(current.files['content/components.yaml'], 'footer: Old footer\n')
  assert.equal(updated.settings.mode, 'line')
})

test('a failed operation leaves all original files unchanged', () => {
  const current = example()
  assert.throws(() => applyPackageDelta(current, { revision: 0, operations: [
    { type: 'delete_file', path: 'content/components.yaml' },
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'missing', replace: 'value' },
  ] }), /exactly once/)
  assert.deepEqual(current, example())
})

test('ambiguous edits, missing files, duplicate creation and deleting the final page are refused', () => {
  const current = example()
  current.files['content/components.yaml'] = 'repeat repeat'
  for (const operation of [
    { type: 'edit_file' as const, path: 'content/components.yaml', find: 'repeat', replace: 'new' },
    { type: 'delete_file' as const, path: 'content/absent.yaml' },
    { type: 'create_file' as const, path: 'content/components.yaml', content: 'other' },
    { type: 'delete_file' as const, path: 'content/pages/home.yaml' },
  ]) assert.throws(() => applyPackageDelta(current, { revision: 0, operations: [operation] }))
})

test('write_file takes the place of a file or adds one', () => {
  const updated = applyPackageDelta(example(), { revision: 1, operations: [
    { type: 'write_file', path: 'content/pages/home.yaml', content: 'page: {id: home}\n' },
    { type: 'write_file', path: 'content/pages/order.yaml', content: 'page: {id: order}\n' },
  ] })
  assert.equal(updated.files['content/pages/home.yaml'], 'page: {id: home}\n')
  assert.equal(updated.files['content/pages/order.yaml'], 'page: {id: order}\n')
})

test('a new wireframe is a valid package whatever the person called it', () => {
  for (const title of ['Pekárna "U mola"', "Bäcker's: #1", '- {id: x}', 'a\\nb']) {
    const starter = starterWireframe({ title, home: 'Domů' })
    assert.equal(DocumentPackageSchema.safeParse(starter).success, true, title)
    // A name stands in the file as one quoted string, so nothing in it is read as YAML.
    assert.equal(starter.files['content/manifest.yaml']!.includes(`name: ${JSON.stringify(title)},`), true)
  }
})

test('package paths cannot escape their root or modify object prototypes', () => {
  for (const path of ['/content/home.yaml', '../home.yaml', 'content/../home.yaml',
    'content//home.yaml', 'C:/home.yaml', 'content\\home.yaml', '__proto__/home.yaml',
    'content/constructor/home.yaml', 'content/\u0000home.yaml']) {
    assert.equal(PackagePathSchema.safeParse(path).success, false, path)
  }
  assert.equal(PackagePathSchema.safeParse('content/pages/úvod.yaml').success, true)
  assert.equal(DocumentPackageSchema.safeParse({ ...example(), files: { 'outside.yaml': 'page: {}' } }).success, false)
})
