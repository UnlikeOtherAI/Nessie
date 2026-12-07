import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createInstance } from 'i18next'

import {
  describeScopes, FINANCE_SCOPES, SCOPE_ORDER, offeredScopes,
} from '../src/components/features/paired-agents/paired-agent-presentation.js'

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('both Finance permissions are offered once for the superuser', () => {
  assert.deepEqual([...FINANCE_SCOPES], ['finance_read', 'finance_write'])
  for (const scope of FINANCE_SCOPES) {
    assert.equal(SCOPE_ORDER.filter((value) => value === scope).length, 1)
    assert.deepEqual(offeredScopes([scope], true), [scope])
  }
})

test('only a platform superuser is offered Finance, and a held permission stays visible', () => {
  assert.deepEqual(offeredScopes(['boards_read', ...FINANCE_SCOPES], false), ['boards_read'])
  assert.match(source('components/features/paired-agents/PairedAgentDetail.tsx'),
    /superUser \|\| !FINANCE_SCOPES\.includes\(scope\)\s*\|\| credential\.scopes\.includes\(scope\)/u)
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
