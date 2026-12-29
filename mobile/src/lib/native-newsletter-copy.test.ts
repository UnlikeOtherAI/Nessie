import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as T

test('native newsletter counts and campaign rates use the same labels as the web in every language', () => {
  const { strings } = read<{
    strings: Record<string, { localizations: Record<string, { stringUnit: { value: string; state: string } }> }>
  }>('../../modules/nessie-chat/ios/ClientsNewsletter.xcstrings')

  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it', 'en']) {
    const source = locale === 'en' ? 'en-GB' : locale
    const { recipients, performance } = read<{
      recipients: Record<string, string>
      performance: Record<string, string>
    }>(
      `../../../admin/src/i18n/locales/${source}/commsNewsletter.json`,
    )
    for (const [key, label] of Object.entries({
      'recipients.opens': recipients.opens,
      'recipients.clicks': recipients.clicks,
      'performance.ranked': performance.ranked,
      'performance.unsubscribedDetail': performance.unsubscribedDetail,
      'performance.ofDelivered': performance.ofDelivered,
      'performance.ofDelivered_one': performance.ofDelivered_one,
      'performance.ofDelivered_other': performance.ofDelivered_other,
      'performance.ofDelivered_few': performance.ofDelivered_few ?? performance.ofDelivered,
    })) {
      const unit = strings[key]?.localizations[locale]?.stringUnit
      assert.equal(unit?.state, 'translated', `${locale} ${key}`)
      assert.equal(unit.value, label, `${locale} ${key}`)
    }
  }
})
