import assert from 'node:assert/strict'
import test from 'node:test'
import { createInstance, type TFunction } from 'i18next'
import enGBSpreadsheet from '../src/i18n/locales/en-GB/spreadsheet.json'
import frSpreadsheet from '../src/i18n/locales/fr/spreadsheet.json'
import type { SpreadsheetFilterCriterion } from '../src/facades/knowledge/spreadsheet-hooks'
import { criterionLabel } from '../src/components/features/knowledge/spreadsheet/FilterChipsBar'

const translator = async (locale: 'en-GB' | 'fr'): Promise<TFunction<'spreadsheet'>> => {
  const instance = createInstance()
  await instance.init({
    lng: locale,
    resources: { [locale]: { spreadsheet: locale === 'fr' ? frSpreadsheet : enGBSpreadsheet } },
    ns: ['spreadsheet'],
    defaultNS: 'spreadsheet',
    interpolation: { escapeValue: false },
  })
  return instance.getFixedT(locale, 'spreadsheet') as TFunction<'spreadsheet'>
}

test('filter chips localize condition wording and retain cell values', async () => {
  const criterion: SpreadsheetFilterCriterion = { kind: 'condition', op: 'contains', value: 'live' }
  const en = await translator('en-GB')
  const fr = await translator('fr')

  assert.equal(criterionLabel(3, criterion, undefined, en), 'Column C contains live')
  assert.equal(criterionLabel(3, criterion, 'Revenue', fr), 'Revenue contient live')
})

test('filter chips summarize selected values and blank cells', async () => {
  const criterion: SpreadsheetFilterCriterion = {
    kind: 'values',
    values: ['Open', 'In progress', 'Done'],
    blanks: true,
  }
  const fr = await translator('fr')

  assert.equal(
    criterionLabel(1, criterion, undefined, fr),
    'Colonne A : Open, In progress +1 de plus, cellules vides incluses',
  )
})
