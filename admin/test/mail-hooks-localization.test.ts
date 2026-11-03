import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchConnectedMailConversation } from '../src/facades/mail/hooks.js'
import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'

await loadAllTestLanguages()

test('mail facade guard errors use the selected language', async () => {
  const previousLanguage = i18n.resolvedLanguage ?? i18n.language
  await i18n.changeLanguage('cs')
  try {
    await assert.rejects(
      fetchConnectedMailConversation({} as never, null, undefined),
      new Error(i18n.t('mailErrors.chooseConversation', { ns: 'mailConnections' })),
    )
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
