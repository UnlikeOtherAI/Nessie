// Run the shipped bundle without a browser, network, Node modules or a session.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
const resource = new URL('../ios/ClientsRenderer.generated.js', import.meta.url)
const context = vm.createContext({ crypto: { randomUUID } })
vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value))', context)
vm.runInContext(readFileSync(resource, 'utf8'), context)
const render = context.ClientsRenderer
const origins = { admin: 'https://team.example.test', api: 'https://service.example.test' }
const form = { id: randomUUID(), accepting: true, language: 'en-GB', style: 'classic', title: 'A < B',
  brandName: 'Acme', description: 'A & B', buttonLabel: '', successMessage: '', challenge: null,
  fields: [{ help: '', kind: 'email', label: 'Email', options: [], required: true, tag: 'EMAIL' }] }
for (const lang of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
  for (const fn of [render.contact, render.signup]) {
    const result = fn({ ...form, language: lang }, origins)
    assert.match(result.preview, /A &lt; B/)
    assert.match(result.embedCode, /https:\/\/service\.example\.test/)
    assert.ok(result.assistantBrief.includes(result.pageURL))
    assert.ok(result.pageURL.startsWith(origins.admin + '/'))
  }
}
const words = Object.fromEntries(['heading', 'text', 'answer', 'button', 'caption', 'label', 'month', 'name',
  'question', 'role', 'itemCaption', 'itemHeading'].map(key => [key, key]))
const catalogue = render.catalogue()
for (const type of Object.keys(catalogue.settings)) assert.equal(render.newNewsletterBlock(type, words).type, type)
const doc = render.layoutDocument(catalogue.layouts[0], words)
const canvas = document => render.emailCanvas(document, { hasLogo: true, language: 'it', postalAddress: '', teamName: 'Test' })
const page = canvas(doc)
assert.deepEqual([...page.blocks].map(block => block.id), [...doc.content].map(block => block.props.id))
assert.match(JSON.stringify(page.footer), /Annulla l’iscrizione/)
// Swift and Kotlin read these kinds and no other.
const kinds = new Set(['box', 'button', 'picture', 'row', 'rule', 'slot', 'space', 'text'])
const nodes = list => [...list].flatMap(node => [node, ...nodes(node.kind === 'box' ? node.frame.nodes
  : node.kind === 'row' ? [...node.cells].flatMap(cell => [...cell.frame.nodes])
    : node.kind === 'slot' ? [...node.blocks].flatMap(block => [...block.nodes]) : [])])
const drawn = page => nodes([...page.blocks].flatMap(block => [...block.nodes]))
for (const type of Object.keys(catalogue.settings)) {
  const only = drawn(canvas({ ...doc, content: [render.newNewsletterBlock(type, words)] }))
  assert.ok(only.length > 0 && only.every(node => kinds.has(node.kind)), type)
}
assert.equal(render.designerChange({ document: doc, subject: '', previewText: '' }, { op: 'invalid' }).ok, false)
const table = JSON.parse(readFileSync(new URL('../ios/ClientsNewsletter.xcstrings', import.meta.url), 'utf8')).strings
for (const [key, row] of Object.entries(table)) {
  for (const locale of ['en','cs','de','en-GB','en-US','es','fr','it']) {
    assert.ok(row.localizations[locale]?.stringUnit?.value, key + ' is missing ' + locale)
  }
}
const brand = { ownPictures: {}, socialLinks: [], industry: null }
const designs = render.designList('fr')
assert.ok(designs.length > 0)
assert.ok(render.designSearch('').length === designs.length)
assert.ok(render.designSearch('invitaton').length > 0 && render.designSearch('zzzzqqqq').length === 0)
assert.deepEqual([...render.designSearch('pozvanka')].sort(), [...render.designSearch('pozvánka')].sort())
assert.ok(catalogue.fonts.every(font => font.family && font.fallback && catalogue.fontCategories.includes(font.category)))
for (const design of designs) {
  assert.ok(catalogue.designCategories.includes(design.category))
  const email = render.design(design.id, { fonts: 0, palette: design.palettes[0], pictures: 'each' }, brand, 'fr')
  assert.ok(email.document.content.length && email.subject && design.name)
  assert.ok(drawn(canvas(email.document)).length > 0, design.id)
}
console.log('Verified both form renderers in seven languages, the email canvas, all block factories, revision-independent designer validation and ' + designs.length + ' designs.')
