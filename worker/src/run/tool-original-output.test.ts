import assert from 'node:assert/strict'
import test from 'node:test'
import { collectToolOriginalOutputs } from './tool-original-output.js'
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

test('nested collectors cannot bypass the aggregate durable original allowance', async () => {
  await assert.rejects(collectToolOriginalOutputs(async () => {
    const child = await collectToolOriginalOutputs(() => Promise.resolve(result(truncate('row A data\n'.repeat(1_600_001), 10))))
    return { ...child, output: truncate('row B data\n'.repeat(1_600_001), 10) }
  }), error => isFatalToolExecutionError(error) && /Combined/.test(String(error)))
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

test('unsafe original redaction never becomes a successful presented tool result', async () => {
  await assert.rejects(collectToolOriginalOutputs(() => Promise.resolve(result(truncate('A'.repeat(33_000_000), 10)))),
    error => isFatalToolExecutionError(error))
})
