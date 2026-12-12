import type { InvocationUsage, ProviderToolCall } from '../src/inference/types.js'

/** Hand-authored wire examples. None is an actual provider response capture. */
export type ScriptedArgumentCase = {
  provenance: 'SCRIPTED'
  id: string
  format: 'json' | 'sse'
  wire: string
  expected: {
    accepted: true
    calls: ProviderToolCall[]
    rawArguments: Record<number, string>
    fragmentPresence?: boolean[]
    outputText: string
    reasoningText?: string
    finishReason: 'tool-call' | 'stop'
    usage: InvocationUsage
  } | {
    accepted: false
    code: 'malformed_frame' | 'invalid_chunk' | 'invalid_tool_call' | 'missing_tool_identity'
      | 'invalid_tool_arguments' | 'incomplete_tool_call' | 'incomplete_stream'
    usage?: InvocationUsage
    finishReason?: 'length'
  }
}

export const scriptedUsage = { prompt_tokens: 19, completion_tokens: 7, total_tokens: 26 }
export const expectedUsage = { inputTokens: 19, outputTokens: 7, totalTokens: 26 }
const usageFrame = { choices: [], usage: scriptedUsage }
const finish = (reason = 'tool_calls') => ({ choices: [{ delta: {}, finish_reason: reason }] })
const delta = (toolCalls: unknown[], extra: Record<string, unknown> = {}) => ({
  choices: [{ delta: { ...extra, tool_calls: toolCalls } }],
})
const call = (argumentsValue: unknown = '{}') => ({
  index: 0, id: 'call-0', type: 'function', function: { name: 'fixture_read', arguments: argumentsValue },
})
const sse = (...frames: Array<Record<string, unknown> | string>): string =>
  frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join('')

export const exactArgumentBytes = ' {"title":"Příští krok 🧭","filter":{"endpointIds":["endpoint-b","endpoint-a"],'
  + '"draftOnly":false,"deletedAt":null},"steps":[{"text":"Read \\\"one\\\"","order":2},'
  + '{"text":"Then \\\\ two","order":1}],"count":0} '
const exactArguments: Record<string, unknown> = {
  title: 'Příští krok 🧭', filter: { endpointIds: ['endpoint-b', 'endpoint-a'], draftOnly: false, deletedAt: null },
  steps: [{ text: 'Read "one"', order: 2 }, { text: 'Then \\ two', order: 1 }], count: 0,
}
const readCall = (argumentsValue: Record<string, unknown> = {}) => ({
  toolCallId: 'call-0', toolName: 'fixture_read', arguments: argumentsValue,
})
const accepted = (
  id: string, format: 'json' | 'sse', wire: string,
  expected: Omit<Extract<ScriptedArgumentCase['expected'], { accepted: true }>, 'accepted'>,
): ScriptedArgumentCase => ({ provenance: 'SCRIPTED', id, format, wire, expected: { accepted: true, ...expected } })
const rejected = (
  id: string, format: 'json' | 'sse', wire: string,
  code: Extract<ScriptedArgumentCase['expected'], { accepted: false }>['code'],
  facts: { usage?: InvocationUsage; finishReason?: 'length' } = {},
): ScriptedArgumentCase => ({ provenance: 'SCRIPTED', id, format, wire,
  expected: { accepted: false, code, ...facts } })
const completeStream = (toolCalls: unknown[], reason = 'tool_calls'): string =>
  sse(delta(toolCalls), finish(reason), usageFrame, '[DONE]')
const jsonResponse = (toolCalls: unknown[], reason = 'tool_calls'): string => JSON.stringify({
  choices: [{ message: { content: null, tool_calls: toolCalls }, finish_reason: reason }], usage: scriptedUsage,
})

const splitAt = exactArgumentBytes.indexOf('🧭') + 2
const firstFragment = exactArgumentBytes.slice(0, splitAt)
const secondFragment = exactArgumentBytes.slice(splitAt)

export const scriptedAcceptedArguments: ScriptedArgumentCase[] = [
  accepted('split-interleaved-mixed-content', 'sse', sse(
    delta([{ index: 1, id: 'call-1', type: 'function', function: { name: 'fixture_empty', arguments: '' } }]),
    delta([{ ...call(''), index: 0 }], { content: 'Checking. ', reasoning_content: 'Use the exact scope. ' }),
    delta([{ index: 0, function: { arguments: firstFragment } }, { index: 1, function: { arguments: '{' } }],
      { content: 'Ready.', reasoning_content: 'Keep order.' }),
    delta([{ index: 1, function: { arguments: '}' } }, { index: 0, function: { arguments: secondFragment } }]),
    finish(), usageFrame, '[DONE]',
  ), { calls: [readCall(exactArguments), { toolCallId: 'call-1', toolName: 'fixture_empty', arguments: {} }],
    rawArguments: { 0: exactArgumentBytes, 1: '{}' }, outputText: 'Checking. Ready.',
    reasoningText: 'Use the exact scope. Keep order.', finishReason: 'tool-call', usage: expectedUsage }),
  accepted('explicit-empty-object', 'sse', completeStream([call('{}')]), {
    calls: [readCall()], rawArguments: { 0: '{}' }, outputText: '', finishReason: 'tool-call', usage: expectedUsage,
  }),
  accepted('empty-fragment-before-object', 'sse', sse(
    delta([call('')]), delta([{ index: 0, function: { arguments: '{}' } }]), finish(), usageFrame, '[DONE]',
  ), { calls: [readCall()], rawArguments: { 0: '{}' }, outputText: '', finishReason: 'tool-call', usage: expectedUsage }),
  accepted('missing-announcement-arguments-before-object', 'sse', sse(
    delta([{ index: 0, id: 'call-0', type: 'function', function: { name: 'fixture_read' } }]),
    delta([{ index: 0, function: { arguments: '{}' } }]), finish(), usageFrame, '[DONE]',
  ), { calls: [readCall()], rawArguments: { 0: '{}' }, fragmentPresence: [false, true],
    outputText: '', finishReason: 'tool-call', usage: expectedUsage }),
  accepted('finish-and-usage-same-frame', 'sse', sse(delta([call('{}')]), {
    choices: [{ delta: {}, finish_reason: 'tool_call' }], usage: scriptedUsage,
  }, '[DONE]'), { calls: [readCall()], rawArguments: { 0: '{}' }, outputText: '',
    finishReason: 'tool-call', usage: expectedUsage }),
  accepted('content-stop-and-terminal-usage', 'sse', sse({
    choices: [{ delta: { content: 'Finished 🧭', reasoning: 'Observed.' }, finish_reason: 'stop' }],
  }, usageFrame, '[DONE]'), { calls: [], rawArguments: {}, outputText: 'Finished 🧭', reasoningText: 'Observed.',
    finishReason: 'stop', usage: expectedUsage }),
  accepted('object-values', 'json', jsonResponse([call(exactArgumentBytes)]), {
    calls: [readCall(exactArguments)], rawArguments: { 0: exactArgumentBytes }, outputText: '',
    finishReason: 'tool-call', usage: expectedUsage,
  }),
  accepted('explicit-empty-object', 'json', jsonResponse([call('{}')]), {
    calls: [readCall()], rawArguments: { 0: '{}' }, outputText: '', finishReason: 'tool-call', usage: expectedUsage,
  }),
  accepted('mixed-content-and-object', 'json', JSON.stringify({ choices: [{
    message: { content: 'Checking.', reasoning_content: 'Preserve arguments.', tool_calls: [call(exactArgumentBytes)] },
    finish_reason: 'tool_calls',
  }], usage: scriptedUsage }), { calls: [readCall(exactArguments)], rawArguments: { 0: exactArgumentBytes },
    outputText: 'Checking.', reasoningText: 'Preserve arguments.', finishReason: 'tool-call', usage: expectedUsage }),
]

export const scriptedRejectedArguments: ScriptedArgumentCase[] = [
  ...['', '{"private":"fixture_private_sentinel"', '42', '[]', 'null', 'true', '"{}"'].flatMap(raw => [
    rejected(`arguments-${JSON.stringify(raw)}`, 'sse', completeStream([call(raw)]),
      'invalid_tool_arguments', { usage: expectedUsage }),
    rejected(`arguments-${JSON.stringify(raw)}`, 'json', jsonResponse([call(raw)]),
      'invalid_tool_arguments', { usage: expectedUsage }),
  ]),
  ...[undefined, null, {}, [], 7].flatMap(raw => {
    const toolCall = { index: 0, id: 'call-0', type: 'function',
      function: { name: 'fixture_read', ...(raw === undefined ? {} : { arguments: raw }) } }
    return [rejected(`nonstring-or-missing-${JSON.stringify(raw)}`, 'sse', completeStream([toolCall]),
      'invalid_tool_arguments'), rejected(`nonstring-or-missing-${JSON.stringify(raw)}`, 'json',
      jsonResponse([toolCall]), 'invalid_tool_arguments', { usage: expectedUsage })]
  }),
  ...[
    { index: 0, type: 'function', function: { name: 'fixture_read', arguments: '{}' } },
    { index: 0, id: 'call-0', type: 'function', function: { arguments: '{}' } },
  ].flatMap((toolCall, index) => [
    rejected(`missing-identity-${index}`, 'sse', completeStream([toolCall]), 'missing_tool_identity',
      { usage: expectedUsage }),
    rejected(`missing-identity-${index}`, 'json', jsonResponse([toolCall]), 'missing_tool_identity',
      { usage: expectedUsage }),
  ]),
  ...[undefined, -1, 0.5, '0'].map(index => rejected(`invalid-index-${index}`, 'sse', completeStream([
    { ...call(), ...(index === undefined ? { index: undefined } : { index }) },
  ]), 'invalid_tool_call')),
  rejected('malformed-sse-between-fragments', 'sse', sse(delta([call('{')]),
    '{"fixture_private_sentinel":', delta([{ index: 0, function: { arguments: '}' } }]),
    finish(), usageFrame, '[DONE]'), 'malformed_frame'),
  rejected('nonobject-sse-frame', 'sse', sse('[]', finish(), usageFrame, '[DONE]'), 'invalid_chunk'),
  rejected('eof-before-finish', 'sse', sse(delta([call('{}')])), 'incomplete_tool_call'),
  rejected('eof-after-finish', 'sse', sse(delta([call('{}')]), finish(), usageFrame),
    'incomplete_tool_call', { usage: expectedUsage }),
  rejected('done-without-finish', 'sse', sse(delta([call('{}')]), usageFrame, '[DONE]'),
    'incomplete_tool_call', { usage: expectedUsage }),
  rejected('partial-arguments-at-length', 'sse', completeStream([call('{"title":')], 'length'),
    'incomplete_tool_call', { usage: expectedUsage, finishReason: 'length' }),
  rejected('complete-arguments-at-length', 'sse', completeStream([call('{}')], 'length'),
    'incomplete_tool_call', { usage: expectedUsage, finishReason: 'length' }),
  rejected('tool-call-at-stop', 'sse', completeStream([call('{}')], 'stop'), 'incomplete_tool_call',
    { usage: expectedUsage }),
  rejected('complete-arguments-at-length', 'json', jsonResponse([call('{}')], 'length'),
    'incomplete_tool_call', { usage: expectedUsage, finishReason: 'length' }),
  rejected('missing-finish', 'json', JSON.stringify({ choices: [{ message: { tool_calls: [call('{}')] } }],
    usage: scriptedUsage }), 'incomplete_tool_call', { usage: expectedUsage }),
  rejected('tool-call-at-stop', 'json', jsonResponse([call('{}')], 'stop'), 'incomplete_tool_call',
    { usage: expectedUsage }),
  rejected('valid-first-call-invalid-second', 'sse', completeStream([
    call('{}'), { index: 1, id: 'call-1', type: 'function', function: { name: 'fixture_empty', arguments: 'null' } },
  ]), 'invalid_tool_arguments', { usage: expectedUsage }),
  rejected('valid-first-call-invalid-second', 'json', jsonResponse([
    call('{}'), { id: 'call-1', type: 'function', function: { name: 'fixture_empty', arguments: 'null' } },
  ]), 'invalid_tool_arguments', { usage: expectedUsage }),
  rejected('malformed-json-response', 'json', '{"fixture_private_sentinel":', 'malformed_frame'),
  ...['[]', 'null', '42'].map(raw => rejected(`nonobject-json-response-${raw}`, 'json', raw, 'invalid_chunk')),
]
