import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { TABLE_DEFAULT_LIMITS, type TableLimits } from '@nessie/schemas'

import { isTeamDataRefusal, previewImport, suggestType, type TeamDataDeps } from '../src/index.js'
import { csvWriter } from '../src/transfer/export-writers.js'
import { csvSource, memorySource } from './support/import-source.js'

// The import preview and its type suggestion: a structural check on the
// sampled values, each type with its reason. Pure: a preview touches no
// database. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

const depsWith = (limits: Partial<TableLimits> = {}) =>
  ({ teamData: { settings: { limits: { ...TABLE_DEFAULT_LIMITS, ...limits } } } }) as unknown as
    Pick<TeamDataDeps, 'teamData'>

describe('the type suggestion', () => {
  const cases: Array<[string, unknown[], string, string]> = [
    ['whole numbers', ['1', 42, '-7', ''], 'integer', 'every_value_integer'],
    ['numbers', ['12.50', 3, '-0.5'], 'decimal', 'every_value_decimal'],
    ['dates', ['2026-11-17', '2026-02-28'], 'date', 'every_value_date'],
    ['dates and times', ['2026-11-17T09:30:00Z', '2026-11-17T10:00:00+01:00'], 'instant', 'every_value_instant'],
    ['yes and no', ['yes', 'No', true, 'FALSE'], 'boolean', 'every_value_boolean'],
    ['a few repeating values', ['Prague', 'Brno', 'Prague', 'Ostrava', 'Brno'], 'enum', 'few_repeating_values'],
    ['email addresses', ['ada@example.com', 'bob@example.org'], 'text', 'every_value_email'],
    ['web addresses', ['https://example.com', 'http://example.org/a'], 'text', 'every_value_url'],
    ['anything else', ['Hall', 'Barn', 'A loft'], 'text', 'text'],
    ['an empty column', ['', null, '  '], 'text', 'text'],
  ]
  for (const [label, values, kind, reason] of cases) {
    it(`suggests ${kind} for ${label}`, () => {
      const type = suggestType(values as never)
      assert.equal(type.kind, kind)
      assert.equal(type.reason, reason)
    })
  }

  it('never calls a 2026-02-30 a date, and never makes distinct values a Choice', () => {
    assert.equal(suggestType(['2026-02-28', '2026-02-30']).kind, 'text')
    assert.equal(suggestType(['a', 'b', 'c']).reason, 'text', 'nothing repeats')
    const thirteen = Array.from({ length: 26 }, (_, index) => `v${index % 13}`)
    assert.equal(suggestType(thirteen).reason, 'text', 'more than 12 distinct values')
  })

  it('makes each choice a code from its label', () => {
    const type = suggestType(['Won', 'Lost', 'Won'])
    assert.deepEqual(type.options, { choices: [{ code: 'won', label: 'Won' }, { code: 'lost', label: 'Lost' }] })
  })
})

describe('previewImport', () => {
  it('proposes a name, a unique key, a type, a reason and three samples per column', async () => {
    const proposal = await previewImport(depsWith(), csvSource([
      ['Name', 'Seats', '', 'Seats', '', ''],
      ['Hall', '120', 'x', '1'],
      [null, null, null, null],
      ['Barn', '80', 'y', '2'],
      ['Loft', '30', 'z', '3'],
      ['Shed', '10', 'w', '4'],
    ]))
    assert.equal(proposal.rowCount, 4, 'a row with nothing in it is not counted')
    assert.deepEqual(proposal.columns.map((column) => [column.name, column.key, column.kind]), [
      ['Name', 'name', 'text'], ['Seats', 'seats', 'integer'], ['Column 3', 'column_3', 'text'],
      ['Seats', 'seats_2', 'integer'],
    ], 'trailing empty headings are not columns; an empty one between is "Column 3"')
    assert.deepEqual(proposal.columns[1]!.samples, ['120', '80', '30'])
    assert.equal(proposal.columns[1]!.reason, 'every_value_integer')
    assert.deepEqual([proposal.sheets, proposal.sheet], [[], null])
  })

  it('lists a workbook\'s sheets, reads the first, and reads another when asked', async () => {
    const source = memorySource({
      Venues: [['Name', 'Opened'], ['Hall', '2026-02-28']],
      Notes: [[null], ['Text', 'Seen'], ['a', '2026-11-17T09:30:00Z'], ['b', '2026-11-17T10:30:00Z']],
    })
    const first = await previewImport(depsWith(), source)
    assert.deepEqual(first.sheets, ['Venues', 'Notes'])
    assert.equal(first.sheet, 'Venues')
    assert.equal(first.columns[1]!.kind, 'date')
    const notes = await previewImport(depsWith(), source, { sheet: 'Notes' })
    assert.equal(notes.sheet, 'Notes')
    assert.deepEqual(notes.columns.map((column) => column.heading), ['Text', 'Seen'],
      'the heading row is the first row with anything in it')
    assert.equal(notes.columns[1]!.kind, 'instant')
    assert.equal(notes.rowCount, 2)
    await assert.rejects(previewImport(depsWith(), source, { sheet: 'Missing' }), (error) =>
      isTeamDataRefusal(error, 'invalid_document') && error.refusal.alternatives?.join() === 'Venues,Notes')
  })

  it('refuses a file past the row limit with its count, and one past the column limit', async () => {
    const rows = [['Name'], ['a'], ['b'], ['c']]
    await assert.rejects(previewImport(depsWith({ maxRows: 2 }), csvSource(rows)), (error) =>
      isTeamDataRefusal(error, 'import_too_many_rows') && error.refusal.count === 3)
    await assert.rejects(previewImport(depsWith({ maxColumns: 1 }), csvSource([['a', 'b'], ['1', '2']])),
      (error) => isTeamDataRefusal(error, 'limit_columns'))
  })

  it('answers a file the reader cannot read, or one with no heading row, as unreadable', async () => {
    const broken = csvSource([['Name']])
    const failing = { ...broken, rows: () => (async function* () {
      yield* []
      throw Object.assign(new Error('bad zip'), { code: 'unreadable_file' })
    })() }
    await assert.rejects(previewImport(depsWith(), failing), (error) => isTeamDataRefusal(error, 'unreadable_file'))
    await assert.rejects(previewImport(depsWith(), csvSource([])), (error) => isTeamDataRefusal(error, 'unreadable_file'))
    await assert.rejects(previewImport(depsWith(), csvSource([['Name']], { failAfter: 0 })),
      (error) => error instanceof Error && error.message === 'worker killed', 'any other error is not the file\'s')
  })
})

describe('csvWriter formula neutralization', () => {
  it('prefixes spreadsheet formula triggers while preserving plain negative numbers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nessie-csv-formula-'))
    try {
      const file = join(dir, 'out.csv')
      const writer = csvWriter(file)
      await writer.header(['Name', '=Header'])
      await writer.row([
        { kind: 'text', value: '=CMD|"/C calc"!A0' },
        { kind: 'text', value: '+1+1' },
      ])
      await writer.row([
        { kind: 'text', value: '-2+3' },
        { kind: 'text', value: '@SUM(A1)' },
      ])
      await writer.row([
        { kind: 'integer', value: -42 },
        { kind: 'decimal', value: '-12.5' },
      ])
      await writer.end()
      const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
      const lines = text.trim().split('\r\n')
      assert.equal(lines[0], "Name,'=Header")
      assert.equal(lines[1], `"'=CMD|""/C calc""!A0",'+1+1`)
      assert.equal(lines[2], "'-2+3,'@SUM(A1)")
      assert.equal(lines[3], '-42,-12.5')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
