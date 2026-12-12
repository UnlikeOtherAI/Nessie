import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import i18n from '../src/i18n/i18n'
import { isTableFull, showsBarActions } from '../src/components/features/tables/page-state'
import { gridLoadReason } from '../src/components/features/tables/refusals'
import { COLUMN_TYPE_ICONS } from '../src/components/features/tables/grid/column-types'

// What the Tables pages decide from what the server served.

test('the list\'s page bar offers Import and New table only once the team has a table', () => {
  assert.equal(showsBarActions(0), false, 'the first-time screen\'s own two buttons are the only way in')
  assert.equal(showsBarActions(1), true)
})

test('a table at its row limit is full; one row short is not', () => {
  const detail = (rowCount: number) => ({ table: { rowCount }, limits: { maxRows: 250_000 } }) as Parameters<
    typeof isTableFull>[0]
  assert.equal(isTableFull(detail(249_999)), false)
  assert.equal(isTableFull(detail(250_000)), true)
  assert.equal(isTableFull(detail(250_001)), true)
})

test('a slow read says to narrow the filter only while a filter or a search is on', async () => {
  await i18n.changeLanguage('en-GB')
  const slow = new ApiClientError('server words', 'query_too_slow', 422)
  assert.equal(gridLoadReason(slow, true), 'That took too long. Narrow the filter.')
  assert.equal(gridLoadReason(slow, false), 'That took too long. Try again in a minute.')
  const other = new ApiClientError('server words', 'invalid_cursor', 400)
  assert.equal(gridLoadReason(other, false), gridLoadReason(other, true), 'any other reason reads the same')
  for (const language of ['cs', 'de', 'en-US', 'es', 'fr', 'it']) {
    await i18n.changeLanguage(language)
    assert.notEqual(gridLoadReason(slow, false), gridLoadReason(slow, true), language)
  }
  await i18n.changeLanguage('en-GB')
})

test('numbers carry the hash in the header, the column dialog and the import', () => {
  assert.equal(COLUMN_TYPE_ICONS.integer, 'hash')
  assert.equal(COLUMN_TYPE_ICONS.decimal, 'hash')
})
