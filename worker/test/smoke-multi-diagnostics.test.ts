import assert from 'node:assert/strict'
import test from 'node:test'
import { multiSmokeToolDiagnostics } from '../test-harness/smoke-multi-diagnostics.js'

test('multi-instance smoke distinguishes failed guide, load and channel receipts', () => {
  const calls = [
    { toolName: 'tool_catalog', inputSummary: '{"action":"open"}', success: true, outputPreview: null },
    { toolName: 'tool_catalog', inputSummary: '{"action":"load"}', success: false,
      outputPreview: '{"reason":"unknown_id","requestedId":"channel_list"}' },
    { toolName: 'channel_list', inputSummary: '{"limit":5}', success: false,
      outputPreview: '{"type":"tool_denied","reason":"tool_not_granted"}' },
  ]
  assert.deepEqual(JSON.parse(multiSmokeToolDiagnostics(calls)), { count: 3, omitted: 0, calls: [
    { tool: 'tool_catalog', action: 'open', success: true },
    { tool: 'tool_catalog', action: 'load', success: false, reason: 'unknown_id', format: 'json_object' },
    { tool: 'channel_list', success: false, reason: 'tool_not_granted', format: 'json_object' },
  ] })
})

test('multi-instance smoke diagnostics exclude private content and bound unexpected receipts', () => {
  const secret = 'private-credential-and-message'
  const calls = Array.from({ length: 12 }, (_, index) => ({
    toolName: index ? 'tool_catalog' : secret,
    inputSummary: JSON.stringify({ action: secret, password: secret }),
    outputPreview: JSON.stringify({ reason: secret, message: secret, token: secret }),
    success: index ? false : null,
  }))
  const text = multiSmokeToolDiagnostics(calls)
  assert.ok(!text.includes(secret))
  const report = JSON.parse(text)
  assert.equal(report.count, 12)
  assert.equal(report.calls.length, 10)
  assert.equal(report.omitted, 2)
  assert.equal(report.calls[0].tool, 'unexpected')
  assert.equal(report.calls[0].success, null)
  assert.equal(report.calls[1].action, 'unexpected')
  assert.equal(report.calls[1].reason, 'unclassified')
})

test('multi-instance smoke diagnoses malformed, scalar and oversized previews without printing them', () => {
  for (const outputPreview of ['private raw text', '[]', 'null', '"private scalar"', 'x'.repeat(20_000)]) {
    const report = JSON.parse(multiSmokeToolDiagnostics([{
      toolName: 'channel_list', inputSummary: '', outputPreview, success: false,
    }]))
    assert.deepEqual(report.calls, [{ tool: 'channel_list', success: false,
      reason: 'unclassified', format: 'unstructured' }])
  }
})
