import assert from 'node:assert/strict'
import test from 'node:test'
import { agentMessageDisplayText } from '../src/i18n/agent-failure-notice.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { LANGUAGES } from '../src/i18n/languages.js'

await initializeLocalization()

test('hosted pending and closed reviews use human mail language in every supported locale', async () => {
  const previous = i18n.resolvedLanguage ?? i18n.language
  try {
    for (const { code } of LANGUAGES) {
      await i18n.changeLanguage(code)
      for (const [notice, key] of [
        [{ version: 1, key: 'approval_tool', partial: false, toolName: 'email_send' }, 'approvalEmail'],
        [{ version: 1, key: 'email_review_closed', partial: false, outcome: 'rejected' }, 'emailCancelled'],
        [{ version: 1, key: 'email_review_closed', partial: false, outcome: 'expired' }, 'emailExpired'],
      ]) {
        const text = agentMessageDisplayText({ content: 'Legacy tool email_send text', role: 'assistant',
          metadata: { approvalGate: { notice } } })
        assert.equal(text, i18n.t(`runNotice.${key}`, { ns: 'channels' }), code)
        assert.doesNotMatch(text, /email_send|runNotice\./, code)
      }
    }
  } finally { await i18n.changeLanguage(previous) }
})
