import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAxisDate, formatNumber, formatTemporal, tableLinkHref } from '../src/components/features/dashboards/widget-format'

test('dashboard widget numbers and dates respect the active locale', () => {
  assert.match(formatNumber(1234.5, undefined, 'de-DE'), /1\.234,5/)
  assert.match(formatNumber(1234.5, undefined, 'en-US'), /1,234\.5/)
  assert.notEqual(formatTemporal('2026-09-27T13:45:00.000Z', 'de-DE'), formatTemporal('2026-09-27T13:45:00.000Z', 'en-US'))
  assert.notEqual(formatAxisDate('2026-09-27', 'de-DE'), formatAxisDate('2026-09-27', 'en-US'))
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
