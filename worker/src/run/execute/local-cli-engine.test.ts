import assert from 'node:assert/strict'
import test from 'node:test'

import { localInferenceUnavailableNotice } from './local-inference-binding.js'
import { LocalInferenceDispatchError } from './local-inference-dispatch-error.js'

/**
 * Claude Code or Codex on a computer (executor/docs/local-cli-engines.md):
 * its closed refusal codes become plain notices, and a stop only the
 * computer's owner can fix says so instead of sending anyone to Settings.
 */
test('a CLI host\'s refusal codes become notices that say what happened', () => {
  const notice = (code: string) => {
    const error = new LocalInferenceDispatchError(code)
    return [error.notice, error.retryable]
  }
  assert.deepEqual(notice('cli_signed_out'), ['local_cli_signed_out', false])
  assert.deepEqual(notice('cli_not_installed'), ['local_cli_missing', false])
  assert.deepEqual(notice('cli_unsupported'), ['local_cli_outdated', false])
  assert.deepEqual(notice('session_stopped'), ['local_cli_stopped', false])
  assert.deepEqual(notice('cancelled'), ['local_cli_stopped', false])
  assert.deepEqual(notice('model_changed'), ['local_configuration', false])
  assert.deepEqual(notice('inference_incomplete'), ['local_inference', false], 'never retried into a second turn')
})

test('a stop fixed on the computer names it, and never sends anyone to repair the model', () => {
  const reason = 'Claude Code on Mac mini is signed out. Run `claude` on that computer to sign in'
  const owner = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: true, reason,
    remedy: 'on-computer' })
  assert.equal(owner, `${reason}.`)
  const teammate = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: false, reason,
    remedy: 'on-computer' })
  assert.match(teammate, /Only the computer's owner can change that\.$/)
  for (const notice of [owner, teammate]) assert.doesNotMatch(notice, /Settings → Model|Choose again|repair/i)
})
