import assert from 'node:assert/strict'
import test from 'node:test'
import { deepWaterSourcesCsv } from './deepwater-report-import.js'

const reference = (title: string) => ({ title, url: 'https://example.com/source', accessedAt: '2026-11-13' })

test('sources CSV neutralizes spreadsheet formulas without changing the original references', () => {
  for (const prefix of ['', ' ', '\t', '\r\n', '\u0000', '\u001b', '\ufeff', '\u200b']) {
    for (const operator of ['=', '+', '-', '@']) {
      const title = `${prefix}${operator}SUM(1,2)`
      const input = reference(title)
      const original = structuredClone(input)
      assert.equal(deepWaterSourcesCsv([input]),
        `title,url,accessed_at\r\n"'${title}",https://example.com/source,2026-11-13\r\n`)
      assert.deepEqual(input, original)
    }
  }
})

test('sources CSV quotes embedded quotes/newlines and leaves ordinary references exact', () => {
  assert.equal(deepWaterSourcesCsv([reference('=HYPERLINK("https://example.com")\nNext line')]),
    'title,url,accessed_at\r\n"\'=HYPERLINK(""https://example.com"")\nNext line",https://example.com/source,2026-11-13\r\n')
  assert.equal(deepWaterSourcesCsv([reference('Study, "quoted"\r\nsecond line'), reference('Výsledek')]),
    'title,url,accessed_at\r\n"Study, ""quoted""\r\nsecond line",https://example.com/source,2026-11-13\r\n'
    + 'Výsledek,https://example.com/source,2026-11-13\r\n')
  assert.equal(deepWaterSourcesCsv([]), 'title,url,accessed_at\r\n')
})

test('sources CSV neutralizes leading control characters even without a formula operator', () => {
  for (const prefix of ['\t', '\u0000', '\u001b', '\ufeff']) {
    assert.equal(deepWaterSourcesCsv([reference(`${prefix}Title`)]),
      `title,url,accessed_at\r\n'${prefix}Title,https://example.com/source,2026-11-13\r\n`)
  }
})
