import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { LocalInferenceApiError } from '../src/local-inference-api.js'
import { LocalInferenceFrameDeliveryError } from '../src/local-inference-frame-delivery.js'
import type { LocalInferenceStreamFrameType } from '../src/local-inference-frames.js'
import { runLocalInferenceGeneration } from '../src/local-inference-generation.js'
import type { OllamaChatEvent } from '../src/ollama-chat.js'
import { attempt, localResult } from './fixtures/local-inference-host.js'

type Frame = { type: LocalInferenceStreamFrameType; text: string }

const events = async function* (items: OllamaChatEvent[], gapMs = 0): AsyncGenerator<OllamaChatEvent> {
  for (const item of items) {
    if (gapMs) await delay(gapMs)
    yield item
  }
}

const generate = (input: {
  stream: AsyncGenerator<OllamaChatEvent>
  publish?: (frame: Frame) => Promise<void>
  coalesceMs?: number
}) => {
  const frames: Frame[] = []
  let terminated = 0
  const result = runLocalInferenceGeneration({
    attempt: attempt(), capability: () => localResult().capability, coalesceMs: input.coalesceMs ?? 20,
    origin: 'http://127.0.0.1:11434', signal: new AbortController().signal, think: true,
    stream: () => input.stream,
    publish: async (type, text) => {
      frames.push({ type, text })
      await input.publish?.({ type, text })
    },
    terminal: async () => { terminated += 1 },
  })
  return { result, frames, terminated: () => terminated }
}

test('a token stream travels as a few ordered frames, with its text and reasoning intact', async () => {
  const tokens = Array.from({ length: 40 }, (_, index) => `t${index} `)
  const g = generate({ stream: events([
    ...['I ', 'think ', 'so.'].map((thinking) => ({ done: false, thinking })),
    ...tokens.map((text) => ({ done: false, text })),
    { done: true, finishReason: 'stop' as const, inputTokens: 3, outputTokens: 43 },
  ]) })
  const result = await g.result
  assert.equal(result.reasoning, 'I think so.')
  assert.equal(result.content, tokens.join(''))
  assert.equal(g.terminated(), 1)
  assert.ok(g.frames.length < tokens.length / 4, `expected coalescing, got ${g.frames.length} frames`)
  // Order is kept across the reasoning-to-text switch and within each kind.
  const kinds = g.frames.map((frame) => frame.type)
  assert.equal(kinds.lastIndexOf('reasoning_text.delta') < kinds.indexOf('output_text.delta'), true)
  assert.equal(g.frames.filter((frame) => frame.type === 'reasoning_text.delta').map((frame) => frame.text).join(''),
    'I think so.')
  assert.equal(g.frames.filter((frame) => frame.type === 'output_text.delta').map((frame) => frame.text).join(''),
    tokens.join(''))
})

test('a slow relay does not pace the model stream, and every frame is delivered before the terminal proof', async () => {
  let delivered = 0
  let streamed = 0
  const g = generate({
    stream: (async function* () {
      for (let index = 0; index < 12; index += 1) {
        streamed += 1
        yield { done: false, text: `w${index} ` }
        await delay(5)
      }
      // The relay is far behind the stream when the model finishes.
      assert.ok(delivered < streamed)
      yield { done: true, finishReason: 'stop' as const }
    })(),
    publish: async () => { await delay(60); delivered += 1 },
    coalesceMs: 1,
  })
  const result = await g.result
  assert.equal(result.content, Array.from({ length: 12 }, (_, index) => `w${index} `).join(''))
  assert.equal(delivered, g.frames.length)
  assert.equal(g.terminated(), 1)
})

test('a definitive relay refusal stops the generation; an ambiguous one drains to its terminal proof', async () => {
  const refused = generate({ stream: events([
    { done: false, text: 'a' }, { done: false, text: 'b' }, { done: false, text: 'c' },
    { done: true, finishReason: 'stop' as const },
  ], 30), publish: async () => { throw new LocalInferenceApiError('LOCAL_ATTEMPT_FENCED', 409) }, coalesceMs: 1 })
  await assert.rejects(refused.result, (error: unknown) =>
    error instanceof LocalInferenceApiError && error.code === 'LOCAL_ATTEMPT_FENCED')
  assert.equal(refused.terminated(), 0)

  const ambiguous = generate({ stream: events([
    { done: false, text: 'a' }, { done: false, text: 'b' }, { done: true, finishReason: 'stop' as const },
  ], 30), publish: async () => {
    throw new LocalInferenceFrameDeliveryError(new LocalInferenceApiError('LOCAL_INFERENCE_API_TIMEOUT'))
  }, coalesceMs: 1 })
  await assert.rejects(ambiguous.result, (error: unknown) => error instanceof LocalInferenceFrameDeliveryError)
  // The stream was read to its natural end, so the physical slot is released.
  assert.equal(ambiguous.terminated(), 1)
})
