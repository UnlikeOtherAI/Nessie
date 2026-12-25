import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPackageDelta, starterWireframe, type PackageDelta } from '@nessie/schemas'
import type { PageDraftRecorder } from '../execute/page-draft.js'
import { changeToSave } from './wireframe-change.js'

const content = starterWireframe({ title: 'Bakery', home: 'Home' })
const page = (id: string, text: string) => `documentType: page
specVersion: "1.1"
id: ${id}
page:
  id: ${id}
  template: main
  viewport: {device: web}
  slots:
    - slotId: main
      content:
        - {id: title, component: heading, props: {text: ${text}, level: 1}}
`
const SITEMAP = `documentType: sitemap
specVersion: "1.1"
id: sitemap
defaultTemplate: main
routes:
  - {id: home, path: /, page: home}
  - {id: order, path: /order, page: order}
`
const files = (order: string) => `=== content/pages/home.yaml\n${page('home', '"Fresh bread"')}`
  + `=== content/pages/order.yaml\n${page('order', order)}=== content/sitemap.yaml\n${SITEMAP}`

const run = () => {
  let kept: PackageDelta | null = null
  const pageDrafts = {
    keep: (_page: string, delta: PackageDelta) => { kept = delta },
    kept: (_page: string, revision: number | undefined) => kept?.revision === revision ? kept!.operations : null,
  } as unknown as PageDraftRecorder
  const change = (edit: { files?: string; operations?: PackageDelta['operations']; revision?: number }, revision = 3) =>
    changeToSave({ pageDrafts }, { id: 'p1', revision }, content,
      { files: edit.files ?? '', operations: edit.operations ?? [], revision: edit.revision ?? 3 })
  const save = (...args: Parameters<typeof change>) => change(...args).delta
  return { change, keptNow: () => kept, save }
}

test('whole files are saved first and changes within files after them', () => {
  const delta = run().save({ files: files('"Order"'), operations: [
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'Fresh', replace: 'Warm' }] })
  const next = applyPackageDelta(content, delta)
  assert.match(next.files['content/pages/home.yaml']!, /Warm bread/)
  assert.ok(next.files['content/pages/order.yaml'])
})

test('one slip refuses the save, and the next call needs only the correction', () => {
  const { save } = run()
  assert.throws(() => save({ files: files('"Order "now""') }),
    /pages\/order\.yaml[\s\S]*Nothing is saved yet, and everything you wrote is kept/)
  const next = applyPackageDelta(content, save({ operations: [
    { type: 'edit_file', path: 'content/pages/order.yaml', find: '"Order "now""', replace: '"Order now"' }] }))
  assert.match(next.files['content/pages/home.yaml']!, /Fresh bread/)
  assert.match(next.files['content/pages/order.yaml']!, /"Order now"/)
  assert.equal(next.files['content/sitemap.yaml'], SITEMAP)
})

test('the correction may also be the one file, or everything again', () => {
  const one = run()
  assert.throws(() => one.save({ files: files('"broken') }))
  const fixed = applyPackageDelta(content, one.save({ files: `=== content/pages/order.yaml\n${page('order', '"Order"')}` }))
  assert.match(fixed.files['content/pages/home.yaml']!, /Fresh bread/)
  const all = run()
  assert.throws(() => all.save({ operations: [
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'content: []', replace: 'content: [' }] }))
  assert.match(applyPackageDelta(content, all.save({ operations: [
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'content: []', replace: 'content: [{id: a, component: divider}]' }] }))
    .files['content/pages/home.yaml']!, /divider/)
})

test('a change that does not fit the files is not kept, and one for another revision is left to the save', () => {
  const { keptNow, save } = run()
  assert.throws(() => save({ operations: [
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'not there', replace: 'x' }] }), /exactly once/)
  assert.equal(keptNow(), null)
  assert.equal(save({ files: files('"broken'), revision: 2 }).revision, 2)
  assert.throws(() => save({}), /files, operations, or both/)
  assert.throws(() => save({ files: `Here it is:\n${files('"Order"')}` }), /=== content\/pages\/home\.yaml/)
})

test('a file written anew needs no old correction, and a change of its new text still counts', () => {
  const { change, save } = run()
  assert.throws(() => save({ files: files('"Order "now""') }))
  const { delta, unused } = change({ files: `=== content/pages/order.yaml\n${page('order', '"Order today"')}`, operations: [
    { type: 'edit_file', path: 'content/pages/order.yaml', find: '"Order "now""', replace: '"Order now"' },
    { type: 'edit_file', path: 'content/pages/order.yaml', find: 'today', replace: 'here' }] })
  assert.deepEqual(unused, ['"Order "now""'])
  assert.match(applyPackageDelta(content, delta).files['content/pages/order.yaml']!, /"Order here"/)
})

test('a correction that finds nothing leaves what was kept before it, and says so', () => {
  const { save } = run()
  assert.throws(() => save({ files: files('"broken') }))
  assert.throws(() => save({ operations: [
    { type: 'edit_file', path: 'content/pages/order.yaml', find: 'not there', replace: 'x' }] }),
  /exactly once[\s\S]*everything you wrote before this call is kept/)
  const next = applyPackageDelta(content, save({ operations: [
    { type: 'edit_file', path: 'content/pages/order.yaml', find: '"broken', replace: '"Order"' }] }))
  assert.match(next.files['content/pages/home.yaml']!, /Fresh bread/)
})

test('a correction never saves without what was kept in other files', () => {
  const { keptNow, save } = run()
  const home = page('home', '"Fresh bread"')
  assert.throws(() => save({ files: `=== content/pages/home.yaml\n${home}`, operations: [
    { type: 'edit_file', path: 'content/sitemap.yaml', find: 'documentType: sitemap', replace: 'documentType: {sitemap' }] }))
  const kept = keptNow()
  // It quotes the saved file rather than what was written over it, so it fits only without the rest.
  assert.throws(() => save({ operations: [{ type: 'edit_file', path: 'content/sitemap.yaml',
    find: 'documentType: sitemap', replace: 'documentType: sitemap\n# Two pages' }] }),
  /exactly once[\s\S]*everything you wrote before this call is kept[\s\S]*as you wrote it/)
  assert.equal(keptNow(), kept)
  const next = applyPackageDelta(content, save({ operations: [{ type: 'edit_file', path: 'content/sitemap.yaml',
    find: 'documentType: {sitemap', replace: 'documentType: sitemap' }] }))
  assert.match(next.files['content/pages/home.yaml']!, /Fresh bread/)
})

test('the empty page a new wireframe starts with goes once no route leads to it', () => {
  const start = 'content/pages/home.yaml'
  const sitemap = SITEMAP.replace('  - {id: home, path: /, page: home}\n', '')
  const order = `=== content/pages/order.yaml\n${page('order', '"Order"')}`
  const moved = applyPackageDelta(content, run().save({ files: `${order}=== content/sitemap.yaml\n${sitemap}` }))
  assert.deepEqual(Object.keys(moved.files).filter((path) => path.startsWith('content/pages/')), ['content/pages/order.yaml'])
  // It stays while a route leads to it, and once somebody wrote on it.
  assert.ok(applyPackageDelta(content, run().save({ files: `${order}=== content/sitemap.yaml\n${SITEMAP}` })).files[start])
  const written = `=== ${start}\n${page('home', '"Fresh bread"')}${order}=== content/sitemap.yaml\n${sitemap}`
  assert.ok(applyPackageDelta(content, run().save({ files: written })).files[start])
})

test('a node in braces with children under it is saved as YAML that reads', () => {
  const form = page('home', '"Order"') + `        - {id: order, component: form, props: {submit: "Order"}}
          children:
            - {id: name, component: input, props: {label: "Name"}}
`
  const next = applyPackageDelta(content, run().save({ files: `=== content/pages/home.yaml\n${form}` }))
  assert.match(next.files['content/pages/home.yaml']!, /- id: order\n {10}component: form\n {10}props: \{submit: "Order"\}\n {10}children:/)
})
