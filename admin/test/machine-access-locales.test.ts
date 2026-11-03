import assert from 'node:assert/strict'
import test from 'node:test'

import i18n from '../src/i18n/i18n'
import { loadAllTestLanguages } from './support/localization-assertions.js'

await loadAllTestLanguages()

// Exercise composed status/refusal copy with real interpolation in every catalog.
test('machine access messages are translated and interpolate their composed parts in every locale', async () => {
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const localized = i18n.cloneInstance({ lng: locale })
    await localized.changeLanguage(locale)
    const t = localized.getFixedT(locale, 'triggers')
    const state = t('machineAccess.stateLine.suspended', {
      because: t('machineAccess.suspended.trigger_changed', { owner: 'Ondrej' }),
      owner: 'Ondrej',
    })
    assert.ok(!state.includes('{{'), `${locale} state line has unresolved interpolation`)
    assert.ok(state.includes('Ondrej'), `${locale} state line lost its owner`)
    assert.ok(t('machineAccess.refusal.offline', { machine: 'Minis' }).includes('Minis'))
  }

  const localized = i18n.cloneInstance({ lng: 'cs' })
  await localized.changeLanguage('cs')
  const t = localized.getFixedT('cs', 'triggers')
  const czechQueued = t('machineAccess.ticket.queued', {
    position: t('machineAccess.ticket.position', { position: 2 }),
    reason: t('machineAccess.ticket.machinesOffline'),
  })
  assert.equal(czechQueued, 've frontě: pozice 2, stroje jsou offline')
  assert.equal(t('machineAccess.hourUnit', { count: 1 }), 'hodina')
  assert.equal(t('machineAccess.hourUnit', { count: 3 }), 'hodiny')
  assert.equal(t('machineAccess.hourUnit', { count: 5 }), 'hodin')
})
