import assert from 'node:assert/strict'
import test from 'node:test'
import { collectToolOriginalOutputs, ToolOriginalEvidenceError } from './tool-original-output.js'
import { truncateToolResult, truncate } from './tool-util.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'

const result = (output: string) => ({ output, inputSummary: 'read', success: true })
test('presentation cuts retain available complete text before context shortening', async () => {
  const full = 'begin\n' + 'data,'.repeat(8000) + '\nend'
  const value = await collectToolOriginalOutputs(() =>
    Promise.resolve(result(truncateToolResult(truncate(full, 4000)))))
  assert.equal(value.output.includes(full), false)
  assert.deepEqual(value.originalOutputs, [full])
})

test('a literal truncation notice cannot hide an original or an omitted exact identifier', async () => {
  const identifier = 'QA:ŽLUŤOUČKÝ:0007'
  const full = '\n\n[... truncated 123 chars ...]\n\n' + 'head,'.repeat(5000)
    + identifier + 'tail,'.repeat(5000)
  const value = await collectToolOriginalOutputs(() => Promise.resolve(result(truncateToolResult(full, 4000))))
  assert.ok(value.output.length <= 4000)
  assert.equal(value.output.includes(identifier), false)
  assert.deepEqual(value.originalOutputs, [full])
  assert.ok(value.originalOutputs[0]!.includes(identifier))
})

test('nested collectors past the aggregate allowance keep the newest originals and carry on', async () => {
  const rowA = 'row A data\n'.repeat(1_600_001)
  const rowB = 'row B data\n'.repeat(1_600_001)
  const value = await collectToolOriginalOutputs(async () => {
    const child = await collectToolOriginalOutputs(() => Promise.resolve(result(truncate(rowA, 10))))
    return { ...child, output: truncate(rowB, 10) }
  })
  assert.equal(value.success, true)
  assert.deepEqual(value.originalOutputs, [rowB], 'the oldest original makes room for the newest')
})
test('parallel and nested effect scopes isolate originals and carry the correct worker evidence', async () => {
  const first = 'A'.repeat(100)
  const second = 'B'.repeat(100)
  const [a, b] = await Promise.all([
    collectToolOriginalOutputs(() => Promise.resolve(result(truncate(first, 10)))),
    collectToolOriginalOutputs(() => Promise.resolve(result(truncate(second, 10)))),
  ])
  assert.deepEqual(a.originalOutputs, [first])
  assert.deepEqual(b.originalOutputs, [second])
  const parent = await collectToolOriginalOutputs(async () => {
    const child = await collectToolOriginalOutputs(() => Promise.resolve(result(truncate(second, 10))))
    return { ...child, output: truncate(first, 10) }
  })
  assert.deepEqual(parent.originalOutputs, [second, first])
})

test('an original larger than the whole allowance is not kept, and the call still succeeds', async () => {
  const value = await collectToolOriginalOutputs(() => Promise.resolve(result(truncate('A'.repeat(33_000_000), 10))))
  assert.equal(value.success, true)
  assert.equal(value.originalOutputs, undefined)
  assert.ok(value.output.length < 1_000)
})

test('an original that cannot be safely redacted still ends the call rather than reaching storage', () => {
  // Redaction failure is a safety guard, not a size limit, and stays fatal.
  assert.equal(isFatalToolExecutionError(new ToolOriginalEvidenceError('unsafe')), true)
})
