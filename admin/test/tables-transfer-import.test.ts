import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import type { TableImportProposal, TableImportSkippedRow } from '@nessie/schemas'
import i18n from '../src/i18n/i18n'
import { importFailureMessage, importFailureSentence, isImportableName } from
  '../src/components/features/tables/transfer/import-failure'
import {
  columnDefinition, defaultTargets, draftProblems, draftsFromProposal, intoTableMapping, newTableMapping,
  tableNameFromFile, typesFor, unmatchedCount,
} from '../src/components/features/tables/transfer/import-mapping'
import { csvField, skippedRowsCsv, skippedRowsFileName } from '../src/components/features/tables/transfer/skipped-csv'
import { skippedReason } from '../src/components/features/tables/transfer/skipped-reason'
import { column, VENUE_COLUMNS } from './support/tables-query'

// What the import screen sends: include, rename, type change, and into a table that exists.

const byPlace = (number: number) => `Sloupec ${number}`

const PAGE = '7f000000-0000-4000-8000-000000000001'
const proposal: TableImportProposal = {
  source: { kind: 'page', id: PAGE, name: 'Venues master.xlsx', format: 'xlsx' },
  sheets: ['Venues', 'Notes'], sheet: 'Venues', rowCount: 4_340, firstRowIsHeadings: true,
  columns: [
    { source: 0, heading: 'Venue name', name: 'Venue name', key: 'venue_name', kind: 'text', options: { format: 'plain' },
      reason: 'text', samples: ['The Copper Kettle', 'Gull & Anchor', 'Saltwick Hall'] },
    { source: 1, heading: 'Seats', name: 'Seats', key: 'seats', kind: 'integer', options: { unit: 'seats' },
      reason: 'every_value_integer', samples: ['40', '120', '64'] },
    { source: 2, heading: 'Category', name: 'Category', key: 'category', kind: 'enum',
      options: { choices: [{ code: 'food', label: 'Food' }, { code: 'drink', label: 'Drink' }] },
      reason: 'few_repeating_values', samples: ['Food', 'Drink', 'Food'] },
    { source: 3, heading: 'E-mail', name: 'E-mail', key: 'e_mail', kind: 'text', options: { format: 'email' },
      reason: 'every_value_email', samples: ['a@example.test'] },
  ],
}

test('a new table imports every included column under the name and type chosen', () => {
  const drafts = draftsFromProposal(proposal, byPlace)
  assert.deepEqual(drafts.map((draft) => draft.type), ['text', 'integer', 'enum', 'email'])
  assert.deepEqual(drafts.map((draft) => draft.include), [true, true, true, true])
  // Untouched: the proposal's names, keys and options go back as they came.
  assert.deepEqual(newTableMapping(drafts), [
    { source: 0, heading: 'Venue name', column: { name: 'Venue name', key: 'venue_name', kind: 'text',
      options: { format: 'plain' } } },
    { source: 1, heading: 'Seats', column: { name: 'Seats', key: 'seats', kind: 'integer', options: { unit: 'seats' } } },
    { source: 2, heading: 'Category', column: { name: 'Category', key: 'category', kind: 'enum',
      options: { choices: [{ code: 'food', label: 'Food' }, { code: 'drink', label: 'Drink' }] } } },
    { source: 3, heading: 'E-mail', column: { name: 'E-mail', key: 'e_mail', kind: 'text', options: { format: 'email' } } },
  ])
  // Left out, renamed (the server makes a new key), and changed in type.
  const edited = drafts.map((draft) => draft.source === 3 ? { ...draft, include: false }
    : draft.source === 0 ? { ...draft, name: '  Name ' }
      : draft.source === 1 ? { ...draft, type: 'decimal' as const } : draft)
  const mapping = newTableMapping(edited)
  assert.equal(mapping.length, 3)
  assert.deepEqual(mapping[0], { source: 0, heading: 'Venue name', column: { name: 'Name', kind: 'text',
    options: { format: 'plain' } } })
  // A whole number made a Number loses the whole number's options: they belong to its kind.
  assert.deepEqual(mapping[1], { source: 1, heading: 'Seats', column: { name: 'Seats', key: 'seats', kind: 'decimal' } })
  const asText = columnDefinition({ ...drafts[2]!, type: 'multiline' })
  assert.deepEqual(asText, { name: 'Category', key: 'category', kind: 'text', options: { format: 'multiline' } })
})

test('Choice is offered only where the file gave its choices', () => {
  const [name, , category] = draftsFromProposal(proposal, byPlace)
  assert.equal(typesFor(name!).includes('enum'), false)
  assert.equal(typesFor(category!).includes('enum'), true)
})

test('a missing or repeated name is refused in place, and a left-out column never counts', () => {
  const drafts = draftsFromProposal(proposal, byPlace)
  const problems = draftProblems(drafts.map((draft) => draft.source === 1 ? { ...draft, name: ' ' }
    : draft.source === 2 ? { ...draft, name: 'venue NAME' } : draft.source === 3 ? { ...draft, include: false, name: '' }
      : draft))
  assert.deepEqual([...problems], [[1, 'name'], [2, 'repeated']])
})

test('into a table that exists, each file column takes the column of the same key or name, once', () => {
  const drafts = draftsFromProposal(proposal, byPlace)
  const targets = defaultTargets(drafts, VENUE_COLUMNS)
  assert.deepEqual([...targets], [
    [0, { kind: 'skip' }], [1, { kind: 'into', key: 'seats' }], [2, { kind: 'into', key: 'category' }],
    [3, { kind: 'skip' }],
  ])
  targets.set(3, { kind: 'into', key: 'email' })
  targets.set(0, { kind: 'new' })
  assert.deepEqual(intoTableMapping(drafts, targets), [
    { source: 0, heading: 'Venue name', column: { name: 'Venue name', key: 'venue_name', kind: 'text',
      options: { format: 'plain' } } },
    { source: 1, heading: 'Seats', into: 'seats' },
    { source: 2, heading: 'Category', into: 'category' },
    { source: 3, heading: 'E-mail', into: 'email' },
  ])
  // Don't import leaves a column out of the mapping altogether.
  targets.set(2, { kind: 'skip' })
  assert.equal(intoTableMapping(drafts, targets).some((entry) => entry.source === 2), false)
})

test('a new table is named after its file, and only CSV and Excel files are taken', () => {
  assert.equal(tableNameFromFile('Venues master.xlsx'), 'Venues master')
  assert.equal(tableNameFromFile('leads.CSV'), 'leads')
  assert.equal(isImportableName('a.tsv'), true)
  assert.equal(isImportableName('old.xls'), false)
  assert.equal(isImportableName('notes.pdf'), false)
})

test('the failures say what happened in the plan\'s words, the row limit from the refusal and the table', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(importFailureSentence('import_too_many_rows', 310_000, 250_000),
    "This file has 310,000 rows; a table holds up to 250,000. Remove rows you don't need, or split the file and "
    + 'import each part into its own table.')
  assert.equal(importFailureSentence('unsupported_file', undefined, 250_000), "This file isn't a CSV or Excel file.")
  assert.equal(importFailureMessage(new ApiClientError('server words', 'unreadable_file', 422), 250_000),
    "We couldn't read this file. Save it again as .xlsx or .csv and try once more.")
  const refused = new ApiClientError('server words', 'import_too_many_rows', 422, { count: 310_000 })
  assert.match(importFailureMessage(refused, 100_000), /^This file has 310,000 rows; a table holds up to 100,000\./)
  await i18n.changeLanguage('de')
  assert.match(importFailureSentence('import_too_many_rows', 310_000, 250_000), /310\.000 Zeilen.*250\.000/)
  await i18n.changeLanguage('en-GB')
})

test('the skipped rows download as a CSV built in the browser, every field safe for a spreadsheet', () => {
  const csv = skippedRowsCsv([
    { row: 12, column: 'Seats', value: 'about 40', reason: 'invalid_value' },
    { row: 30, column: 'Email', value: 'a, "b"', reason: 'invalid_value' },
    { row: 41, column: null, value: '=HYPERLINK("x")', reason: 'duplicate_value' },
  ], { headings: { row: 'Row', column: 'Column', value: 'Value', reason: 'Reason' },
    reason: (row) => row.reason === 'duplicate_value' ? 'Another row already has this value.' : "That doesn't fit." })
  assert.equal(csv, '﻿Row,Column,Value,Reason\r\n12,Seats,about 40,That doesn\'t fit.\r\n'
    + '30,Email,"a, ""b""",That doesn\'t fit.\r\n41,,"\'=HYPERLINK(""x"")",Another row already has this value.\r\n')
  assert.equal(csvField('-1'), "'-1")
  assert.equal(skippedRowsFileName('Venues master.xlsx', 'skipped rows'), 'Venues master skipped rows.csv')
})

test('a file without a heading row names its columns by place, in the person\'s language, and sends no heading', () => {
  const headingless: TableImportProposal = { ...proposal, firstRowIsHeadings: false, columns: proposal.columns
    .slice(0, 2).map((column, index) => ({ ...column, heading: '', name: `Column ${index + 1}`,
      key: `column_${index + 1}` })) }
  const drafts = draftsFromProposal(headingless, byPlace)
  assert.deepEqual(drafts.map((draft) => [draft.label, draft.name]), [['Sloupec 1', 'Sloupec 1'],
    ['Sloupec 2', 'Sloupec 2']])
  const mapping = newTableMapping(drafts.map((draft) => draft.source === 1 ? { ...draft, name: 'Seats' } : draft))
  assert.deepEqual(mapping.map((entry) => [entry.source, entry.heading, 'column' in entry && entry.column.name]),
    [[0, '', 'Sloupec 1'], [1, '', 'Seats']], 'the person may still rename one')
  assert.equal(mapping.some((entry) => 'column' in entry && entry.column.key === 'column_1'), false,
    'a translated name is not the server\'s proposal, so the server makes its key')
  const withHeadings = draftsFromProposal(proposal, byPlace)
  assert.deepEqual(withHeadings.map((draft) => draft.label).slice(0, 2), ['Venue name', 'Seats'])
})

test('the unmatched line counts the file columns nothing matched until each is given a place', () => {
  const drafts = draftsFromProposal(proposal, byPlace)
  const defaults = defaultTargets(drafts, VENUE_COLUMNS)
  const unmatched = drafts.filter((draft) => defaults.get(draft.source)?.kind === 'skip')
  assert.ok(unmatched.length > 0, 'the fixture has a column nothing in Venues matches')
  assert.equal(unmatchedCount(drafts, defaults, defaults), unmatched.length)
  const first = unmatched[0]
  assert.ok(first)
  const chosen = new Map(defaults).set(first.source, { kind: 'new' })
  assert.equal(unmatchedCount(drafts, defaults, chosen), unmatched.length - 1, 'New column counts as chosen')
  const matched = drafts.find((draft) => defaults.get(draft.source)?.kind === 'into')
  if (matched) {
    const dropped = new Map(defaults).set(matched.source, { kind: 'skip' })
    assert.equal(unmatchedCount(drafts, defaults, dropped), unmatched.length,
      'a matched column the person sets to Don\'t import is their choice, not unmatched')
  }
})

test('a skipped row says what its column takes, by the column\'s type', async () => {
  await i18n.changeLanguage('en-GB')
  const columns = [...VENUE_COLUMNS, column('site', 'Site', 'text', { format: 'url' }),
    column('phone', 'Phone', 'text', { format: 'phone' })]
  const why = (key: string | null, reason: TableImportSkippedRow['reason'] = 'invalid_value') =>
    skippedReason({ row: 2, column: key, value: 'x', reason }, columns)
  assert.equal(why('seats'), 'Seats takes whole numbers.')
  assert.equal(why('seats', 'invalid_value_integer'), 'Seats takes whole numbers.')
  assert.equal(why('spend'), 'Spend takes numbers.')
  assert.equal(why('researched'), 'Researched takes yes or no.')
  assert.equal(why('opened'), 'Opened takes a date.')
  assert.equal(why('seen'), 'Seen takes a date and time.')
  assert.equal(why('category', 'unknown_choice'), 'Category takes one of its choices.')
  assert.equal(why('email'), 'Email takes an email address.')
  assert.equal(why('site'), 'Site takes a web address.')
  assert.equal(why('phone'), 'Phone takes a phone number.')
  assert.equal(why('town', 'limit_cell_text'), 'That is longer than Town allows.')
  assert.equal(why('town', 'duplicate_value'), 'Another row already has this value.')
  assert.equal(why('gone'), "That value doesn't fit this column.", 'a column whose type is unknown keeps the generic one')
  assert.equal(why(null), "That value doesn't fit this column.")
  const csv = skippedRowsCsv([{ row: 12, column: 'seats', value: 'about 40', reason: 'invalid_value' }], {
    headings: { row: 'Row', column: 'Column', value: 'Value', reason: 'Reason' },
    column: () => 'Seats', reason: (row) => skippedReason(row, columns) })
  assert.equal(csv, '\ufeffRow,Column,Value,Reason\r\n12,Seats,about 40,Seats takes whole numbers.\r\n')
})
