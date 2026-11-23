// The scripts hold no DSN and no release: the build writes both on the entry
// document and compiles `import.meta.env.VITE_SENTRY_*` to reads of it
// (vite.build-plugins.ts). If the attribute written and the property read
// disagreed, production would report nothing and say nothing, so the pairing
// is checked here by the DOM's own naming rule.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { sentryDocumentDefines, writeSentryDocumentValues } from '../vite.build-plugins'

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const entryDocument = fs.readFileSync(path.join(adminRoot, 'index.html'), 'utf8')
const dsn = 'https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/2'
const release = 'a'.repeat(40)
const rootTag = (html: string) => html.match(/<html\b[^>]*>/)?.[0] ?? ''
/** `dataset.nessieSentryDsn` is the attribute `data-nessie-sentry-dsn`. */
const attributeOf = (property: string) => `data-${property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

test('the build writes the DSN and the release on the entry document', () => {
  const html = writeSentryDocumentValues(entryDocument, { VITE_SENTRY_DSN: dsn, VITE_SENTRY_RELEASE: release })
  assert.equal(rootTag(html),
    `<html data-nessie-sentry-dsn="${dsn}" data-nessie-sentry-release="${release}" lang="en">`)
  assert.equal(html.replace(rootTag(html), rootTag(entryDocument)), entryDocument, 'nothing else changes')
})

test('each script read names the attribute the build writes', () => {
  const tag = rootTag(writeSentryDocumentValues(entryDocument, { VITE_SENTRY_DSN: dsn, VITE_SENTRY_RELEASE: release }))
  assert.deepEqual(Object.keys(sentryDocumentDefines),
    ['import.meta.env.VITE_SENTRY_DSN', 'import.meta.env.VITE_SENTRY_RELEASE'])
  const written = [dsn, release]
  for (const [index, read] of Object.values(sentryDocumentDefines).entries()) {
    // A `define` value must be a plain property chain; esbuild refuses any other expression.
    const property = read.match(/^document\.documentElement\.dataset\.([A-Za-z]+)$/)?.[1]
    assert.ok(property, read)
    assert.ok(tag.includes(` ${attributeOf(property)}="${written[index]}"`), `${read} reads what was written`)
  }
})

test('a build with neither value leaves the document as it is', () => {
  for (const env of [{}, { VITE_SENTRY_DSN: '' }, { VITE_SENTRY_DSN: '  ', VITE_SENTRY_RELEASE: undefined }]) {
    assert.equal(writeSentryDocumentValues(entryDocument, env), entryDocument)
  }
  assert.equal(rootTag(writeSentryDocumentValues(entryDocument, { VITE_SENTRY_RELEASE: release })),
    `<html data-nessie-sentry-release="${release}" lang="en">`)
})

test('a value cannot close its attribute', () => {
  const tag = rootTag(writeSentryDocumentValues('<html><body></body></html>', { VITE_SENTRY_DSN: 'a"b&c<d' }))
  assert.equal(tag, '<html data-nessie-sentry-dsn="a&quot;b&amp;c&lt;d">')
})

test('a document with no root element fails the build instead of losing the values', () => {
  assert.throws(() => writeSentryDocumentValues('<body></body>', { VITE_SENTRY_DSN: dsn }), /no <html> element/)
  assert.equal(writeSentryDocumentValues('<body></body>', {}), '<body></body>')
})
