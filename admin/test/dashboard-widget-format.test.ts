import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SERIES_COLOR_COUNT, formatAxisDate, formatAxisNumber, formatNumber, formatTemporal, markColor, seriesColor,
  tableLinkHref,
} from '../src/components/features/dashboards/widget-format'

test('dashboard widget numbers and dates respect the active locale', () => {
  assert.match(formatNumber(1234.5, undefined, 'de-DE'), /1\.234,5/)
  assert.match(formatNumber(1234.5, undefined, 'en-US'), /1,234\.5/)
  assert.notEqual(formatTemporal('2026-09-27T13:45:00.000Z', 'de-DE'), formatTemporal('2026-09-27T13:45:00.000Z', 'en-US'))
  assert.notEqual(formatAxisDate('2026-09-27', 'de-DE'), formatAxisDate('2026-09-27', 'en-US'))
})

test('a cell date says its year only when it is not this one', () => {
  const thisYear = new Date().getFullYear()
  assert.doesNotMatch(formatTemporal(`${thisYear}-03-04T10:15:00.000Z`, 'en-GB'), new RegExp(String(thisYear)))
  assert.match(formatTemporal(`${thisYear}-03-04T10:15:00.000Z`, 'en-GB'), /4 Mar/)
  assert.match(formatTemporal(`${thisYear - 2}-03-04T10:15:00.000Z`, 'en-GB'), new RegExp(String(thisYear - 2)))
  assert.equal(formatTemporal('not a date', 'en-GB'), 'not a date')
})

test('every tick of one axis is written the same way', () => {
  // The axis reaches ten thousand, so its small ticks are shortened with its large ones.
  // The locale picks the suffix's case ("21K" in the US, "21k" in Britain).
  assert.match(formatAxisNumber(21_000, undefined, 'en-GB', 21_000), /^21k$/i)
  assert.match(formatAxisNumber(7_000, undefined, 'en-GB', 21_000), /^7k$/i)
  assert.equal(formatAxisNumber(0, undefined, 'en-GB', 21_000), '0')
  // Below it, every tick is written in full.
  assert.equal(formatAxisNumber(7_000, undefined, 'en-GB', 9_000), '7,000')
  assert.match(formatAxisNumber(7_000, { kind: 'currency', currency: 'GBP' }, 'en-GB', 21_000), /^£7K$/i)
  // A format that is not a plain count keeps its own shape whatever the scale.
  assert.equal(formatAxisNumber(0.25, { kind: 'percent' }, 'en-GB', 50_000), '25%')
})

test('series take the fixed palette in order and a mark never borrows the accent fill', () => {
  assert.equal(SERIES_COLOR_COUNT, 8)
  assert.equal(seriesColor(0), 'var(--chart-1)')
  assert.equal(seriesColor(7), 'var(--chart-8)')
  const palette = Array.from({ length: SERIES_COLOR_COUNT }, (_, index) => seriesColor(index))
  assert.equal(new Set(palette).size, SERIES_COLOR_COUNT)
  assert.equal(markColor('neutral'), 'var(--chart-1)')
  assert.equal(markColor('accent'), 'var(--chart-1)')
  assert.equal(markColor('danger'), 'var(--danger)')
})

test('table links accept absolute web URLs and refuse executable, relative and credential-bearing values', () => {
  assert.equal(tableLinkHref('https://unlikeotherai.sentry.io/issues/123/?ref=dashboard'),
    'https://unlikeotherai.sentry.io/issues/123/?ref=dashboard')
  assert.equal(tableLinkHref('http://localhost:5455/issues/123'), 'http://localhost:5455/issues/123')
  for (const value of [null, 123, false, '', '/issues/123', '//sentry.io/issues/123', 'javascript:alert(1)',
    'java\nscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd',
    'https://user:secret@sentry.io/issues/123', 'not a URL']) {
    assert.equal(tableLinkHref(value), null)
  }
})
