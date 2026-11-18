import assert from 'node:assert/strict'
import test from 'node:test'

import { checkQueryText, queryText, type CodeContext } from '../src/components/features/tables/query/code-problems'
import i18n from '../src/i18n/i18n'
import { OTHER_TABLES, venueFields } from './support/tables-query'

// Edit as code: every problem is a sentence with what is allowed, and a
// document with any problem does not apply.

const context: CodeContext = { tableKey: 'venues', fields: venueFields(), otherTables: OTHER_TABLES, locale: 'en-GB' }
const check = (document: unknown) => checkQueryText(JSON.stringify(document), context)
const problems = (document: unknown): string[] => {
  const result = check(document)
  return result.ok ? [] : result.problems
}

test('a valid document applies as it is', async () => {
  await i18n.changeLanguage('en-GB')
  const document = { version: '0', mode: 'records', from: 'venues', where: { kind: 'predicate', field: 'email',
    op: 'notInTable', table: 'protected', column: 'email' }, take: 200 }
  const result = check(document)
  assert.equal(result.ok, true)
  assert.deepEqual(result.ok ? JSON.parse(queryText(result.query)) : null, document)
})

test('a column that does not exist names the table\'s columns', async () => {
  await i18n.changeLanguage('en-GB')
  assert.deepEqual(problems({ version: '0', mode: 'records', from: 'venues', take: 200,
    where: { kind: 'predicate', field: 'emial', op: 'isNull' } }), [
    'There is no column called “emial” (at /where/field). This table has: name, town, category, email, seats, '
      + 'spend, opened, seen and researched.',
  ])
})

test('an operator that does not suit its column, another table, and a lookup into nothing', async () => {
  await i18n.changeLanguage('en-GB')
  assert.deepEqual(problems({ version: '0', mode: 'aggregate', from: 'stock', dimensions: [
    { kind: 'timeBucket', field: 'town', grain: 'month', id: 'town_month' }],
  metrics: [{ id: 'm1', op: 'sum', field: 'name' }], take: 10,
  where: { kind: 'and', items: [{ kind: 'predicate', field: 'seats', op: 'contains', value: '4' },
    { kind: 'predicate', field: 'email', op: 'inTable', table: 'blocked', column: 'email' }] } }), [
    'This is written for another table. Use “venues” after "from".',
    'At /where/items/0/field, Seats holds no text, so it can\'t contain or start with words.',
    'At /dimensions/0/field, Town holds no dates, so it can\'t be read by day, week or month.',
    'At /metrics/0/field, Name holds no numbers, so it can\'t be added up or averaged.',
    'There is no table called “blocked” you can look in (at /where/items/1/table). Your other tables: protected.',
  ])
})

test('a document that is not one names where and what is allowed', async () => {
  await i18n.changeLanguage('en-GB')
  assert.deepEqual(checkQueryText('{ "version": "0", ', context),
    { ok: false, problems: ['This isn\'t valid JSON. Check the brackets, the commas and the quotation marks.'] })
  assert.deepEqual(problems({ version: '0', mode: 'rows', from: 'venues', take: 10 }),
    ['At /mode, use one of: records and aggregate.'])
  assert.ok(problems({ version: '0', mode: 'records', from: 'venues' }).includes('Something is missing at /take.'))
})
