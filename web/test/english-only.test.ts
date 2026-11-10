import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { isEnglishOnly, type Namespace } from '../src/i18n/catalog'
import { LOCALES } from '../src/i18n/locales'
import { docsPages } from '../src/pages/docs-tree'
import { englishPageCopy, isEnglishOnlyPage, pages } from '../src/pages/registry'
import { englishCopy } from './support/catalogs'

// The docs and the Solutions articles are written in English only
// (docs/standards/website-localisation.md#english-only-pages). The page list,
// `english-only.json` and the catalogs on disk have to agree, or a page would
// ask for a translation that is not there — or one would be kept that nobody
// reads.

/** Shared with translated pages, so still translated; inside an English page they read British English. */
const SHARED: readonly Namespace[] = ['demos', 'scenes']

const locales = join(import.meta.dirname, '..', 'src', 'i18n', 'locales')

test('the docs and every Solutions article are English only, and nothing else is', () => {
  for (const page of pages) {
    const expected = page.group === 'solutions' || page.path === '/docs' || page.path.startsWith('/docs/')
    assert.equal(isEnglishOnlyPage(page), expected, page.path)
  }
  assert.ok(docsPages().every(isEnglishOnlyPage))
})

test('an English-only page reads only English-only or shared catalogs, and names itself without one', () => {
  for (const page of pages.filter(isEnglishOnlyPage)) {
    for (const namespace of page.namespaces) {
      assert.ok(isEnglishOnly(namespace) || SHARED.includes(namespace), `${page.path} reads translated ${namespace}`)
    }
    const copy = englishPageCopy(page)
    assert.ok(copy.title && copy.summary && copy.navLabel, page.path)
  }
})

test('a translated page reads no English-only catalog and names itself from common', () => {
  for (const page of pages.filter((entry) => !isEnglishOnlyPage(entry))) {
    for (const namespace of page.namespaces) assert.ok(!isEnglishOnly(namespace), `${page.path} reads English-only ${namespace}`)
    assert.ok(page.copy(englishCopy).title, page.path)
  }
})

test('an English-only catalog exists in British English alone', () => {
  const english = [...new Set(pages.filter(isEnglishOnlyPage).flatMap((page) => page.namespaces))]
    .filter((namespace) => !SHARED.includes(namespace))
  for (const namespace of english) {
    assert.ok(isEnglishOnly(namespace), `${namespace} belongs in english-only.json`)
    for (const { code } of LOCALES) {
      assert.equal(existsSync(join(locales, code, `${namespace}.json`)), code === 'en-gb', `${code}/${namespace}.json`)
    }
  }
})
