import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import { TableColumnDefinitionSchema, TableColumnUpdateSchema, type TableColumn } from '@nessie/schemas'
import i18n from '../src/i18n/i18n'
import {
  choiceCode, definitionOf, draftChoices, draftOf, draftProblems, emptyDraft, updateOf,
} from '../src/components/features/tables/grid/column-draft'
import { footerChoices } from '../src/components/features/tables/grid/footer-query'
import { reorderedIds } from '../src/components/features/tables/grid/column-order'
import { columnRefusal, valueRefusalSentence } from '../src/components/features/tables/grid/value-refusals'
import { catalogs } from './support/catalogs'

let position = 0
const column = (kind: TableColumn['kind'], options: Record<string, unknown> = {}, extra = {}): TableColumn => {
  position += 1
  return {
    id: `7e000000-0000-4000-8000-${String(position).padStart(12, '0')}`, key: `c${position}`,
    name: `Column ${position}`,
    description: '', required: false, unique: false, position, createdAt: '2026-11-01T00:00:00Z', createdBy: 'user:a',
    removedAt: null, removedBy: null, kind, options, ...extra,
  } as unknown as TableColumn
}

test('a value that does not fit says why in the words the plan gives, from its code', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(valueRefusalSentence('invalid_value', column('decimal')), 'That isn\'t a number.')
  assert.equal(valueRefusalSentence('invalid_value', column('integer')), 'That isn\'t a whole number.')
  assert.equal(valueRefusalSentence('invalid_value', column('text', { format: 'email' })),
    'That isn\'t an email address.')
  assert.equal(valueRefusalSentence('unknown_choice', column('enum')), 'Choose one of the choices.')
  assert.equal(valueRefusalSentence('duplicate_value', column('text', { format: 'plain' })),
    'Another row already has this value.')
  assert.equal(valueRefusalSentence('required_value', column('date')), 'This column can\'t be empty.')
  assert.equal(valueRefusalSentence('not_a_code', column('date')), i18n.t('tables:refusals.generic'))
})

test('each sentence exists in every language and none of them is the generic one', async () => {
  for (const language of Object.keys(catalogs)) {
    await i18n.changeLanguage(language)
    for (const code of ['invalid_value', 'unknown_choice', 'duplicate_value', 'required_value', 'limit_cell_text']) {
      assert.notEqual(valueRefusalSentence(code, column('decimal')), i18n.t('tables:refusals.generic'),
        `${language} ${code}`)
    }
    for (const kind of ['text', 'integer', 'decimal', 'boolean', 'date', 'instant'] as const) {
      for (const summary of footerChoices(column(kind))) {
        assert.ok(i18n.exists(`tablesGrid:footer.choices.${summary}`), `${language} ${summary}`)
      }
    }
    for (const type of ['text', 'multiline', 'decimal', 'integer', 'boolean', 'date', 'instant', 'enum', 'email', 'url',
      'phone']) {
      assert.ok(i18n.exists(`tablesGrid:types.${type}.gloss`), `${language} ${type}`)
      assert.ok(i18n.t(`tablesGrid:column.unconvertible.${type}`, { count: 38, formatted: '38' }).includes('38'),
        `${language} ${type}`)
    }
  }
  await i18n.changeLanguage('en-GB')
})

test('a column refusal carries its count, examples and the rows it names', () => {
  const error = new ApiClientError('server words', 'unconvertible_values', 422,
    { count: 38, examples: ['about 40'], rowIds: ['r1', 'r2', 7] })
  assert.deepEqual(columnRefusal(error), { code: 'unconvertible_values', status: 422, count: 38,
    examples: ['about 40'], rowIds: ['r1', 'r2'] })
  assert.equal(columnRefusal(null), null)
})

test('a choice gets a code from its label once, unique in the column, and keeps an existing code', () => {
  assert.equal(choiceCode('Café & Bar', new Set()), 'cafe_bar')
  assert.equal(choiceCode('Food', new Set(['food'])), 'food_2')
  assert.equal(choiceCode('!!!', new Set()), 'choice')
  assert.deepEqual(draftChoices([
    { code: 'food', label: 'Food and drink', key: 'a' },
    { code: null, label: 'Food', key: 'b' },
    { code: null, label: '  ', key: 'c' },
  ]), [{ code: 'food', label: 'Food and drink' }, { code: 'food_2', label: 'Food' }])
})

test('a new column becomes the definition the API takes, for every type', () => {
  for (const type of ['text', 'multiline', 'decimal', 'integer', 'boolean', 'date', 'instant', 'email', 'url',
    'phone'] as const) {
    const definition = definitionOf({ ...emptyDraft(), name: 'Fee', type, unit: type === 'decimal' ? '£' : '',
      scale: type === 'decimal' ? '2' : '' })
    assert.equal(TableColumnDefinitionSchema.safeParse(definition).success, true, type)
  }
  const choice = definitionOf({ ...emptyDraft(), name: 'Status', type: 'enum', choices: [
    { code: null, label: 'New', key: 'a' }, { code: null, label: 'Contacted', key: 'b' }] })
  assert.deepEqual(choice.options,
    { choices: [{ code: 'new', label: 'New' }, { code: 'contacted', label: 'Contacted' }] })
  assert.equal(TableColumnDefinitionSchema.safeParse(choice).success, true)
})

test('the dialog refuses a nameless column, a Choice with no choices and impossible decimal places', () => {
  assert.deepEqual(draftProblems({ ...emptyDraft(), type: 'enum' }), ['name', 'choices'])
  assert.deepEqual(draftProblems({ ...emptyDraft(), name: 'Fee', type: 'decimal', scale: '11' }), ['scale'])
  assert.deepEqual(draftProblems({ ...emptyDraft(), name: 'Fee', type: 'decimal', scale: '' }), [])
})

test('editing sends only what changed; a type change sends its kind and options, emptying only once confirmed', () => {
  const seats = column('text', { format: 'plain' }, { name: 'Seats', description: 'Chairs inside' })
  assert.deepEqual(updateOf(seats, draftOf(seats)), {})
  assert.deepEqual(updateOf(seats, { ...draftOf(seats), name: 'Places' }), { name: 'Places' })
  const typed = updateOf(seats, { ...draftOf(seats), type: 'integer' })
  assert.deepEqual(typed, { kind: 'integer', options: {} })
  assert.deepEqual(updateOf(seats, { ...draftOf(seats), type: 'integer' }, true),
    { kind: 'integer', options: {}, emptyUnconvertible: true })
  assert.deepEqual(updateOf(seats, { ...draftOf(seats), type: 'email' }), { options: { format: 'email' } })
  assert.equal(TableColumnUpdateSchema.safeParse(typed).success, true)
  const fee = column('decimal', { scale: 2 })
  assert.deepEqual(updateOf(fee, { ...draftOf(fee), unit: '£' }), { options: { unit: '£', scale: 2 } })
})

test('dragging a header puts it where the target stands, from either side', () => {
  const columns = [column('text'), column('text'), column('text'), column('text')]
  const [a, b, c, d] = columns.map((entry) => entry.id)
  assert.deepEqual(reorderedIds(columns, c as string, a as string), [b, c, a, d])
  assert.deepEqual(reorderedIds(columns, a as string, d as string), [d, a, b, c])
})
