import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { TablePredicate, TableQuery } from '@nessie/schemas'

import { compilePredicate, compileQuery, validateQuery, type TableCatalog } from '../src/index.js'
import { catalogOf, physicalOf, protectedCatalog, venuesCatalog } from './support/query-catalog.js'

// The compiler, table-driven: each operator per kind, caseInsensitive,
// search, inTable, relative time against a fixed anchor, total ordering,
// aggregates with per-metric filters and having. Every identifier is a
// physical name; every value is a parameter.

const venues = venuesCatalog()
const protectedList = protectedCatalog()
const anchor = new Date('2026-11-17T09:30:00Z')
const context = { anchor, timeZone: 'Europe/Prague', otherTables: [protectedList] }
const ANCHOR = anchor.toISOString()

const col = (key: string, catalog: TableCatalog = venues) => `"r"."${physicalOf(catalog, key)}"`
const leaf = (field: string, op: string, rest: Record<string, unknown> = {}) =>
  ({ kind: 'predicate', field, op, ...rest }) as TablePredicate

type Case = { name: string; predicate: TablePredicate; text: string; values: unknown[] }

const local = '($1::timestamptz AT TIME ZONE $2::text)'
const theirs = `"o"."${physicalOf(protectedList, 'email')}"`
const lookupFrom = `FROM "td"."${protectedList.table.physical}" AS "o" WHERE "o"."_deleted_at" IS NULL AND`

const CASES: Case[] = [
  { name: 'text equals, exactly', predicate: leaf('city', 'eq', { value: 'Brno' }),
    text: `(${col('city')} = $1::text)`, values: ['Brno'] },
  { name: 'text equals, whatever the capitals', predicate: leaf('city', 'eq', { value: 'BRNO', caseInsensitive: true }),
    text: `(lower(${col('city')}) = lower($1::text))`, values: ['BRNO'] },
  { name: 'text is normalised to NFC like the stored cells', predicate: leaf('city', 'ne', { value: 'Plzen\u030c' }),
    text: `(${col('city')} <> $1::text)`, values: ['Plzeň'] },
  { name: 'text orders by ICU root collation', predicate: leaf('name', 'lt', { value: 'M' }),
    text: `(${col('name')} COLLATE "und-x-icu" < $1::text)`, values: ['M'] },
  { name: 'a choice compares its code', predicate: leaf('status', 'gte', { value: 'closed' }),
    text: `(${col('status')} COLLATE "und-x-icu" >= $1::text)`, values: ['closed'] },
  { name: 'a whole number', predicate: leaf('seats', 'gte', { value: 10 }),
    text: `(${col('seats')} >= $1::bigint)`, values: ['10'] },
  { name: 'a decimal keeps its digits', predicate: leaf('spend', 'gt', { value: '12.50' }),
    text: `(${col('spend')} > $1::numeric)`, values: ['12.50'] },
  { name: 'a decimal given as a number', predicate: leaf('spend', 'lte', { value: 0.1 }),
    text: `(${col('spend')} <= $1::numeric)`, values: ['0.1'] },
  { name: 'a yes/no', predicate: leaf('vip', 'eq', { value: false }),
    text: `(${col('vip')} = $1::boolean)`, values: [false] },
  { name: 'a date', predicate: leaf('opened', 'lt', { value: '2026-01-01' }),
    text: `(${col('opened')} < $1::date)`, values: ['2026-01-01'] },
  { name: 'a date and time', predicate: leaf('visited', 'gte', { value: '2026-11-01T00:00:00+01:00' }),
    text: `(${col('visited')} >= $1::timestamptz)`, values: ['2026-11-01T00:00:00+01:00'] },
  { name: 'a reserved field', predicate: leaf('created_by', 'eq', { value: 'user:1' }),
    text: '("r"."_created_by" = $1::text)', values: ['user:1'] },
  { name: 'in a list', predicate: leaf('seats', 'in', { values: [1, 2] }),
    text: `(${col('seats')} = ANY ($1::bigint[]))`, values: [['1', '2']] },
  { name: 'not in a list, whatever the capitals',
    predicate: leaf('city', 'notIn', { values: ['Brno', 'Praha'], caseInsensitive: true }),
    text: `(lower(${col('city')}) <> ALL (SELECT lower(x) FROM unnest($1::text[]) AS x))`, values: [['Brno', 'Praha']] },
  { name: 'empty', predicate: leaf('email', 'isNull'), text: `(${col('email')} IS NULL)`, values: [] },
  { name: 'has a value', predicate: leaf('opened', 'isNotNull'), text: `(${col('opened')} IS NOT NULL)`, values: [] },
  { name: 'contains, literally', predicate: leaf('name', 'contains', { value: '50%_off' }),
    text: `(strpos(${col('name')}, $1::text) > 0)`, values: ['50%_off'] },
  { name: 'starts with, whatever the capitals',
    predicate: leaf('email', 'startsWith', { value: 'Info', caseInsensitive: true }),
    text: `(left(lower(${col('email')}), char_length(lower($1::text))) = lower($1::text))`, values: ['Info'] },
  { name: 'in the last 30 days, for a date and time',
    predicate: leaf('visited', 'inLast', { amount: 30, unit: 'day' }),
    text: `(${col('visited')} >= ((${local} - $4::integer * $3::interval) AT TIME ZONE $2::text)`
      + ` AND ${col('visited')} < $1::timestamptz)`,
    values: [ANCHOR, 'Europe/Prague', '1 day', 30] },
  { name: 'in the last 2 weeks, for a date', predicate: leaf('opened', 'inLast', { amount: 2, unit: 'week' }),
    text: `(${col('opened')} >= ((${local} - $4::integer * $3::interval)::date)`
      + ` AND ${col('opened')} < (((${local})::date) + 1))`,
    values: [ANCHOR, 'Europe/Prague', '1 week', 2] },
  { name: 'this month, for a date', predicate: leaf('opened', 'inCurrent', { unit: 'month' }),
    text: `(${col('opened')} >= ((date_trunc($4::text, ${local}))::date)`
      + ` AND ${col('opened')} < ((date_trunc($4::text, ${local}) + $3::interval)::date))`,
    values: [ANCHOR, 'Europe/Prague', '1 month', 'month'] },
  { name: 'last week, for a date and time', predicate: leaf('visited', 'inPrevious', { unit: 'week' }),
    text: `(${col('visited')} >= ((date_trunc($4::text, ${local}) - $3::interval) AT TIME ZONE $2::text)`
      + ` AND ${col('visited')} < ((date_trunc($4::text, ${local})) AT TIME ZONE $2::text))`,
    values: [ANCHOR, 'Europe/Prague', '1 week', 'week'] },
  { name: 'in another table: empty cells never match',
    predicate: leaf('email', 'inTable', { table: 'protected', column: 'email' }),
    text: `(${col('email')} IS NOT NULL AND EXISTS (SELECT 1 ${lookupFrom} ${theirs} = ${col('email')}))`, values: [] },
  { name: 'not in another table, whatever the capitals: empty cells always match',
    predicate: leaf('email', 'notInTable', { table: 'protected', column: 'email', caseInsensitive: true }),
    text: `(${col('email')} IS NULL OR NOT EXISTS (SELECT 1 ${lookupFrom} lower(${theirs}) = lower(${col('email')})))`,
    values: [] },
  { name: 'and, or, not',
    predicate: { kind: 'and', items: [leaf('vip', 'eq', { value: true }),
      { kind: 'or', items: [leaf('city', 'isNull'), { kind: 'not', item: leaf('seats', 'lt', { value: 5 }) }] }] },
    text: `((${col('vip')} = $1::boolean) AND ((${col('city')} IS NULL) OR (NOT (${col('seats')} < $2::bigint))))`,
    values: [true, '5'] },
]

describe('compilePredicate', () => {
  for (const testCase of CASES) {
    it(testCase.name, () => {
      assert.deepEqual(compilePredicate(testCase.predicate, venues, context),
        { text: testCase.text, values: testCase.values })
    })
  }

  it('numbers its parameters after the caller\'s and reads the caller\'s alias', () => {
    const compiled = compilePredicate(leaf('city', 'eq', { value: 'Brno' }), venues,
      { ...context, alias: 'x', firstParameter: 4 })
    assert.deepEqual(compiled, { text: `("x"."${physicalOf(venues, 'city')}" = $4::text)`, values: ['Brno'] })
  })

  it('refuses an alias outside the physical-name grammar', () => {
    assert.throws(() => compilePredicate(leaf('city', 'isNull'), venues, { ...context, alias: 'r"; --' }))
  })
})

const valid = (query: unknown, catalog: TableCatalog = venues): TableQuery => {
  const result = validateQuery(query, catalog, [protectedList])
  assert.ok(result.ok, JSON.stringify(result))
  return result.query
}

describe('compileQuery: records', () => {
  it('reads live rows in creation order, then by id, counting every match', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'records', from: 'venues', take: 50 }), venues, context)
    const table = `"td"."${venues.table.physical}" AS "r"`
    assert.ok(compiled.text.includes(`(SELECT count(*)::text AS "_total" FROM ${table} WHERE "r"."_deleted_at" IS NULL)`))
    assert.ok(compiled.text.includes(`FROM ${table} WHERE "r"."_deleted_at" IS NULL ORDER BY "r"."_seq" ASC NULLS LAST,`
      + ' "r"."id" COLLATE "C" ASC LIMIT $1::integer'))
    assert.deepEqual(compiled.values, [51])
    assert.deepEqual(compiled.outputs.map((output) => output.column.key), venues.columns.map((column) => column.key))
    assert.deepEqual(compiled.orderKinds, ['integer'])
  })

  it('orders text by ICU root collation with empty cells last both ways, and searches text columns', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'records', from: 'venues', take: 10,
      select: ['name', 'id'], search: 'Café', order: [{ by: 'name', dir: 'desc' }, { by: 'seats', dir: 'asc' }] }),
    venues, context)
    assert.ok(compiled.text.includes(`ORDER BY ${col('name')} COLLATE "und-x-icu" DESC NULLS LAST, `
      + `${col('seats')} ASC NULLS LAST, "r"."id" COLLATE "C" ASC`))
    assert.ok(compiled.text.includes(` ORDER BY "p"."_o0" COLLATE "und-x-icu" DESC NULLS LAST, "p"."_o1" ASC NULLS LAST,`
      + ' "p"."_id" COLLATE "C" ASC'))
    const search = ['name', 'email', 'city'].map((key) => `strpos(lower(${col(key)}), lower($1::text)) > 0`).join(' OR ')
    assert.ok(compiled.text.includes(`"r"."_deleted_at" IS NULL AND (${search})`))
    assert.equal(compiled.values[0], 'Café')
    assert.deepEqual(compiled.outputs.map((output) => output.column.source), ['column', 'reserved'])
  })

  it('continues after a position: after on the first key, or equal on it and after on the next, then by id', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'records', from: 'venues', take: 10,
      order: [{ by: 'city', dir: 'asc' }] }), venues, { ...context, after: { id: 'row-9', values: ['Brno'] } })
    const city = col('city')
    assert.ok(compiled.text.includes(`AND (($2::text IS NOT NULL AND (${city} COLLATE "und-x-icu" > $2::text`
      + ` OR ${city} IS NULL)) OR ((($2::text IS NULL AND ${city} IS NULL) OR ${city} = $2::text)`
      + ' AND ("r"."id" COLLATE "C" > $1::text)))'))
    assert.deepEqual(compiled.values, ['row-9', 'Brno', 11])
  })

  it('reads a long position from its row when the cursor carries only the id', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'records', from: 'venues', take: 10,
      order: [{ by: 'name', dir: 'asc' }] }), venues, { ...context, after: { id: 'row-9', values: null } })
    assert.ok(compiled.text.includes(`(SELECT "k"."${physicalOf(venues, 'name')}" FROM "td"."${venues.table.physical}"`
      + ' AS "k" WHERE "k"."id" = $1::text)'))
  })
})

describe('compileQuery: aggregates', () => {
  it('groups, filters each metric, buckets time in the zone, keeps having and orders totally', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'aggregate', from: 'venues', take: 20,
      where: leaf('vip', 'eq', { value: true }),
      dimensions: [{ kind: 'field', field: 'city' },
        { kind: 'timeBucket', field: 'visited', grain: 'month', id: 'month' }],
      metrics: [{ id: 'venues', op: 'count' }, { id: 'with_email', op: 'count', where: leaf('email', 'isNotNull') },
        { id: 'spend', op: 'sum', field: 'spend' }, { id: 'avg_seats', op: 'avg', field: 'seats' },
        { id: 'first', op: 'min', field: 'name' }, { id: 'cities', op: 'countDistinct', field: 'city' }],
      having: { kind: 'predicate', metric: 'venues', op: 'gt', value: 1 },
      order: [{ by: 'venues', dir: 'desc' }] }), venues, context)
    const text = compiled.text
    assert.ok(text.includes(`${col('city')} AS "d0"`))
    assert.ok(text.includes(`(date_trunc($2::text, ${col('visited')} AT TIME ZONE $3::text))::date AS "d1"`))
    assert.ok(text.includes('count(*) AS "m0"'))
    assert.ok(text.includes(`count(*) FILTER (WHERE (${col('email')} IS NOT NULL)) AS "m1"`))
    assert.ok(text.includes(`sum(${col('spend')}) AS "m2"`))
    assert.ok(text.includes(`trim_scale(avg(${col('seats')})) AS "m3"`))
    assert.ok(text.includes(`min(${col('name')} COLLATE "und-x-icu") AS "m4"`))
    assert.ok(text.includes(`count(DISTINCT ${col('city')}) AS "m5"`))
    assert.ok(text.includes('count(*) OVER () AS "_groups"'))
    assert.ok(text.includes(`WHERE "r"."_deleted_at" IS NULL AND (${col('vip')} = $1::boolean) GROUP BY 1, 2`
      + ' HAVING (count(*) > $4::bigint)'))
    assert.ok(text.includes('ORDER BY "g"."m0" DESC NULLS LAST, "g"."d0" COLLATE "und-x-icu" ASC NULLS LAST,'
      + ' "g"."d1" ASC NULLS LAST LIMIT $5::integer'))
    assert.deepEqual(compiled.values, [true, 'month', 'Europe/Prague', '1', 20])
    assert.deepEqual(compiled.outputs.map((output) => [output.column.key, output.kind, output.column.source]), [
      ['city', 'text', 'dimension'], ['month', 'date', 'dimension'], ['venues', 'integer', 'metric'],
      ['with_email', 'integer', 'metric'], ['spend', 'decimal', 'metric'], ['avg_seats', 'decimal', 'metric'],
      ['first', 'text', 'metric'], ['cities', 'integer', 'metric']])
  })

  it('answers one row of totals with no dimensions', () => {
    const compiled = compileQuery(valid({ version: '0', mode: 'aggregate', from: 'venues', take: 1, dimensions: [],
      metrics: [{ id: 'n', op: 'count' }] }), venues, context)
    assert.ok(!compiled.text.includes('GROUP BY'))
    assert.ok(!compiled.text.includes('ORDER BY'))
  })
})

describe('compileQuery: hostile strings', () => {
  const hostile = '\'); DROP TABLE td.tables; -- "x"'
  const catalog = catalogOf('venues', [{ key: 'name', kind: 'text' }, { key: 'seats', kind: 'integer' }])
  const named = { ...catalog, table: { ...catalog.table, name: hostile, description: hostile },
    columns: catalog.columns.map((column) => ({ ...column, name: hostile, description: hostile })) }

  it('never puts a name, a search, a needle or a value into the statement', () => {
    const query = valid({ version: '0', mode: 'records', from: 'venues', take: 5, search: hostile,
      where: { kind: 'or', items: [leaf('name', 'contains', { value: hostile }), leaf('name', 'eq', { value: hostile }),
        leaf('name', 'in', { values: [hostile] })] } }, named)
    const compiled = compileQuery(query, named, context)
    for (const fragment of ['DROP', 'td.tables', '--', hostile]) assert.ok(!compiled.text.includes(fragment), fragment)
    assert.deepEqual(compiled.values.slice(0, 4), [hostile, hostile, [hostile], hostile])
  })

  it('refuses a physical name outside its grammar instead of quoting it', () => {
    const bad = { ...named, table: { ...named.table, physical: 't_1"; DROP TABLE x; --' } }
    const query = valid({ version: '0', mode: 'records', from: 'venues', take: 5 }, bad)
    assert.throws(() => compileQuery(query, bad, context))
  })

  it('gives the same statement for the same query: no clock, no randomness', () => {
    const query = valid({ version: '0', mode: 'records', from: 'venues', take: 5,
      where: leaf('created_at', 'inLast', { amount: 1, unit: 'month' }) })
    assert.deepEqual(compileQuery(query, venues, context), compileQuery(query, venues, context))
  })
})
