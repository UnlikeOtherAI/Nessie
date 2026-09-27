import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { TOOL_CATEGORIES } from '@nessie/schemas'

const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']

test('every agent tool category has a label and description in each supported locale', () => {
  for (const locale of locales) {
    const catalog = JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${locale}/agents.json`, import.meta.url), 'utf8',
    )) as { overhaul?: { toolCategories?: Record<string, { description?: string; label?: string }> } }
    for (const category of TOOL_CATEGORIES) {
      const translated = catalog.overhaul?.toolCategories?.[category.id]
      assert.ok(translated?.label, `${locale} is missing ${category.id} label`)
      assert.ok(translated?.description, `${locale} is missing ${category.id} description`)
    }
  }
})
