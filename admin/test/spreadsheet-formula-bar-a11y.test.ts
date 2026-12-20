import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  FORMULA_BAR_TEXTAREA_SELECTOR,
  syncFormulaBarAccessibility,
} from '../src/components/features/knowledge/spreadsheet/formula-bar-a11y.js'

const LOCALES = ['en-US', 'en-GB', 'cs', 'de', 'es', 'fr', 'it'] as const

const read = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('syncFormulaBarAccessibility applies a localized aria-label to the IronCalc formula bar textarea', () => {
  const attrs = new Map<string, string>()
  const textarea = {
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attrs.set(name, value) },
  }
  const selectors: string[] = []
  const host = {
    querySelectorAll: (selector: string) => {
      selectors.push(selector)
      return [textarea]
    },
  }

  const stop = syncFormulaBarAccessibility(host, 'Formula bar')
  assert.deepEqual(selectors, [FORMULA_BAR_TEXTAREA_SELECTOR])
  assert.equal(attrs.get('aria-label'), 'Formula bar')
  stop()
})

test('WorkbookHost wires the localized formulaBar label across all 7 locales', () => {
  const hostSource = read('../src/components/features/knowledge/spreadsheet/WorkbookHost.tsx')
  assert.match(hostSource, /t\('formulaBar'\)/)
  assert.match(hostSource, /syncFormulaBarAccessibility\(host, formulaBarLabel\)/)

  for (const locale of LOCALES) {
    const catalog = JSON.parse(read(`../src/i18n/locales/${locale}/spreadsheet.json`)) as Record<string, string>
    assert.equal(typeof catalog.formulaBar, 'string', `${locale} spreadsheet.json must define formulaBar`)
    assert.ok(catalog.formulaBar.trim().length > 0, `${locale} spreadsheet.json formulaBar must be non-empty`)
  }
})
