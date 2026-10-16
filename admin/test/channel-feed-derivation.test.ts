import assert from 'node:assert/strict'
import test from 'node:test'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { buildFeedItems, formatClock } from '../src/components/features/channels/channel-feed'
import type { ThreadMessageRecord } from '../src/lib/api-client'

await initializeLocalization()

const message = (id: string, createdAt: string): ThreadMessageRecord => ({
  id, createdAt, content: id, role: 'user', attachmentCount: 0,
}) as ThreadMessageRecord

test('feed groups ordered rows without losing messages or reformatting each row date', () => {
  const messages = Array.from({ length: 1_000 }, (_, index) => message(String(index), '2026-01-04T12:00:00'))
  const original = Intl.DateTimeFormat
  let formats = 0
  class CountingFormat extends original {
    constructor(...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
      super(...args)
      formats += 1
    }
  }
  Intl.DateTimeFormat = CountingFormat
  try {
    const items = buildFeedItems(messages, 'de', new Date('2026-10-16T12:00:00'))
    assert.equal(items.length, 1_001)
    assert.equal(items[0]?.kind, 'date')
    assert.deepEqual(items.slice(1).map((item) => item.kind === 'message' && item.message), messages)
    assert.ok(formats <= 2, `one day/clock formatter pair, observed ${formats}`)
    for (const row of messages) formatClock(row.createdAt, 'de')
    assert.ok(formats <= 2, `row clocks reuse the same pair, observed ${formats}`)
  } finally {
    Intl.DateTimeFormat = original
  }
})

test('date headings follow locale and today/yesterday boundaries; changed rows remain current', async () => {
  const rows = [message('old', '2026-10-15T12:00:00'), message('new', '2026-10-16T12:00:00')]
  const headings = (day: string, locale: string) => buildFeedItems(rows, locale, new Date(day))
    .filter((item) => item.kind === 'date').map((item) => item.label)
  assert.deepEqual(headings('2026-10-16T12:00:00', 'en-GB'), ['Yesterday', 'Today'])
  await i18n.loadLanguages('cs')
  assert.deepEqual(headings('2026-10-16T12:00:00', 'cs'), ['Včera', 'Dnes'])
  assert.equal(headings('2026-10-17T12:00:00', 'en-GB')[1], 'Yesterday')
  const edited = { ...rows[1]!, content: 'Edited' }
  const rebuilt = buildFeedItems([rows[0]!, edited], 'en-GB')
  assert.equal(rebuilt.at(-1)?.kind === 'message' && (rebuilt.at(-1) as { message: ThreadMessageRecord }).message, edited)
})
