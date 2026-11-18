import assert from 'node:assert/strict'
import test from 'node:test'

import type { TableActorDisplay, TableChangeKind, TableHistoryEntry } from '@nessie/schemas'
import i18n from '../src/i18n/i18n'
import { historySentence, namedRowIds, type HistoryNames } from
  '../src/components/features/tables/history/history-sentence'
import { historyWhen } from '../src/components/features/tables/history/history-when'
import { VENUE_COLUMNS, column } from './support/tables-query'

// Each history entry is one whole translated sentence naming who, what and
// when, and the row by its first column.

const ASHA: TableActorDisplay = { actor: 'user:a', kind: 'user', id: 'a', name: 'Asha' }
const SCOUT: TableActorDisplay = { actor: 'agent:s', kind: 'agent', id: 's', name: 'Scout' }
const STATUS = column('status', 'Status', 'enum', { choices: [{ code: 'new', label: 'New' },
  { code: 'contacted', label: 'Contacted' }] })
const FAX = { ...column('fax', 'Fax', 'text', { format: 'phone' }), removedAt: '2026-11-17T09:00:00Z' }
const COLUMNS = [...VENUE_COLUMNS, STATUS, FAX]
const byId = (id: string) => COLUMNS.find((candidate) => candidate.id === id) ?? null
const columnId = (key: string) => COLUMNS.find((candidate) => candidate.key === key)!.id

let seq = 0
const entry = (kind: TableChangeKind, detail: TableHistoryEntry['detail'] = {}, rowCount = 0, restorable = false,
  actor = ASHA): TableHistoryEntry => {
  seq += 1
  return { seq, at: '2026-11-18T13:40:00Z', actor, runId: null, tableId: '7b000000-0000-4000-8000-000000000001',
    kind, rowCount, detail, restorable }
}

const names = (locale: string): HistoryNames => ({
  column: byId, rowName: (rowId) => rowId === 'r-1' ? 'The Copper Kettle' : null, actor: '', locale,
  yesNo: { yes: 'Yes', no: 'No' }, blank: i18n.t('tablesTransfer:history.blank'),
  aRow: i18n.t('tablesTransfer:history.aRow'), aColumn: i18n.t('tablesTransfer:history.aColumn'),
})

/** The sentence as the drawer reads it, without the marks for the parts a person presses. */
const say = (item: TableHistoryEntry, locale: string): string => {
  const sentence = historySentence(item, { ...names(locale), actor: item.actor.name ?? '' })
  const count = sentence.values.count
  return i18n.t(`tablesTransfer:history.change.${sentence.key}`, { ...sentence.values,
    ...(typeof count === 'number' ? { formatted: new Intl.NumberFormat(locale).format(count) } : {}) })
    .replace(/<\/?rows?>/g, '')
}

const statusChange = entry('rows.update', { cells: [{ rowId: 'r-1', columnId: columnId('status'), before: 'new',
  after: 'contacted' }], rowIds: ['r-1'] }, 1)
const bulk = entry('rows.update', { cells: [{ rowId: 'r-2', columnId: columnId('status'), before: 'new',
  after: 'contacted' }, { rowId: 'r-3', columnId: columnId('status'), before: null, after: 'contacted' }],
rowIds: Array.from({ length: 120 }, (_, index) => `r-${index}`) }, 120, false, SCOUT)
const removed = entry('column.remove', { columnId: FAX.id }, 0, true, SCOUT)
const deleted = entry('rows.delete', { rowIds: ['r-4', 'r-5'] }, 14, true, SCOUT)

const ALL: Array<[TableHistoryEntry, string]> = [
  [statusChange, 'Asha changed Status of The Copper Kettle: New → Contacted'],
  [bulk, 'Scout changed Status in 120 rows'],
  [removed, 'Scout removed the column Fax'],
  [deleted, 'Scout deleted 14 rows'],
  [entry('rows.update', { cells: [{ rowId: 'r-1', columnId: columnId('town'), before: 'York', after: 'Leeds' },
    { rowId: 'r-1', columnId: columnId('seats'), before: 40, after: 42 }] }, 1), 'Asha changed The Copper Kettle'],
  [entry('rows.update', { where: { kind: 'predicate', field: 'town', op: 'eq', value: 'York' } }, 300),
    'Asha changed 300 rows'],
  [entry('rows.update', { cells: [{ rowId: 'r-9', columnId: columnId('email'), before: null, after: 'a@b.test' }] }, 1),
    'Asha changed Email of a row: blank → a@b.test'],
  [entry('rows.insert', { rowIds: ['r-1'] }, 1), 'Asha added The Copper Kettle'],
  [entry('rows.insert', { rowIds: ['r-1', 'r-2'] }, 2), 'Asha added 2 rows'],
  [entry('rows.delete', { rowIds: ['r-1'] }, 1), 'Asha deleted 1 row'],
  [entry('rows.restore', { rowIds: ['r-4'] }, 3), 'Asha restored 3 rows'],
  [entry('import', { importId: '7f000000-0000-4000-8000-000000000009' }, 4_318), 'Asha imported 4,318 rows'],
  [entry('table.create'), 'Asha created this table'],
  [entry('table.update', { fields: { name: { before: 'Venue', after: 'Venues' } } }), 'Asha renamed the table to Venues'],
  [entry('table.update', { fields: { description: { before: '', after: 'One venue' } } }),
    "Asha changed the table's settings"],
  [entry('table.delete'), 'Asha deleted the table'],
  [entry('table.restore'), 'Asha restored the table'],
  [entry('column.add', { columnId: columnId('status') }), 'Asha added the column Status'],
  [entry('column.update', { columnId: columnId('town'), fields: { name: { before: 'City', after: 'Town' } } }),
    'Asha renamed the column City to Town'],
  [entry('column.update', { columnId: columnId('seats'), fields: { kind: { before: 'decimal', after: 'integer' } } }),
    'Asha changed the column Seats'],
  [entry('column.update', { fields: { order: { before: [], after: [] } } }), 'Asha reordered the columns'],
  [entry('column.restore', { columnId: FAX.id }), 'Asha restored the column Fax'],
]

/** A column purged after 30 days: the history keeps its id, and nothing names it any more. */
const PURGED = '7e000000-0000-4000-8000-0000000000ee'
const PURGED_CHANGES: Array<[TableHistoryEntry, string, string]> = [
  [entry('column.remove', { columnId: PURGED }, 0, false, SCOUT), 'Scout removed a column', 'Scout odebral(a) sloupec'],
  [entry('column.add', { columnId: PURGED }), 'Asha added a column', 'Asha přidal(a) sloupec'],
  [entry('column.update', { columnId: PURGED, fields: { kind: { before: 'text', after: 'integer' } } }),
    'Asha changed a column', 'Asha změnil(a) sloupec'],
  [entry('column.restore', { columnId: PURGED }), 'Asha restored a column', 'Asha obnovil(a) sloupec'],
]

test('a column whose name is gone reads "removed a column", in every locale', async () => {
  for (const [item, english, czech] of PURGED_CHANGES) {
    await i18n.changeLanguage('en-GB')
    assert.equal(say(item, 'en-GB'), english, item.kind)
    await i18n.changeLanguage('cs')
    assert.equal(say(item, 'cs'), czech, item.kind)
  }
  for (const locale of ['de', 'en-US', 'es', 'fr', 'it']) {
    await i18n.changeLanguage(locale)
    for (const [item] of PURGED_CHANGES) {
      const text = say(item, locale)
      assert.ok(!text.includes('history.change') && !text.includes('{{'), `${locale} ${item.kind}: ${text}`)
      assert.equal(text.includes(i18n.t('tablesTransfer:history.aColumn')), true,
        `${locale} ${item.kind} names "a column" once: ${text}`)
      assert.equal(text.split(i18n.t('tablesTransfer:history.aColumn')).length, 2, `${locale}: ${text}`)
    }
  }
  await i18n.changeLanguage('en-GB')
})

test('every change kind reads as one sentence in en-GB, naming the row by its first column', async () => {
  await i18n.changeLanguage('en-GB')
  for (const [item, sentence] of ALL) assert.equal(say(item, 'en-GB'), sentence, item.kind)
})

test('the same changes read as whole Czech sentences, not English word order', async () => {
  await i18n.changeLanguage('cs')
  assert.equal(say(statusChange, 'cs'), 'Asha změnil(a) Status u The Copper Kettle: New → Contacted')
  assert.equal(say(bulk, 'cs'), 'Scout změnil(a) Status v 120 řádcích')
  assert.equal(say(removed, 'cs'), 'Scout odebral(a) sloupec Fax')
  assert.equal(say(deleted, 'cs'), 'Scout smazal(a) 14 řádků')
  for (const [item] of ALL) {
    const text = say(item, 'cs')
    assert.ok(text && !text.includes('history.change'), `${item.kind}: ${text}`)
    assert.doesNotMatch(text, / changed | deleted | added /, item.kind)
  }
  await i18n.changeLanguage('en-GB')
})

test('the name opens its row, many rows offer Show these rows, and deleted rows and columns offer Restore', () => {
  const look = (item: TableHistoryEntry) => historySentence(item, { ...names('en-GB'), actor: 'x' })
  assert.equal(look(statusChange).rowId, 'r-1')
  const shown = look(bulk).showRows
  assert.equal(shown?.where.kind, 'predicate')
  assert.equal(shown?.where.kind === 'predicate' && 'values' in shown.where ? shown.where.values.length : 0, 100)
  const byFilter = look(entry('rows.update', { where: { kind: 'predicate', field: 'town', op: 'eq', value: 'York' },
    search: 'kettle' }, 300)).showRows
  assert.deepEqual(byFilter, { where: { kind: 'predicate', field: 'town', op: 'eq', value: 'York' }, search: 'kettle' })
  assert.deepEqual(look(deleted).restore, { kind: 'rows', ids: ['r-4', 'r-5'] })
  assert.deepEqual(look(removed).restore, { kind: 'column', columnId: FAX.id })
  // Once restored, or past 30 days, there is nothing to restore.
  assert.equal(look({ ...deleted, restorable: false }).restore, undefined)
  assert.deepEqual(namedRowIds([statusChange, bulk, entry('rows.insert', { rowIds: ['r-7'] }, 1)]), ['r-1', 'r-7'])
})

test('a change today shows its time, yesterday says so, and older ones their date', async () => {
  await i18n.changeLanguage('en-GB')
  const now = Date.parse('2026-11-18T15:00:00')
  assert.equal(historyWhen('2026-11-18T13:40:00', 'en-GB', now), '13:40')
  assert.equal(historyWhen('2026-11-17T09:00:00', 'en-GB', now), 'yesterday')
  assert.equal(historyWhen('2026-11-02T09:00:00', 'en-GB', now), '2 November')
})
