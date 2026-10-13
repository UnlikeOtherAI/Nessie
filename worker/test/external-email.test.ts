import assert from 'node:assert/strict'
import test from 'node:test'
import { externalEmailDraftEligible } from '../src/run/external-email.js'
import type { ExternalTurnOutcome } from '../src/run/external-chat-turn.js'

test('external errors, setup failures, missing host acknowledgement and empty replies cannot become drafts', () => {
  const valid: ExternalTurnOutcome = { content: 'Prosím, tady je návrh. thx m8', replyAvailable: true,
    runStatus: 'completed', agentStatus: 'idle', uiCards: [],
    external: { product: 'deepsignal', conversationId: 'conversation', turnId: 'turn' } }
  assert.equal(externalEmailDraftEligible(valid), true)
  for (const outcome of [{ ...valid, runStatus: 'failed' as const },
    { ...valid, replyAvailable: false }, { ...valid, external: undefined }]) {
    assert.equal(externalEmailDraftEligible(outcome), false)
  }
})
