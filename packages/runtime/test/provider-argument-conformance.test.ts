import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderProtocolCaptureEvent } from '../src/inference/provider-protocol-capture.js'
import { ProviderInvocationError, type ProviderToolCall } from '../src/inference/types.js'
import { scriptedAcceptedArguments, scriptedRejectedArguments } from './provider-argument-corpus.fixture.js'
import { runScriptedArgumentCase, scriptedLanes, scriptedRoutes } from './provider-argument-transport.fixture.js'

for (const route of scriptedRoutes) {
  for (const lane of scriptedLanes) {
    for (const fixture of scriptedAcceptedArguments) {
      test(`SCRIPTED ${route.name} ${lane.name} ${fixture.format}: ${fixture.id}`, async context => {
        const expected = fixture.expected
        assert.equal(expected.accepted, true)
        if (!expected.accepted) throw new Error('Accepted corpus fixture has a rejection expectation')
        assert.equal(fixture.provenance, 'SCRIPTED')
        const handled: ProviderToolCall[] = []
        const capture: ProviderProtocolCaptureEvent[] = []
        const { result, events } = await runScriptedArgumentCase({ context, route, lane, fixture, handled, capture })
        assert.deepEqual(result.toolCalls, expected.calls)
        assert.deepEqual(handled, expected.calls, 'only complete original argument values reach the sentinel')
        assert.equal(result.outputText, expected.outputText)
        assert.equal(result.reasoningText, expected.reasoningText)
        assert.equal(result.finishReason, expected.finishReason)
        assert.equal(result.invocation.finishReason, expected.finishReason)
        assert.deepEqual(result.invocation.usage, expected.usage)
        assert.equal(result.invocation.model, route.modelName)
        assert.equal(result.invocation.provider, route.provider)
        const capturedRawArguments: Record<number, string> = {}
        const capturedArgumentBytes: Record<number, number> = {}
        const fragmentPresence: boolean[] = []
        for (const event of capture) {
          if (event.type !== 'tool_fragment') continue
          assert.equal(event.omitted, false)
          fragmentPresence.push(event.argumentsPresent)
          if (!event.argumentsPresent) {
            assert.equal(event.argumentFragment, undefined)
            assert.equal(event.argumentBytes, 0)
            continue
          }
          assert.equal(typeof event.argumentFragment, 'string')
          capturedRawArguments[event.index] = (capturedRawArguments[event.index] ?? '') + event.argumentFragment
          capturedArgumentBytes[event.index] = (capturedArgumentBytes[event.index] ?? 0) + event.argumentBytes
        }
        assert.deepEqual(fragmentPresence, expected.fragmentPresence ?? fragmentPresence.map(() => true))
        assert.deepEqual(capturedRawArguments, expected.rawArguments, 'capture must retain original argument bytes')
        assert.deepEqual(capturedArgumentBytes, Object.fromEntries(Object.entries(expected.rawArguments)
          .map(([index, raw]) => [index, Buffer.byteLength(raw, 'utf8')])))
        assert.equal(capture.filter(event => event.type === 'terminal').length, 1)
        const terminal = capture.at(-1)
        assert.equal(terminal?.type, 'terminal')
        if (terminal?.type !== 'terminal') throw new Error('Missing capture terminal')
        assert.equal(terminal.outcome, 'complete')
        assert.equal(terminal.captureComplete, true)
        assert.equal(terminal.omittedEvents, 0)
        assert.deepEqual(terminal.usage, expected.usage)
        if (fixture.format === 'sse') {
          const rawArguments: Record<number, string> = {}
          for (const event of events) {
            if (event.type !== 'tool_call.delta') continue
            rawArguments[event.index] = (rawArguments[event.index] ?? '') + event.text
          }
          assert.deepEqual(rawArguments, expected.rawArguments, 'argument bytes must survive frame assembly')
          assert.equal(events.filter(event => event.type === 'output_text.delta').map(event => event.text).join(''),
            expected.outputText)
          assert.equal(events.filter(event => event.type === 'reasoning_text.delta').map(event => event.text).join(''),
            expected.reasoningText ?? '')
        }
      })
    }
    for (const fixture of scriptedRejectedArguments) {
      test(`SCRIPTED ${route.name} ${lane.name} ${fixture.format} rejects: ${fixture.id}`, async context => {
        const expected = fixture.expected
        assert.equal(expected.accepted, false)
        if (expected.accepted) throw new Error('Rejected corpus fixture has an acceptance expectation')
        const handled: ProviderToolCall[] = []
        const capture: ProviderProtocolCaptureEvent[] = []
        await assert.rejects(runScriptedArgumentCase({ context, route, lane, fixture, handled, capture }), error => {
          assert.ok(error instanceof ProviderInvocationError)
          assert.equal(error.providerCode, `openai_protocol_${expected.code}`)
          assert.equal(error.invocation.provider, route.provider)
          assert.equal(error.invocation.model, route.modelName)
          assert.ok(!error.message.includes('fixture_private_sentinel'), 'protocol errors must not expose payloads')
          assert.ok(!error.message.includes('_raw'), 'invalid input must not become a repaired tool argument')
          if (expected.usage) assert.deepEqual(error.invocation.usage, expected.usage)
          if (expected.finishReason) assert.equal(error.invocation.finishReason, expected.finishReason)
          return true
        })
        assert.deepEqual(handled, [], 'no call from an invalid response may enter the handler sentinel')
        if (fixture.id === 'arguments-""' || fixture.id === 'nonstring-or-missing-undefined') {
          const fragment = capture.find(event => event.type === 'tool_fragment')
          assert.equal(fragment?.type, 'tool_fragment')
          if (fragment?.type !== 'tool_fragment') throw new Error('Missing argument presence capture')
          const explicitlyEmpty = fixture.id === 'arguments-""'
          assert.equal(fragment.argumentsPresent, explicitlyEmpty)
          assert.equal(fragment.argumentBytes, 0)
          assert.equal(fragment.argumentFragment, explicitlyEmpty ? '' : undefined)
        }
      })
    }
  }
}
