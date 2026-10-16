import assert from 'node:assert/strict'
import test from 'node:test'

import { gmailDraftHoldOptions, parseGmailUndoWindowMs, resolveGmailUndoWindowMs } from '../src/config/gmail-undo-window.js'

const ENV_NAME = 'NESSIE_GMAIL_UNDO_WINDOW_MS'

test('Gmail undo duration parsing is pure and accepts explicit zero', () => {
  assert.equal(parseGmailUndoWindowMs(undefined), 15_000, 'unset uses the documented default')
  assert.equal(parseGmailUndoWindowMs('23000'), 23_000, 'configured milliseconds are preserved')
  assert.equal(parseGmailUndoWindowMs('0'), 0, 'zero explicitly disables the hold')
  assert.equal(resolveGmailUndoWindowMs({}), 15_000, 'the adapter uses its supplied environment only')
  assert.equal(resolveGmailUndoWindowMs({ NESSIE_GMAIL_UNDO_WINDOW_MS: '23000' }), 23_000)
  assert.deepEqual(gmailDraftHoldOptions(resolveGmailUndoWindowMs({})), { holdMs: 15_000 })
  assert.deepEqual(gmailDraftHoldOptions(resolveGmailUndoWindowMs({ NESSIE_GMAIL_UNDO_WINDOW_MS: '23000' })), {
    holdMs: 23_000,
  })
  assert.deepEqual(gmailDraftHoldOptions(23_000, true), {}, 'immediate is an explicit per-send override')
  assert.deepEqual(gmailDraftHoldOptions(0), { holdMs: 0 }, 'zero is sent explicitly across the package boundary')

  for (const invalid of ['abc', '', '-1', '1.5', '9007199254740992']) {
    assert.throws(
      () => parseGmailUndoWindowMs(invalid),
      new RegExp(`${ENV_NAME} must be`),
      `${JSON.stringify(invalid)} must fail fast`,
    )
  }
})
