import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAxisDate, formatNumber, formatTemporal } from '../src/components/features/dashboards/widget-format'

test('dashboard widget numbers and dates respect the active locale', () => {
  assert.match(formatNumber(1234.5, undefined, 'de-DE'), /1\.234,5/)
  assert.match(formatNumber(1234.5, undefined, 'en-US'), /1,234\.5/)
  assert.notEqual(formatTemporal('2026-09-27T13:45:00.000Z', 'de-DE'), formatTemporal('2026-09-27T13:45:00.000Z', 'en-US'))
  assert.notEqual(formatAxisDate('2026-09-27', 'de-DE'), formatAxisDate('2026-09-27', 'en-US'))
})
