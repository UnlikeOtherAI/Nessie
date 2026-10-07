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

test('nested collectors cannot bypass the aggregate durable original allowance', async () => {
  await assert.rejects(collectToolOriginalOutputs(async () => {
    const child = await collectToolOriginalOutputs(() => Promise.resolve(result(truncate('A'.repeat(16_000_001), 10))))
    return { ...child, output: truncate('B'.repeat(16_000_001), 10) }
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
