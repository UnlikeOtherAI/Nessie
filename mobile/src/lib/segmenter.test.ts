import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { HostSegmenter } from './segmenter'

const texts = [
  '', 'Abc', 'Žluťoučký kůň', 'e\u0301a\u0308', 'a\r\nb', '👍🏽👩‍👩‍👧‍👦❤️1️⃣', '🇨🇿🇬🇧🇫', '🏴󠁧󠁢󠁳󠁣󠁴󠁿!', '한국어', '\u1112\u1161\u11ab\u1100\u116e\u11a8',
  '👨‍💻x', 'a\u200db', '日本語',
]

test('characters are the ones ICU sees', () => {
  const icu = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  for (const text of texts) {
    const own = [...new HostSegmenter(undefined, { granularity: 'grapheme' }).segment(text)]
    assert.deepEqual(own, [...icu.segment(text)].map(({ segment, index, input }) => ({ segment, index, input })), text)
  }
})

test('words are refused, not cut wrongly', () => {
  assert.throws(() => new HostSegmenter('en', { granularity: 'word' }), RangeError)
})

test('the app adds it before anything else loads', () => {
  const entry = readFileSync(fileURLToPath(new URL('../../index.ts', import.meta.url).toString()), 'utf8')
  assert.match(entry, /^import '\.\/src\/lib\/segmenter'\n/)
})
