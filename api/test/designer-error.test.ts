import assert from 'node:assert/strict'
import test from 'node:test'

import { ProviderHttpError } from '@nessie/runtime'
import { designerErrorCodeFor, reportDesignerEmptyAnswer, reportDesignerFailure } from '../src/services/designer.js'

test('designer SSE preserves the classified Ledger credit refusal as a typed code', () => {
  const refusal = new ProviderHttpError(
    'openai-compatible chat request failed with HTTP 402',
    { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
  )

  assert.equal(designerErrorCodeFor(refusal), 'CREDITS_EXHAUSTED')
})

test('designer does not treat an unrelated provider HTTP 402 as a credit exhaustion', () => {
  const refusal = new ProviderHttpError(
    'provider account cannot run this model',
    { providerCode: 'model_access_denied', statusCode: 402 },
  )

  assert.equal(designerErrorCodeFor(refusal), 'UNAVAILABLE')
})

const fakeReply = () => {
  const logs: Array<{ level: string; fields: Record<string, unknown>; message: string }> = []
  const writes: string[] = []
  const log = (level: string) => (fields: Record<string, unknown>, message: string) => {
    logs.push({ level, fields, message })
  }
  const reply = {
    log: { error: log('error'), warn: log('warn') },
    raw: { write: (chunk: string) => { writes.push(chunk); return true } },
  }
  return { logs, reply: reply as unknown as Parameters<typeof reportDesignerFailure>[0], writes }
}

test('a designer failure inside the open stream is logged with its provider facts for Sentry', () => {
  const { logs, reply, writes } = fakeReply()
  const failure = new ProviderHttpError('ledger chat request failed with HTTP 503', { statusCode: 503 })

  reportDesignerFailure(reply, failure, 'agent')

  assert.equal(logs.length, 1)
  assert.equal(logs[0]?.level, 'error')
  assert.equal(logs[0]?.message, 'designer_chat_failed')
  assert.deepEqual(logs[0]?.fields.provider, { statusCode: 503 })
  assert.match(writes.join(''), /"code":"UNAVAILABLE"/)
})

test('an empty credit balance is a warning, not an error, and still reaches the browser as a credit refusal', () => {
  const { logs, reply, writes } = fakeReply()
  const refusal = new ProviderHttpError('HTTP 402', { creditRefusal: 'ledger', statusCode: 402 })

  reportDesignerFailure(reply, refusal, 'newsletter')

  assert.deepEqual(logs.map((entry) => [entry.level, entry.message]), [['warn', 'designer_chat_credits_exhausted']])
  assert.match(writes.join(''), /"code":"CREDITS_EXHAUSTED"/)
})

test('a designer turn with no words is reported as a failure', () => {
  const { logs, reply, writes } = fakeReply()

  reportDesignerEmptyAnswer(reply, 'agent')

  assert.deepEqual(logs.map((entry) => [entry.level, entry.message]), [['error', 'designer_chat_empty_answer']])
  assert.match(writes.join(''), /"code":"UNAVAILABLE"/)
})
