import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { LocalInferenceAttemptRequestSchema } from '@nessie/schemas'

import { localCliEngineRefusal, localCliFrameError, runLocalCliEngine } from './local-cli-engine.js'
import { localInferenceUnavailableNotice, type RunLocalInferenceBinding } from './local-inference-binding.js'
import { localInferenceRequestIdentity } from './local-inference-dispatch.js'

/** Claude Code and Codex on a computer (executor docs/local-cli-engines.md §3). */
const binding = (cli?: RunLocalInferenceBinding['cli']): RunLocalInferenceBinding => ({
  bindingId: randomUUID(), hostEpoch: 3, hostId: randomUUID(), manifestDigest: 'd'.repeat(64),
  modelName: cli ? 'cli:codex' : 'qwen3', numCtx: 100_000, revision: 1, ...(cli ? { cli } : {}),
})
const codex = { engine: 'codex' as const, computerLabel: 'Mac mini' }
const identity = (input: Partial<Parameters<typeof localInferenceRequestIdentity>[0]> = {}) =>
  localInferenceRequestIdentity({ binding: binding(codex), messages: [{ role: 'user', content: 'Hi' }],
    runId: randomUUID(), thinking: false, tools: [], ...input })
const sealed = (request: ReturnType<typeof localInferenceRequestIdentity>) => LocalInferenceAttemptRequestSchema.parse({
  ...request, attemptId: randomUUID(), deadlineAt: new Date(Date.now() + 60_000).toISOString(),
  invocationId: 'invocation', runFence: 'fence' })

test('a CLI attempt carries no output cap, no inference source and no thinking, but its effort', () => {
  const request = identity({ maxOutputTokens: 4096, thinking: true, reasoningEffort: 'high' })
  assert.equal('maxOutputTokens' in request, false, 'the CLIs have no per-call cap')
  assert.equal('inferenceSource' in request, false)
  assert.equal('thinking' in request, false)
  assert.equal(request.reasoningEffort, 'high')
  assert.equal(request.numCtx, 100_000, 'the ordinary budget travels as numCtx')
  assert.equal(sealed(request).modelName, 'cli:codex')
  // The effort reaches the CLI on every turn, a silent one too; one it cannot take is left out.
  assert.equal(identity({ reasoningEffort: 'low' }).reasoningEffort, 'low')
  assert.equal('reasoningEffort' in identity({ reasoningEffort: 'xhigh', thinking: true }), false)
  assert.equal('sessionId' in request, false,
    'Nessie has no §11 session for a run yet; the attempt counts under its run')

  const weights = localInferenceRequestIdentity({ binding: binding(), maxOutputTokens: 4096,
    messages: [{ role: 'user', content: 'Hi' }], runId: randomUUID(), thinking: false, tools: [] })
  assert.equal(weights.maxOutputTokens, 4096, 'a local-weights attempt is unchanged')
})

test('a CLI attempt sends only text', () => {
  assert.throws(() => identity({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Look' },
    { type: 'image', imageUrl: 'data:image/png;base64,AAAA' }] }] }),
  (error: unknown) => error instanceof Error && error.message === 'unsupported_capability')
})

test('each refusal of the engine is said in plain words naming the engine and computer', () => {
  const expected = {
    cli_signed_out: 'local_cli_signed_out', cli_not_installed: 'local_cli_not_installed',
    cli_unsupported: 'local_cli_unsupported', session_stopped: 'local_cli_stopped', cancelled: 'local_cli_stopped',
    inference_incomplete: 'local_cli_incomplete', model_changed: 'local_cli_changed',
  }
  for (const [code, notice] of Object.entries(expected)) {
    const error = localCliFrameError(code, codex)
    assert.equal(error.notice, notice, code)
    assert.equal(error.retryable, false)
    assert.equal(error.noticeDetail.subject, 'Codex')
    assert.equal(error.noticeDetail.computer, 'Mac mini')
  }
  assert.equal(localCliFrameError('cli_signed_out', codex).noticeDetail.command, 'codex')
  assert.equal(localCliFrameError('cli_signed_out', { engine: 'claude-code', computerLabel: 'Maxis' })
    .noticeDetail.command, 'claude')
  assert.equal(localCliFrameError('unsupported_capability', codex).notice, 'local_configuration')
  // The same code from a local-weights host keeps its own meaning.
  assert.equal(localCliFrameError('cancelled', undefined).notice, 'local_inference')
})

test('a withdrawn engine says why, and tells only its owner what to do on the computer', () => {
  const off = localCliEngineRefusal(codex, { withdrawnReason: 'switched_off', signedOut: false })
  assert.equal(off?.reason, 'Codex is turned off on Mac mini')
  assert.equal(off?.modelFailureReason, 'local_configuration')
  const out = localCliEngineRefusal(codex, { withdrawnReason: null, signedOut: true })
  assert.deepEqual(out, { reason: 'Codex on Mac mini is signed out',
    ownerStep: 'Run `codex` on that computer to sign in', modelFailureReason: 'local_cli_signed_out' })
  const missing = localCliEngineRefusal(codex, { withdrawnReason: 'not_installed', signedOut: false })
  assert.equal(missing?.reason, 'Codex is not on Mac mini')
  assert.equal(missing?.modelFailureReason, 'local_cli_not_installed')
  assert.equal(localCliEngineRefusal(codex, { withdrawnReason: null, signedOut: false }), null)

  const notice = (isOwnerViewing: boolean) => localInferenceUnavailableNotice({ agentId: randomUUID(),
    isOwnerViewing, reason: out!.reason, ownerStep: out!.ownerStep, remedy: 'computer' })
  assert.equal(notice(true), 'Codex on Mac mini is signed out. Run `codex` on that computer to sign in, then send '
    + 'your message again.')
  assert.equal(notice(false),
    'Codex on Mac mini is signed out. It works again once its owner makes it available there.')
})

test('only a local_cli host with a known engine is a CLI engine', () => {
  assert.deepEqual(runLocalCliEngine({ role: 'local_cli', cliEngine: 'codex' }, 'Mac mini'), codex)
  assert.equal(runLocalCliEngine({ role: 'local_weights', cliEngine: null }, 'Mac mini'), null)
  assert.equal(runLocalCliEngine({ role: 'local_cli', cliEngine: 'gemini' }, 'Mac mini'), null)
})
