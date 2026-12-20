import assert from 'node:assert/strict'
import test from 'node:test'

import i18n, { initializeLocalization } from '../src/i18n/i18n'

await initializeLocalization()

const EXPECTED_GUEST_LABELS: Record<string, string> = {
  'en-GB': 'Guest',
  'en-US': 'Guest',
  cs: 'Host',
  de: 'Gast',
  es: 'Invitado',
  fr: 'Invité',
  it: 'Ospite',
}

test('members.roles.guest resolves to a human label across all 7 locales', async () => {
  for (const [locale, expected] of Object.entries(EXPECTED_GUEST_LABELS)) {
    const localized = i18n.cloneInstance({ lng: locale })
    await localized.changeLanguage(locale)
    const t = localized.getFixedT(locale, 'settings')
    const resolved = t('members.roles.guest')
    assert.equal(resolved, expected, `${locale} should translate members.roles.guest`)
    assert.notEqual(resolved, 'members.roles.guest', `${locale} must not leak raw i18n key`)
  }
})
