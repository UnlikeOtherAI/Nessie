import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult } from '@nessie/runtime'
import { reviewFollowUp, CompletionReviewFormatError } from './follow-up-review.js'

const response = (outputText: string): InferenceResult => ({ outputText, toolCalls: [], invocations: [],
  correlationId: 'fixture', requestId: 'fixture', model: 'fixture', provider: 'deepseek' })

test('strict review diagnostics retain only fixed schema paths/codes and repair the actual violation', async () => {
  for (const [output, expected] of [
    [JSON.stringify({ needsFollowUp: 'false', reason: 'A complete fixture answer.' }), ['needsFollowUp:invalid_type']],
    [JSON.stringify({ needsFollowUp: false, reason: 'x'.repeat(801) }), ['reason:too_big']],
    [JSON.stringify({ needsFollowUp: false, reason: '' }), ['reason:too_small']],
    [JSON.stringify({ needsFollowUp: false, reason: 'Done', privateUnexpectedKey: 'private value' }),
      ['root:unrecognized_keys']],
  ] as const) {
    let metadata: Record<string, unknown> | undefined
    let failure: CompletionReviewFormatError | undefined
    await assert.rejects(reviewFollowUp(async (_messages, _tools, options) => {
      metadata = options?.invocationMetadata?.(output)
      return response(output)
    }, [{ role: 'user', content: 'Read it once.' }], 'Read complete.', []), error => {
      assert.ok(error instanceof CompletionReviewFormatError)
      failure = error
      return true
    })
    assert.deepEqual(metadata?.['completionReviewIssues'], expected)
    assert.deepEqual(failure!.issues, expected)
    assert.ok(!JSON.stringify(metadata).includes('private'))
    assert.ok(!JSON.stringify(failure).includes('private'))
    await reviewFollowUp(async (messages) => {
      const repair = messages.at(-1)?.content ?? ''
      assert.ok(repair.includes(JSON.stringify(expected)))
      assert.match(repair, /at most 800 characters/)
      assert.match(repair, /a boolean, never a string/)
      return response('{"needsFollowUp":false,"reason":"The fixture read is complete."}')
    }, [{ role: 'user', content: 'Read it once.' }], 'Read complete.', [], undefined,
    { malformedOutput: failure!.output, malformedIssues: failure!.issues })
  }
})
