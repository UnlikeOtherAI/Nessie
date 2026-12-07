import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createInstance } from 'i18next'

import {
  describeScopes, SCOPE_ORDER, offeredScopes,
} from '../src/components/features/paired-agents/paired-agent-presentation.js'

test('coding consent permissions are visible independently and can be selected separately', () => {
  for (const scope of ['coding_sessions_read', 'coding_sessions_execute'] as const) {
    assert.equal(SCOPE_ORDER.filter(value => value === scope).length, 1)
    assert.deepEqual(offeredScopes([scope], true), [scope])
  }
})

for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
  test(`${locale}: the credential summary never implies read from execute`, async () => {
    const settings = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/settings.json`, import.meta.url), 'utf8'))
    const i18n = createInstance()
    await i18n.init({ lng: locale, fallbackLng: false, resources: { [locale]: { settings } } })
    const t = i18n.getFixedT(locale, 'settings')
    const read = settings.pairedAgents.scopeSummary.codingSessionsRead
    const execute = settings.pairedAgents.scopeSummary.codingSessionsExecute
    assert.ok(read && execute && read !== execute)
    assert.equal(describeScopes(['coding_sessions_read'], t), read)
    assert.equal(describeScopes(['coding_sessions_execute'], t), execute)
    assert.equal(describeScopes(['coding_sessions_read', 'coding_sessions_execute'], t),
      [read, execute].join(settings.pairedAgents.scopeSummary.separator))
    for (const scope of ['coding_sessions_read', 'coding_sessions_execute']) {
      for (const field of ['label', 'detail']) assert.ok(settings.pairedAgents.scopes[scope][field])
    }
  })
}
