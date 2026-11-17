import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { TABLE_QUERY_LIMITS } from '@nessie/schemas'

import { validatePredicate, validateQuery } from '../src/index.js'
import { protectedCatalog, venuesCatalog } from './support/query-catalog.js'

// The validator, table-driven: every rule and limit in
// docs/plans/2026-11-17-team-databases/data-and-queries.md, each refusal's
// code, JSON pointer and alternatives.

const venues = venuesCatalog()
const protectedList = protectedCatalog()
const others = [protectedList]

const VENUE_FIELDS = ['name', 'email', 'city', 'status', 'seats', 'spend', 'vip', 'opened', 'visited',
  'id', 'created_at', 'updated_at', 'created_by', 'updated_by']
const PROTECTED_FIELDS = ['email', 'seats', 'id', 'created_at', 'updated_at', 'created_by', 'updated_by']

const records = (extra: Record<string, unknown> = {}) => ({ version: '0', mode: 'records', from: 'venues', take: 50,
  ...extra })
const aggregate = (extra: Record<string, unknown> = {}) => ({ version: '0', mode: 'aggregate', from: 'venues',
  take: 50, dimensions: [], metrics: [{ id: 'n', op: 'count' }], ...extra })
const where = (predicate: Record<string, unknown>) => records({ where: { kind: 'predicate', ...predicate } })
const leaf = (field: string, op: string, rest: Record<string, unknown> = {}) =>
  ({ kind: 'predicate', field, op, ...rest })

type Expected = { code: string; path: string; alternatives?: string[] }
type Case = { name: string; query: unknown; refusals: Expected[]; otherTables?: typeof others }

const CASES: Case[] = [
  { name: 'a query that keeps every rule', refusals: [], query: records({
    select: ['name', 'email', 'id', 'created_at'], search: 'brno',
    where: { kind: 'and', items: [
      leaf('email', 'contains', { value: '@', caseInsensitive: true }),
      leaf('status', 'in', { values: ['open'] }),
      leaf('seats', 'gte', { value: 10 }),
      leaf('spend', 'lt', { value: '12.50' }),
      leaf('vip', 'eq', { value: true }),
      leaf('opened', 'inCurrent', { unit: 'month' }),
      leaf('visited', 'inLast', { amount: 30, unit: 'day' }),
      leaf('email', 'notInTable', { table: 'protected', column: 'email', caseInsensitive: true }),
      { kind: 'not', item: leaf('city', 'isNull') }] },
    order: [{ by: 'name', dir: 'asc' }, { by: 'created_at', dir: 'desc' }] }) },
  { name: 'an unknown field', query: where({ field: 'emial', op: 'isNull' }),
    refusals: [{ code: 'unknown_field', path: '/where/field', alternatives: VENUE_FIELDS }] },
  { name: 'an unknown selected field', query: records({ select: ['name', 'phone'] }),
    refusals: [{ code: 'unknown_field', path: '/select/1', alternatives: VENUE_FIELDS }] },
  { name: 'a field selected twice', query: records({ select: ['name', 'name'] }),
    refusals: [{ code: 'invalid_document', path: '/select/1' }] },
  { name: 'an unknown order field', query: records({ order: [{ by: 'rank', dir: 'asc' }] }),
    refusals: [{ code: 'unknown_field', path: '/order/0/by', alternatives: VENUE_FIELDS }] },
  { name: 'ordering a yes/no', query: where({ field: 'vip', op: 'lt', value: true }),
    refusals: [{ code: 'operator_not_allowed', path: '/where/op',
      alternatives: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'inTable', 'notInTable'] }] },
  { name: 'contains on a number', query: where({ field: 'seats', op: 'contains', value: '1' }),
    refusals: [{ code: 'operator_not_allowed', path: '/where/op', alternatives: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte',
      'in', 'notIn', 'isNull', 'isNotNull', 'inTable', 'notInTable'] }] },
  { name: 'startsWith on a choice', query: where({ field: 'status', op: 'startsWith', value: 'o' }),
    refusals: [{ code: 'operator_not_allowed', path: '/where/op' }] },
  { name: 'relative time on text', query: where({ field: 'name', op: 'inLast', amount: 3, unit: 'day' }),
    refusals: [{ code: 'operator_not_allowed', path: '/where/op' }] },
  { name: 'a whole number given as text', query: where({ field: 'seats', op: 'eq', value: '12' }),
    refusals: [{ code: 'kind_mismatch', path: '/where/value' }] },
  { name: 'a fraction for a whole number', query: where({ field: 'seats', op: 'eq', value: 1.5 }),
    refusals: [{ code: 'kind_mismatch', path: '/where/value' }] },
  { name: 'a number written with an exponent', query: where({ field: 'spend', op: 'gt', value: '1e3' }),
    refusals: [{ code: 'kind_mismatch', path: '/where/value' }] },
  { name: 'a date that does not exist', query: where({ field: 'opened', op: 'eq', value: '2026-02-30' }),
    refusals: [{ code: 'kind_mismatch', path: '/where/value' }] },
  { name: 'a date and time without a zone', query: where({ field: 'visited', op: 'gt', value: '2026-11-17T09:30:00' }),
    refusals: [{ code: 'kind_mismatch', path: '/where/value' }] },
  { name: 'a choice label instead of its code', query: where({ field: 'status', op: 'eq', value: 'Open' }),
    refusals: [{ code: 'unknown_choice', path: '/where/value', alternatives: ['open', 'closed'] }] },
  { name: 'one bad value in a list', query: where({ field: 'seats', op: 'in', values: [1, 'two', 3] }),
    refusals: [{ code: 'kind_mismatch', path: '/where/values/1' }] },
  { name: 'caseInsensitive on a number', query: where({ field: 'seats', op: 'eq', value: 1, caseInsensitive: true }),
    refusals: [{ code: 'operator_not_allowed', path: '/where/caseInsensitive' }] },
  { name: 'a lookup into an unknown table',
    query: where({ field: 'email', op: 'inTable', table: 'blocked', column: 'email' }),
    refusals: [{ code: 'unknown_table', path: '/where/table', alternatives: ['venues', 'protected'] }] },
  { name: 'a lookup into a table the caller may not read', otherTables: [],
    query: where({ field: 'email', op: 'inTable', table: 'protected', column: 'email' }),
    refusals: [{ code: 'unknown_table', path: '/where/table', alternatives: ['venues'] }] },
  { name: 'a lookup into an unknown column',
    query: where({ field: 'email', op: 'inTable', table: 'protected', column: 'mail' }),
    refusals: [{ code: 'unknown_field', path: '/where/column', alternatives: PROTECTED_FIELDS }] },
  { name: 'a lookup between kinds',
    query: where({ field: 'email', op: 'notInTable', table: 'protected', column: 'seats' }),
    refusals: [{ code: 'kind_mismatch', path: '/where/column' }] },
  { name: 'another table in from', query: records({ from: 'protected' }),
    refusals: [{ code: 'unknown_table', path: '/from', alternatives: ['venues'] }] },
  { name: 'an operator outside the closed set', query: where({ field: 'name', op: 'like', value: 'a%' }),
    refusals: [{ code: 'invalid_document', path: '/where/op' }] },
  { name: 'a key that is not a key', query: where({ field: 'name" OR 1=1 --', op: 'isNull' }),
    refusals: [{ code: 'invalid_document', path: '/where/field' }] },
  { name: 'too many items in an and',
    query: records({ where: { kind: 'and', items: Array.from({ length: 17 }, () => leaf('name', 'isNull')) } }),
    refusals: [{ code: 'too_many_items', path: '/where/items' }] },
  { name: 'too many values in a list',
    query: where({ field: 'seats', op: 'in', values: Array.from({ length: 101 }, (_, index) => index) }),
    refusals: [{ code: 'too_many_values', path: '/where/values' }] },
  { name: 'conditions nested too deep', query: records({ where: { kind: 'and', items: [{ kind: 'or', items: [
    { kind: 'and', items: [{ kind: 'not', item: leaf('name', 'isNull') }] }] }] } }),
    refusals: [{ code: 'too_deep', path: '/where' }] },
  { name: 'too many conditions', query: records({ where: { kind: 'and', items: Array.from({ length: 16 }, () =>
    ({ kind: 'or', items: [leaf('name', 'isNull'), leaf('city', 'isNull'), leaf('email', 'isNull')] })) } }),
    refusals: [{ code: 'too_many_nodes', path: '' }] },
  { name: 'a document over 32 KiB',
    query: where({ field: 'name', op: 'contains', value: 'x'.repeat(TABLE_QUERY_LIMITS.maxDocumentBytes) }),
    refusals: [{ code: 'document_too_large', path: '' }] },
  { name: 'refusals in pointer order, whatever order they were found in',
    query: records({ order: [{ by: 'rank', dir: 'asc' }], where: { kind: 'and', items: [
      leaf('seats', 'eq', { value: 'x' }), leaf('zzz', 'isNull')] } }),
    refusals: [{ code: 'unknown_field', path: '/order/0/by', alternatives: VENUE_FIELDS },
      { code: 'kind_mismatch', path: '/where/items/0/value' },
      { code: 'unknown_field', path: '/where/items/1/field', alternatives: VENUE_FIELDS }] },
  { name: 'a valid aggregate', refusals: [], query: aggregate({
    dimensions: [{ kind: 'field', field: 'city' }, { kind: 'timeBucket', field: 'visited', grain: 'week', id: 'week' }],
    metrics: [{ id: 'venues', op: 'count' }, { id: 'with_email', op: 'count', where: leaf('email', 'isNotNull') },
      { id: 'spend', op: 'sum', field: 'spend' }, { id: 'avg_seats', op: 'avg', field: 'seats' },
      { id: 'first', op: 'min', field: 'name' }, { id: 'kinds', op: 'countDistinct', field: 'vip' }],
    having: { kind: 'and', items: [{ kind: 'predicate', metric: 'venues', op: 'gt', value: 1 },
      { kind: 'predicate', metric: 'spend', op: 'gte', value: '10.5' }] },
    order: [{ by: 'venues', dir: 'desc' }, { by: 'city', dir: 'asc' }] }) },
  { name: 'a sum of text', query: aggregate({ metrics: [{ id: 's', op: 'sum', field: 'name' }] }),
    refusals: [{ code: 'operator_not_allowed', path: '/metrics/0/op',
      alternatives: ['count', 'countDistinct', 'min', 'max'] }] },
  { name: 'the most of a yes/no', query: aggregate({ metrics: [{ id: 's', op: 'max', field: 'vip' }] }),
    refusals: [{ code: 'operator_not_allowed', path: '/metrics/0/op', alternatives: ['count', 'countDistinct'] }] },
  { name: 'a metric on an unknown field', query: aggregate({ metrics: [{ id: 's', op: 'sum', field: 'cost' }] }),
    refusals: [{ code: 'unknown_field', path: '/metrics/0/field', alternatives: VENUE_FIELDS }] },
  { name: 'a bad metric filter',
    query: aggregate({ metrics: [{ id: 'n', op: 'count', where: leaf('cost', 'isNull') }] }),
    refusals: [{ code: 'unknown_field', path: '/metrics/0/where/field', alternatives: VENUE_FIELDS }] },
  { name: 'a time bucket on text',
    query: aggregate({ dimensions: [{ kind: 'timeBucket', field: 'city', grain: 'month', id: 'm' }] }),
    refusals: [{ code: 'operator_not_allowed', path: '/dimensions/0/kind', alternatives: ['field'] }] },
  { name: 'two outputs with one id',
    query: aggregate({ dimensions: [{ kind: 'field', field: 'city' }], metrics: [{ id: 'city', op: 'count' }] }),
    refusals: [{ code: 'invalid_document', path: '/metrics/0/id' }] },
  { name: 'having on an unknown metric',
    query: aggregate({ having: { kind: 'predicate', metric: 'total', op: 'gt', value: 1 } }),
    refusals: [{ code: 'unknown_field', path: '/having/metric', alternatives: ['n'] }] },
  { name: 'having with the wrong kind',
    query: aggregate({ having: { kind: 'predicate', metric: 'n', op: 'gt', value: 'many' } }),
    refusals: [{ code: 'kind_mismatch', path: '/having/value' }] },
  { name: 'an aggregate ordered by a column it does not output',
    query: aggregate({ dimensions: [{ kind: 'field', field: 'city', id: 'town' }],
      order: [{ by: 'city', dir: 'asc' }] }),
    refusals: [{ code: 'unknown_field', path: '/order/0/by', alternatives: ['town', 'n'] }] },
]

describe('validateQuery', () => {
  for (const testCase of CASES) {
    it(testCase.name, () => {
      const result = validateQuery(testCase.query, venues, testCase.otherTables ?? others)
      const refusals = result.ok ? [] : result.refusals
      assert.deepEqual(refusals.map(({ code, path }) => ({ code, path })),
        testCase.refusals.map(({ code, path }) => ({ code, path })))
      testCase.refusals.forEach((expected, index) => {
        const actual = refusals[index]!
        if (expected.alternatives) assert.deepEqual(actual.alternatives, expected.alternatives)
        assert.match(actual.message, /^[A-Z"].*[.]$/s, `a sentence: ${actual.message}`)
      })
      assert.equal(result.ok, testCase.refusals.length === 0)
    })
  }

  it('gives the same refusals in the same order every time', () => {
    const query = CASES.find((item) => item.name.startsWith('refusals in pointer order'))!.query
    assert.deepEqual(validateQuery(query, venues, others), validateQuery(query, venues, others))
  })
})

describe('validatePredicate', () => {
  it('checks a filter for updateWhere and deleteWhere, pointing below the given path', () => {
    assert.deepEqual(validatePredicate(leaf('seats', 'gt', { value: 5 }), venues, others), [])
    const unknown = validatePredicate(leaf('cost', 'isNull'), venues, others)
    assert.deepEqual(unknown.map(({ code, path }) => ({ code, path })),
      [{ code: 'unknown_field', path: '/where/field' }])
    const shape = validatePredicate(leaf('name', 'like', { value: 'a' }), venues, others, ['filter'])
    assert.equal(shape[0]?.code, 'invalid_document')
    assert.equal(shape[0]?.path, '/filter/op')
    const deep = { kind: 'and', items: [{ kind: 'or', items: [{ kind: 'and', items: [{ kind: 'not',
      item: leaf('name', 'isNull') }] }] }] }
    assert.deepEqual(validatePredicate(deep, venues, others).map((item) => item.code), ['too_deep'])
  })
})
