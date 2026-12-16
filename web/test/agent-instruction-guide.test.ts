import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

test('every agent guide marks the About doorway for reviewing drafts as a UI label', () => {
  const root = join(import.meta.dirname, '..', 'src', 'i18n', 'locales')
  for (const locale of readdirSync(root)) {
    const guide = JSON.parse(readFileSync(join(root, locale, 'agentsGuide.json'), 'utf8'))
    const review = guide.instructions.items[5]
    assert.match(review, /<strong>[^<]+<\/strong>/u, locale)
    if (locale.startsWith('en-')) assert.equal(review.match(/<strong>/g)?.length, 4)
  }
})
