import assert from 'node:assert/strict'
import test from 'node:test'
import { reviveComposerDraft } from '../src/components/features/channels/composer-draft'

test('an unresolved send retains the exact chosen browser reference without rewriting text', () => {
  const deviceId = 'aaaaaaaa-0000-4000-8000-000000000001'
  const stored = { text: 'Mrkni na to v mém prohlížeči, pls', attachments: [], sendAttempt: {
    clientMessageId: 'same-send', content: 'Mrkni na to v mém prohlížeči, pls', agentMentions: [],
    extras: { kelpieDeviceId: deviceId, nativeBrowserClientId: 'bbbbbbbb-0000-4000-8000-000000000002',
      nativeBrowserInstallationId: 'cccccccc-0000-4000-8000-000000000003' },
  } }
  const revived = reviveComposerDraft(JSON.parse(JSON.stringify(stored)))
  assert.equal(revived?.text, stored.text)
  assert.deepEqual(revived?.sendAttempt?.extras, stored.sendAttempt.extras)
  assert.equal(revived?.sendAttempt?.clientMessageId, 'same-send')
  stored.sendAttempt.extras.kelpieDeviceId = 'https://untrusted.test/browser'
  assert.equal(reviveComposerDraft(stored)?.sendAttempt?.extras.kelpieDeviceId, undefined)
})
