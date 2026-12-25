import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as T

test('native newsletter recipient counts use the translated labels in every supported language', () => {
  const { strings } = read<{
    strings: Record<string, { localizations: Record<string, { stringUnit: { value: string; state: string } }> }>
  }>('../../modules/nessie-chat/ios/ClientsNewsletter.xcstrings')

  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it', 'en']) {
    const source = locale === 'en' ? 'en-GB' : locale
    const { recipients } = read<{ recipients: Record<string, string> }>(
      `../../../admin/src/i18n/locales/${source}/commsNewsletter.json`,
    )
    for (const field of ['opens', 'clicks']) {
      const key = `recipients.${field}`
      const unit = strings[key]?.localizations[locale]?.stringUnit
      assert.equal(unit?.state, 'translated', `${locale} ${key}`)
      assert.equal(unit.value, recipients[field], `${locale} ${key}`)
    }
  }
})
