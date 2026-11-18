import assert from 'node:assert/strict'
import test from 'node:test'

import type { TableFieldPredicate, TablePredicate, TableQuery } from '@nessie/schemas'
import i18n from '../src/i18n/i18n'
import { formatDate } from '../src/components/features/tables/grid/cell-format'
import {
  answerLine, answersInPanel, conditionPhrase, plainText, readBack, type SentenceContext,
} from '../src/components/features/tables/query/sentence'
import { OTHER_TABLES, venueFields } from './support/tables-query'

// The read-back sentence is built from the query document alone, in the
// reader's language, from whole translated phrases.

const context = (locale: string): SentenceContext => ({ fields: venueFields(), otherTables: OTHER_TABLES, locale })
const leaf = (predicate: { field: string; op: TableFieldPredicate['op'] } & Record<string, unknown>): TablePredicate =>
  ({ kind: 'predicate', ...predicate } as TablePredicate)

const foodInYork: TablePredicate = { kind: 'and', items: [
  leaf({ field: 'category', op: 'eq', value: 'food' }),
  leaf({ field: 'town', op: 'eq', value: 'York', caseInsensitive: true }),
  leaf({ field: 'email', op: 'isNotNull' }),
] }
const countFoodInYork: TableQuery = { version: '0', mode: 'aggregate', from: 'venues', where: foodInYork,
  dimensions: [], metrics: [{ id: 'n', op: 'count' }], take: 1 }

test('the plan\'s own example reads back word for word in en-GB', async () => {
  await i18n.changeLanguage('en-GB')
  const parts = readBack(countFoodInYork, context('en-GB'))
  assert.equal(plainText(parts),
    'This will count the rows where Category is Food, Town is York and Email is filled in.')
  assert.deepEqual(parts.filter((part) => part.strong).map((part) => part.text), ['This will count the rows'])
})

test('every operator of every kind has its phrase in en-GB', async () => {
  await i18n.changeLanguage('en-GB')
  const say = (predicate: TablePredicate) => conditionPhrase(predicate, context('en-GB'))
  const cases: Array<[TablePredicate, string]> = [
    [leaf({ field: 'town', op: 'eq', value: 'York' }), 'Town is York (matching capitals)'],
    [leaf({ field: 'town', op: 'ne', value: 'York', caseInsensitive: true }), 'Town is not York'],
    [leaf({ field: 'name', op: 'contains', value: 'kettle', caseInsensitive: true }), 'Name contains “kettle”'],
    [leaf({ field: 'name', op: 'startsWith', value: 'The', caseInsensitive: true }), 'Name starts with “The”'],
    [leaf({ field: 'seats', op: 'gt', value: 40 }), 'Seats is more than 40'],
    [leaf({ field: 'seats', op: 'gte', value: 40 }), 'Seats is at least 40'],
    [leaf({ field: 'seats', op: 'lt', value: 40 }), 'Seats is less than 40'],
    [leaf({ field: 'seats', op: 'lte', value: 40 }), 'Seats is at most 40'],
    [{ kind: 'and', items: [leaf({ field: 'seats', op: 'gte', value: 20 }), leaf({ field: 'seats', op: 'lte',
      value: 80 })] }, 'Seats is between 20 and 80'],
    [leaf({ field: 'email', op: 'isNull' }), 'Email is blank'],
    [leaf({ field: 'email', op: 'isNotNull' }), 'Email is filled in'],
    [leaf({ field: 'researched', op: 'eq', value: true }), 'Researched is yes'],
    [leaf({ field: 'researched', op: 'eq', value: false }), 'Researched is no'],
    [leaf({ field: 'category', op: 'in', values: ['food', 'drink'] }), 'Category is any of Food or Drink'],
    [leaf({ field: 'category', op: 'notIn', values: ['events'] }), 'Category is none of Events'],
    [leaf({ field: 'opened', op: 'inLast', amount: 30, unit: 'day' }), 'Opened is in the last 30 days'],
    [leaf({ field: 'opened', op: 'inLast', amount: 1, unit: 'week' }), 'Opened is in the last week'],
    [leaf({ field: 'opened', op: 'inCurrent', unit: 'week' }), 'Opened is this week'],
    [leaf({ field: 'opened', op: 'inCurrent', unit: 'month' }), 'Opened is this month'],
    [leaf({ field: 'opened', op: 'inPrevious', unit: 'month' }), 'Opened is last month'],
    [leaf({ field: 'email', op: 'inTable', table: 'protected', column: 'email', caseInsensitive: true }),
      'Email is in Protected accounts'],
    [leaf({ field: 'email', op: 'notInTable', table: 'protected', column: 'email', caseInsensitive: true }),
      'Email is not in Protected accounts'],
    [{ kind: 'not', item: leaf({ field: 'email', op: 'isNull' }) }, 'not (Email is blank)'],
    [{ kind: 'or', items: [leaf({ field: 'category', op: 'eq', value: 'food' }),
      leaf({ field: 'category', op: 'eq', value: 'drink' })] }, '(Category is Food or Category is Drink)'],
  ]
  for (const [predicate, expected] of cases) assert.equal(say(predicate), expected)
  assert.equal(say(leaf({ field: 'opened', op: 'eq', value: '2026-11-01' })),
    `Opened is ${formatDate('2026-11-01', 'en-GB')}`, 'a date is written the way the grid writes it')
})

test('a records plan says its search, sort and lead; a summary says its groups', async () => {
  await i18n.changeLanguage('en-GB')
  const rows: TableQuery = { version: '0', mode: 'records', from: 'venues', search: 'quay',
    order: [{ by: 'seats', dir: 'desc' }, { by: 'name', dir: 'asc' }], take: 200 }
  assert.equal(plainText(readBack(rows, context('en-GB'))), 'This will show the rows. Only rows with “quay” in '
    + 'a text column. Sorted by Seats, largest first and Name A to Z.')
  const summary: TableQuery = { version: '0', mode: 'aggregate', from: 'venues', dimensions: [{ kind: 'field',
    field: 'town' }, { kind: 'timeBucket', field: 'opened', grain: 'month', id: 'opened_month' }],
  metrics: [{ id: 'm1', op: 'count' }, { id: 'm2', op: 'sum', field: 'seats' }], take: 1000 }
  assert.equal(plainText(readBack(summary, context('en-GB'))), 'This will work out the number of rows and the total '
    + 'of Seats. One line for each Town and Opened, by month.')
})

test('a count or a total with no grouping answers in the panel; the line stays in words', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(answersInPanel(countFoodInYork), true)
  assert.equal(answersInPanel({ ...countFoodInYork, metrics: [{ id: 'a', op: 'avg', field: 'seats' }] }), false)
  assert.equal(answersInPanel({ ...countFoodInYork, dimensions: [{ kind: 'field', field: 'town' }] }), false)
  const result = { mode: 'aggregate' as const, groups: [{ n: 434 }], total: 1, truncated: false,
    anchor: '2026-11-17T09:00:00Z', columns: [] }
  const line = answerLine(countFoodInYork, result, context('en-GB'))
  assert.equal(line && plainText(line), '434 rows where Category is Food, Town is York and Email is filled in.')
  assert.deepEqual(line?.filter((part) => part.strong).map((part) => part.text), ['434 rows'])
  const filled: TableQuery = { version: '0', mode: 'aggregate', from: 'venues', dimensions: [], take: 1,
    metrics: [{ id: 'f', op: 'count', where: leaf({ field: 'email', op: 'isNotNull' }) }] }
  const one = answerLine(filled, { ...result, groups: [{ f: 1 }] }, context('en-GB'))
  assert.equal(one && plainText(one), '1 row with a value in Email.')
})

test('Czech reads the same plan in its own words and plural forms', async () => {
  await i18n.changeLanguage('cs')
  try {
    const fields = context('cs')
    // Czech keeps "a" on the next word's line with a no-break space.
    assert.equal(plainText(readBack(countFoodInYork, fields)).replace(/\u00a0/g, ' '),
      'Spočítají se řádky, kde Category je Food, Town je York a Email je vyplněné.')
    assert.equal(conditionPhrase(leaf({ field: 'opened', op: 'inLast', amount: 3, unit: 'day' }), fields),
      'Opened je za poslední 3 dny')
    assert.equal(conditionPhrase(leaf({ field: 'opened', op: 'inLast', amount: 5, unit: 'day' }), fields),
      'Opened je za posledních 5 dní')
    const result = { mode: 'aggregate' as const, groups: [{ n: 3 }], total: 1, truncated: false,
      anchor: '2026-11-17T09:00:00Z', columns: [] }
    const line = answerLine(countFoodInYork, result, fields)
    assert.equal(line?.[0]?.text, '3 řádky')
  } finally {
    await i18n.changeLanguage('en-GB')
  }
})

test('after Run, the read-back says what the grid now shows, from the same query', async () => {
  await i18n.changeLanguage('en-GB')
  const rows: TableQuery = { version: '0', mode: 'records', from: 'venues', take: 200,
    where: leaf({ field: 'town', op: 'eq', value: 'Saltwick', caseInsensitive: true }) }
  const parts = readBack(rows, context('en-GB'), 'shown')
  assert.equal(plainText(parts), 'Showing the rows where Town is Saltwick.')
  assert.deepEqual(parts.filter((part) => part.strong).map((part) => part.text), ['Showing the rows'])
  const grouped: TableQuery = { ...countFoodInYork, dimensions: [{ kind: 'field', field: 'town' }] }
  assert.equal(plainText(readBack(grouped, context('en-GB'), 'shown')), 'Showing the number of rows where Category '
    + 'is Food, Town is York and Email is filled in. One line for each Town.')
  await i18n.changeLanguage('de')
  assert.match(plainText(readBack(rows, context('de'), 'shown')), /^Angezeigt werden die Zeilen, bei denen /)
  await i18n.changeLanguage('en-GB')
})
