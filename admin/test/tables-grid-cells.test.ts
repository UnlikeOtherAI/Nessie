import assert from 'node:assert/strict'
import test from 'node:test'

import type { TableColumn } from '@nessie/schemas'
import {
  copyText, editText, formatCell, normaliseFigure, parseCellInput, parseDay, parseInstant, tableEditBase, withUnit,
} from '../src/components/features/tables/grid/cell-format'
import { columnType, typeStorage, COLUMN_TYPES } from '../src/components/features/tables/grid/column-types'

const yesNo = { yes: 'Yes', no: 'No' }

test('a live read cannot grant an open editor permission to overwrite a newer version', () => {
  const original = { id: 'r1', version: 3, values: { name: 'Old' } }
  const latest = { id: 'r1', version: 4, values: { name: 'Theirs' } }
  assert.equal(tableEditBase(original, latest, 'name', 'Mine'), original)
  assert.equal(tableEditBase(original, latest, 'name', 'Old'), null)
  assert.equal(tableEditBase(original, latest, 'name', 'Theirs'), null)
  assert.equal(tableEditBase(original, { ...latest, id: 'r2' }, 'name', 'Mine'), null)
})

let position = 0
const column = (
  kind: TableColumn['kind'], options: Record<string, unknown> = {}, key = `c${position}`,
): TableColumn => {
  position += 1
  return {
    id: `7e000000-0000-4000-8000-${String(position).padStart(12, '0')}`, key, name: key, description: '',
    required: false, unique: false, position, createdAt: '2026-11-01T00:00:00Z', createdBy: 'user:a', removedAt: null,
    removedBy: null, kind, options,
  } as unknown as TableColumn
}

const price = column('decimal', { scale: 2, unit: '£' })
const weight = column('decimal', { unit: 'kg' })
const share = column('integer', { unit: '%' })
const seats = column('integer')
const done = column('boolean')
const day = column('date')
const at = column('instant')
const category = column('enum', { choices: [{ code: 'food', label: 'Food' }, { code: 'drink', label: 'Drink' }] })
const name = column('text', { format: 'plain' })
const notes = column('text', { format: 'multiline' })
const email = column('text', { format: 'email' })

test('every type a person picks is stored as one kind and format, and reads back as the same type', () => {
  for (const type of COLUMN_TYPES) {
    const storage = typeStorage(type)
    const options = storage.kind === 'text' ? { format: storage.format } : {}
    assert.equal(columnType({ kind: storage.kind, options } as TableColumn), type)
  }
})

test('a cell shows its value in its type\'s form, and an empty cell is empty, never "null"', () => {
  assert.equal(formatCell(price, '1234.5', 'en-GB', yesNo), '£1,234.50')
  assert.equal(formatCell(price, '-3', 'en-GB', yesNo), '-£3.00')
  assert.equal(formatCell(weight, '2.125', 'en-GB', yesNo), '2.125 kg')
  assert.equal(formatCell(share, 40, 'en-GB', yesNo), '40%')
  assert.equal(formatCell(seats, 4340, 'en-GB', yesNo), '4,340')
  assert.equal(formatCell(seats, 4340, 'de', yesNo), '4.340')
  assert.equal(formatCell(done, true, 'en-GB', yesNo), 'Yes')
  assert.equal(formatCell(done, false, 'en-GB', yesNo), 'No')
  assert.equal(formatCell(category, 'drink', 'en-GB', yesNo), 'Drink')
  assert.equal(formatCell(category, 'gone', 'en-GB', yesNo), 'gone')
  assert.equal(formatCell(day, '2026-11-17', 'en-GB', yesNo), '17 Nov 2026')
  assert.match(formatCell(at, '2026-11-17T09:30:00Z', 'en-GB', yesNo), /2026/)
  for (const value of [null, undefined, '']) assert.equal(formatCell(name, value, 'en-GB', yesNo), '')
})

test('a calendar day is never moved by the reader\'s time zone', () => {
  assert.equal(formatCell(day, '2026-01-01', 'en-US', yesNo), 'Jan 1, 2026')
})

test('a unit sits before a symbol and after a word or a percentage', () => {
  assert.equal(withUnit('12', '$'), '$12')
  assert.equal(withUnit('12', 'kg'), '12 kg')
  assert.equal(withUnit('12', '%'), '12%')
  assert.equal(withUnit('12', undefined), '12')
})

test('a figure is read in the reader\'s separators, with the unit taken off', () => {
  assert.equal(normaliseFigure('1,234.5', 'en-GB'), '1234.5')
  assert.equal(normaliseFigure('1.234,5', 'de'), '1234.5')
  assert.equal(normaliseFigure('12.5', 'de'), '12.5')
  assert.equal(normaliseFigure('1 234,5', 'fr'), '1234.5')
  assert.equal(normaliseFigure('about 40', 'en-GB'), null)
  assert.deepEqual(parseCellInput(price, '£12.50', 'en-GB', yesNo), { ok: true, value: '12.50' })
  assert.deepEqual(parseCellInput(weight, '3 kg', 'en-GB', yesNo), { ok: true, value: '3' })
  assert.deepEqual(parseCellInput(seats, '4,340', 'en-GB', yesNo), { ok: true, value: 4340 })
  assert.deepEqual(parseCellInput(seats, '4.5', 'en-GB', yesNo), { ok: false, code: 'invalid_value' })
  assert.deepEqual(parseCellInput(price, 'twelve', 'en-GB', yesNo), { ok: false, code: 'invalid_value' })
})

test('Yes/No reads yes, no, true, false, 1 and 0, and the words of the reader\'s language', () => {
  for (const [text, value] of [['yes', true], ['No', false], ['TRUE', true], ['0', false], ['Ano', true]] as const) {
    assert.deepEqual(parseCellInput(done, text, 'cs', { yes: 'Ano', no: 'Ne' }), { ok: true, value }, text)
  }
  assert.deepEqual(parseCellInput(done, 'maybe', 'en-GB', yesNo), { ok: false, code: 'invalid_value' })
})

test('a date is read as ISO or in the reader\'s order of day, month and year', () => {
  assert.equal(parseDay('2026-11-17', 'en-GB'), '2026-11-17')
  assert.equal(parseDay('17/11/2026', 'en-GB'), '2026-11-17')
  assert.equal(parseDay('11/17/2026', 'en-US'), '2026-11-17')
  assert.equal(parseDay('17.11.2026', 'de'), '2026-11-17')
  assert.equal(parseDay('31/02/2026', 'en-GB'), null)
  assert.equal(parseDay('next week', 'en-GB'), null)
  assert.deepEqual(parseCellInput(day, '1/2/26', 'en-GB', yesNo), { ok: true, value: '2026-02-01' })
})

test('a date and time is sent as a UTC instant', () => {
  assert.equal(parseInstant('2026-11-17T09:30:00Z', 'en-GB'), '2026-11-17T09:30:00Z')
  assert.equal(parseInstant('2026-11-17T10:30:00+01:00', 'en-GB'), '2026-11-17T09:30:00Z')
  const local = parseInstant('17/11/2026 09:30', 'en-GB')
  assert.equal(local, new Date(2026, 10, 17, 9, 30).toISOString().replace(/\.000Z$/, 'Z'))
  assert.equal(parseInstant('soon', 'en-GB'), null)
})

test('a choice is read by its label, whatever the capitals, or by its code', () => {
  assert.deepEqual(parseCellInput(category, 'food', 'en-GB', yesNo), { ok: true, value: 'food' })
  assert.deepEqual(parseCellInput(category, 'DRINK', 'en-GB', yesNo), { ok: true, value: 'drink' })
  assert.deepEqual(parseCellInput(category, 'Events', 'en-GB', yesNo), { ok: false, code: 'unknown_choice' })
})

test('blank is an empty cell in every type; text keeps what was typed', () => {
  for (const target of [price, seats, done, day, at, category, name, email]) {
    assert.deepEqual(parseCellInput(target, '   ', 'en-GB', yesNo), { ok: true, value: null })
  }
  assert.deepEqual(parseCellInput(notes, 'line one\nline two', 'en-GB', yesNo),
    { ok: true, value: 'line one\nline two' })
  assert.deepEqual(parseCellInput(email, 'not an address', 'en-GB', yesNo), { ok: true, value: 'not an address' })
})

test('an editor opens with the value as a person would type it again, and a copy pastes back unchanged', () => {
  assert.equal(editText(price, '12.50', 'de'), '12,50')
  assert.equal(editText(name, null, 'en-GB'), '')
  for (const [target, value] of [[price, '12.50'], [seats, 40], [done, true], [day, '2026-11-17'],
    [category, 'food'], [name, 'The Copper Kettle']] as const) {
    const text = copyText(target, value, yesNo)
    assert.deepEqual(parseCellInput(target, text, 'en-GB', yesNo), { ok: true, value }, `${target.kind} ${text}`)
  }
})
