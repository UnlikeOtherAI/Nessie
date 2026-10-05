import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult, InvocationRecord } from '@nessie/runtime'
import { createBrowserBoundaryReviewer } from './browser-boundary-reviewer.js'

const page = { title: 'Orders', url: 'https://shop.example/orders', role: 'link', name: 'Invoice', labels: [] }

test('browser review sends only page facts to the independent purpose and meters its invocation', async () => {
  const invocation = { id: 'review-invocation' } as unknown as InvocationRecord
  const invocations: InvocationRecord[] = []
  const review = createBrowserBoundaryReviewer({
    runUtility: async (messages, tools, options) => {
      assert.equal(options?.utilityPurpose, 'reviewer')
      assert.deepEqual(tools, [])
      assert.equal(messages.length, 2)
      assert.equal(messages[0]?.role, 'system')
      assert.deepEqual(JSON.parse(String(messages[1]?.content)), page)
      return { outputText: 'reads', invocations: [invocation] } as InferenceResult
    },
  }, invocations)
  assert.equal(await review(page), 'reads')
  assert.deepEqual(invocations, [invocation])
})

test('anything except the affirmative protocol answer refuses the browser action', async () => {
  for (const outputText of ['could_commit', '', 'probably reads', 'READS']) {
    const review = createBrowserBoundaryReviewer({
      runUtility: async () => ({ outputText, invocations: [] }) as unknown as InferenceResult,
    }, [])
    assert.equal(await review(page), 'could_commit')
  }
})
