import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createInstance } from 'i18next'

import {
  describeScopes, SCOPE_ORDER, offeredScopes,
} from '../src/components/features/paired-agents/paired-agent-presentation.js'

const FINANCE_SCOPES = ['finance_read', 'finance_write'] as const

test('Finance permissions are offered independently and only when requested', () => {
  assert.deepEqual(offeredScopes(['boards_read']), ['boards_read'])
  for (const scope of FINANCE_SCOPES) {
    assert.equal(SCOPE_ORDER.filter(value => value === scope).length, 1)
    assert.deepEqual(offeredScopes([scope]), [scope])
  }
})

for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
  test(`${locale}: Finance consent describes read and write permissions separately`, async () => {
    const settings = JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${locale}/settings.json`, import.meta.url), 'utf8'))
    const paired = settings.pairedAgents
    for (const scope of FINANCE_SCOPES) {
      for (const field of ['label', 'detail']) assert.ok(paired.scopes[scope][field], `${scope}.${field}`)
    }
    const i18n = createInstance()
    await i18n.init({ lng: locale, fallbackLng: false, resources: { [locale]: { settings } } })
    const t = i18n.getFixedT(locale, 'settings')
    assert.equal(describeScopes(['finance_read'], t), paired.scopeSummary.financeRead)
    assert.equal(describeScopes(['finance_write'], t), paired.scopeSummary.financeWrite)
    assert.equal(describeScopes(['finance_read', 'finance_write'], t),
      [paired.scopeSummary.financeRead, paired.scopeSummary.financeWrite].join(paired.scopeSummary.separator))
  })
}
