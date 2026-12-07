import test from 'node:test'
import assert from 'node:assert/strict'
import { applyHtmlEdits, locateInHtml } from './html-file.js'

const page = '<!doctype html>\n<html><head><title>Shop</title></head>\n<body>\n<h1>Shop</h1>\n<p>Open daily.</p>\n</body></html>\n'

test('an edit changes its one match and leaves every other character as written', () => {
  const next = applyHtmlEdits(page, [{ find: '<h1>Shop</h1>', replace: '<h1>Bakery</h1>' }])
  assert.equal(next, page.replace('<h1>Shop</h1>', '<h1>Bakery</h1>'))
  assert.equal(next.length, page.length + 2)
})

test('each edit sees the text the edits before it left', () => {
  const next = applyHtmlEdits(page, [
    { find: '<p>Open daily.</p>', replace: '<p>Open daily.</p>\n<p>Closed Sundays.</p>' },
    { find: 'Closed Sundays.', replace: 'Closed on Sunday.' },
  ])
  assert.match(next, /<p>Open daily\.<\/p>\n<p>Closed on Sunday\.<\/p>/)
})

test('an empty replacement deletes the match', () => {
  assert.equal(applyHtmlEdits(page, [{ find: '<p>Open daily.</p>\n', replace: '' }]).includes('Open daily'), false)
})

test('text that occurs twice is refused rather than guessed at', () => {
  assert.throws(() => applyHtmlEdits(page, [{ find: 'Shop', replace: 'Bakery' }]), /Edit 1: that text occurs more than once/)
})

test('text that is not in the file names the edit that missed', () => {
  assert.throws(() => applyHtmlEdits(page, [
    { find: '<h1>Shop</h1>', replace: '<h1>Bakery</h1>' },
    { find: '<h2>Hours</h2>', replace: '' },
  ]), /Edit 2: that text is not in the file/)
})

test('a failed edit saves nothing of the edits before it', () => {
  let next = page
  assert.throws(() => { next = applyHtmlEdits(page, [
    { find: '<h1>Shop</h1>', replace: '<h1>Bakery</h1>' }, { find: 'missing', replace: '' },
  ]) })
  assert.equal(next, page)
})

test('a search returns every place with its surroundings, in any language', () => {
  const text = `<p>Příliš žluťoučký kůň</p>${'x'.repeat(400)}<p>Další kůň</p>`
  const found = locateInHtml(text, 'kůň')
  assert.equal(found.matches.length, 2)
  assert.equal(found.more, false)
  assert.equal(text.slice(found.matches[0]!.offset, found.matches[0]!.offset + 3), 'kůň')
  assert.match(found.matches[1]!.excerpt, /Další kůň<\/p>$/)
})

test('a search that matches many places says there are more than it lists', () => {
  const found = locateInHtml('<li>a</li>'.repeat(20), '<li>')
  assert.equal(found.matches.length, 8)
  assert.equal(found.more, true)
})
