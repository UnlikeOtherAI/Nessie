import assert from 'node:assert/strict'
import test from 'node:test'
import { contactUrl, footerColumns } from '../src/home/content'
import { pages } from '../src/pages/registry'

test('the Contact us page is a page of the site, and every contact link opens it', () => {
  const page = pages.find((entry) => entry.path === '/contact')
  assert.ok(page)
  assert.equal(page.title, 'Contact us')
  assert.equal(contactUrl, '/contact')
  assert.ok(footerColumns.some((column) => column.links.some((link) => link.href === '/contact')))
})
