import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { loadNamespaces, loadedNamespace } from '../src/i18n/catalog'
import { LocaleProvider } from '../src/i18n/locale-context'
import { LOCALES } from '../src/i18n/locales'
import { localizePath } from '../src/i18n/paths'
import { pages } from '../src/pages/registry'
import './support/catalogs'

test('every Finance article renders the example and points readers to their language’s guide and contact page', async () => {
  const page = pages.find((entry) => entry.path === '/team-finance')
  assert.ok(page)
  assert.equal(page.group, 'solutions')
  for (const { code, tag } of LOCALES) {
    await loadNamespaces(code, page.namespaces)
    const copy = loadedNamespace(code, 'teamFinance')
    assert.ok(copy, code)
    const markup = renderToStaticMarkup(
      <MemoryRouter><LocaleProvider code={code}><page.Component /></LocaleProvider></MemoryRouter>,
    )
    const balance = new Intl.NumberFormat(tag, { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }).format(73)
    assert.ok(markup.includes(`<bdi>${balance}</bdi></output>`), code)
    assert.equal(markup.match(/type="checkbox"/g)?.length, 2, code)
    assert.ok(markup.includes(`href="${localizePath('/docs/clients#team-finance', code)}"`), code)
    assert.ok(markup.includes(`href="${localizePath('/contact', code)}"`), code)
    assert.ok(copy.rollout.trim() && copy.example.title.trim(), code)
  }
})
