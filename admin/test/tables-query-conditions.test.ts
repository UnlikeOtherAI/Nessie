import assert from 'node:assert/strict'
import test from 'node:test'

import { TablePredicateSchema, type TablePredicate } from '@nessie/schemas'
import {
  filterDraftOf, filterPredicate, hasValueEditor, newCondition, opsFor, type Condition, type FilterDraft,
} from '../src/components/features/tables/query/conditions'
import { summaryDraftOf, summaryParts, measureName } from '../src/components/features/tables/query/summary'
import i18n from '../src/i18n/i18n'
import { venueFields } from './support/tables-query'

// The Filter popover's conditions and the predicate they are, both ways:
// "between" is two predicates shown as one, a group is one level deep, and
// anything the popover has no row for is left as code.

const fields = venueFields()
const field = (key: string) => fields.get(key)!
const condition = (key: string, change: Partial<Condition>): Condition => ({ ...newCondition(field(key)), ...change })
const strip = (draft: FilterDraft | null) => JSON.parse(JSON.stringify(draft, (key, value) =>
  key === 'id' ? undefined : value)) as unknown

test('each type offers the plan\'s operators', () => {
  assert.deepEqual(opsFor(field('town')), ['is', 'isNot', 'contains', 'startsWith', 'isBlank', 'isFilledIn', 'inTable',
    'notInTable'])
  assert.deepEqual(opsFor(field('researched')), ['isYes', 'isNo', 'isBlank', 'inTable', 'notInTable'])
  assert.deepEqual(opsFor(field('category')), ['is', 'isAnyOf', 'isNot', 'isBlank', 'inTable', 'notInTable'])
  assert.ok(opsFor(field('opened')).includes('inLast') && opsFor(field('opened')).includes('lastMonth'))
  assert.ok(!opsFor(field('seats')).includes('inLast') && opsFor(field('seats')).includes('between'))
})

test('conditions become one predicate: capitals ignored unless asked, between is two, unfinished left out', () => {
  const draft: FilterDraft = { match: 'all', items: [
    condition('town', { op: 'is', value: 'York' }),
    condition('name', { op: 'contains', value: 'Kettle', matchCapitals: true }),
    condition('seats', { op: 'between', value: '20', to: '80' }),
    condition('category', { op: 'isAnyOf', values: ['food', 'drink'] }),
    condition('opened', { op: 'inLast', amount: '30' }),
    condition('researched', { op: 'isNo' }),
    condition('email', { op: 'notInTable', lookup: { table: 'protected', column: 'email' } }),
    condition('spend', { op: 'moreThan', value: '' }),
  ] }
  const predicate = filterPredicate(draft, fields, 'en-GB')
  assert.deepEqual(predicate, { kind: 'and', items: [
    { kind: 'predicate', field: 'town', op: 'eq', value: 'York', caseInsensitive: true },
    { kind: 'predicate', field: 'name', op: 'contains', value: 'Kettle' },
    { kind: 'predicate', field: 'seats', op: 'gte', value: 20 },
    { kind: 'predicate', field: 'seats', op: 'lte', value: 80 },
    { kind: 'predicate', field: 'category', op: 'in', values: ['food', 'drink'] },
    { kind: 'predicate', field: 'opened', op: 'inLast', amount: 30, unit: 'day' },
    { kind: 'predicate', field: 'researched', op: 'eq', value: false },
    { kind: 'predicate', field: 'email', op: 'notInTable', table: 'protected', column: 'email', caseInsensitive: true },
  ] })
  assert.equal(TablePredicateSchema.safeParse(predicate).success, true)
  assert.equal(filterPredicate({ match: 'all', items: [] }, fields, 'en-GB'), null)
  assert.deepEqual(filterPredicate({ match: 'any', items: [condition('email', { op: 'isBlank' })] }, fields, 'en-GB'),
    { kind: 'predicate', field: 'email', op: 'isNull' }, 'one condition is itself')
})

test('a group nests one level, and between inside "any" is its own "and"', () => {
  const draft: FilterDraft = { match: 'any', items: [
    condition('seats', { op: 'between', value: '20', to: '80' }),
    { kind: 'group', id: 'g', match: 'all', conditions: [
      condition('category', { op: 'is', value: 'food' }),
      condition('town', { op: 'is', value: 'York' }),
    ] },
  ] }
  const predicate = filterPredicate(draft, fields, 'en-GB')
  assert.deepEqual(predicate, { kind: 'or', items: [
    { kind: 'and', items: [{ kind: 'predicate', field: 'seats', op: 'gte', value: 20 },
      { kind: 'predicate', field: 'seats', op: 'lte', value: 80 }] },
    { kind: 'and', items: [{ kind: 'predicate', field: 'category', op: 'eq', value: 'food' },
      { kind: 'predicate', field: 'town', op: 'eq', value: 'York', caseInsensitive: true }] },
  ] })
  const back = filterDraftOf(predicate, fields, 'en-GB')
  assert.equal(back?.match, 'any')
  assert.equal(back?.items[0]?.kind === 'condition' ? back.items[0].op : null, 'between')
  assert.equal(back?.items[1]?.kind, 'group')
  assert.deepEqual(strip(filterDraftOf(filterPredicate(back!, fields, 'en-GB'), fields, 'en-GB')), strip(back),
    'drawing a predicate and building it again gives the same conditions')
})

test('a predicate the popover draws comes back as its conditions, with capitals and lookups kept', () => {
  const predicate: TablePredicate = { kind: 'and', items: [
    { kind: 'predicate', field: 'town', op: 'eq', value: 'York' },
    { kind: 'predicate', field: 'opened', op: 'inCurrent', unit: 'month' },
    { kind: 'predicate', field: 'opened', op: 'inPrevious', unit: 'month' },
    { kind: 'predicate', field: 'email', op: 'inTable', table: 'protected', column: 'email', caseInsensitive: true },
    { kind: 'predicate', field: 'spend', op: 'gt', value: '12.5' },
  ] }
  const draft = filterDraftOf(predicate, fields, 'en-GB')
  const items = (draft?.items ?? []) as Condition[]
  assert.deepEqual(items.map((item) => item.op), ['is', 'thisMonth', 'lastMonth', 'inTable', 'moreThan'])
  assert.equal(items[0]?.matchCapitals, true, 'no caseInsensitive on text means the capitals must match')
  assert.equal(items[3]?.matchCapitals, false)
  assert.deepEqual(items[3]?.lookup, { table: 'protected', column: 'email' })
  assert.equal(items[4]?.value, '12.5')
  assert.equal(filterDraftOf(null, fields, 'en-GB')?.items.length, 0)
})

test('what the popover cannot draw stays as code', () => {
  const deep: TablePredicate = { kind: 'and', items: [{ kind: 'or', items: [
    { kind: 'and', items: [{ kind: 'predicate', field: 'town', op: 'isNull' },
      { kind: 'predicate', field: 'email', op: 'isNull' }] },
    { kind: 'predicate', field: 'seats', op: 'isNull' }] }] }
  assert.equal(filterDraftOf(deep, fields, 'en-GB'), null, 'a group inside a group')
  assert.equal(filterDraftOf({ kind: 'not', item: { kind: 'predicate', field: 'town', op: 'isNull' } }, fields,
    'en-GB'), null)
  assert.equal(filterDraftOf({ kind: 'predicate', field: 'opened', op: 'inLast', amount: 2, unit: 'week' }, fields,
    'en-GB'), null, 'the popover counts the last days only')
  assert.equal(filterDraftOf({ kind: 'predicate', field: 'colour', op: 'isNull' }, fields, 'en-GB'), null)
  assert.equal(filterDraftOf({ kind: 'predicate', field: 'town', op: 'gt', value: 'M' }, fields, 'en-GB'), null)
})

test('Summarise: groups and measures are the aggregate\'s parts, and back', async () => {
  await i18n.changeLanguage('en-GB')
  const parts = summaryParts({ groups: [{ field: 'town', grain: null }, { field: 'opened', grain: 'month' }],
    measures: [{ op: 'count', field: null }, { op: 'filled', field: 'email' }, { op: 'sum', field: 'seats' }] })
  assert.deepEqual(parts, {
    dimensions: [{ kind: 'field', field: 'town' }, { kind: 'timeBucket', field: 'opened', grain: 'month',
      id: 'opened_month' }],
    metrics: [{ id: 'm1', op: 'count' }, { id: 'm2', op: 'count', where: { kind: 'predicate', field: 'email',
      op: 'isNotNull' } }, { id: 'm3', op: 'sum', field: 'seats' }],
  })
  assert.deepEqual(summaryDraftOf(parts)?.measures.map((measure) => measure.op), ['count', 'filled', 'sum'])
  assert.equal(summaryParts({ groups: [], measures: [{ op: 'count', field: null }] }), null,
    'the bar summarises once it groups by something')
  assert.deepEqual(summaryParts({ groups: [], measures: [{ op: 'count', field: null }] }, true)?.dimensions, [],
    'the question builder takes totals with no group')
  assert.equal(measureName({ op: 'filled', field: 'email' }, fields), 'Rows with a value in Email')
  assert.equal(measureName({ op: 'sum', field: 'seats' }, fields), 'Total of Seats')
  assert.equal(summaryDraftOf({ dimensions: [], metrics: [{ id: 'x', op: 'sum', field: 'seats',
    where: { kind: 'predicate', field: 'town', op: 'isNull' } }] }), null,
  'a measure with its own filter stays as code')
})

test('a condition with nothing to compare with ends at its operator, so its remove sits on that line', () => {
  const field = (key: string) => {
    const found = fields.get(key)
    assert.ok(found, key)
    return found
  }
  assert.equal(hasValueEditor('isYes', field('researched')), false)
  assert.equal(hasValueEditor('isNo', field('researched')), false)
  assert.equal(hasValueEditor('isBlank', field('town')), false)
  assert.equal(hasValueEditor('thisWeek', field('opened')), false)
  assert.equal(hasValueEditor('is', field('town')), true)
  assert.equal(hasValueEditor('between', field('seats')), true)
  assert.equal(hasValueEditor('inLast', field('opened')), true)
  assert.equal(hasValueEditor('isAnyOf', field('category')), true)
  assert.equal(hasValueEditor('inTable', field('email')), true)
})
