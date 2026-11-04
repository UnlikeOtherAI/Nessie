import assert from 'node:assert/strict'
import test from 'node:test'
import type { WebPage } from '@deep/agent'
import { previewWebPage } from './web-page-reader.js'
import { collectToolOriginalOutputs } from './tool-original-output.js'

const page = (text: string): WebPage => ({ requestedUrl: 'https://example.com/request',
  url: 'https://example.com/final', status: 200, contentType: 'text/html',
  fetchedAt: '2026-11-04T12:00:00Z', contentHash: 'abc', text, responseTruncated: false })

test('a bounded valid preview retains the complete source envelope in the existing evidence path', async () => {
  const full = page('"opening"\n'.repeat(1_000) + 'LATE FACT 42')
  const result = await collectToolOriginalOutputs(async () => ({
    success: true, inputSummary: full.url, output: previewWebPage(full),
  }))
  assert(result.output.length <= 4_000)
  const preview = JSON.parse(result.output) as WebPage & { previewTruncated: boolean }
  assert.equal(preview.url, full.url)
  assert.equal(preview.previewTruncated, true)
  assert.equal(preview.responseTruncated, false)
  assert(!preview.text.includes('LATE FACT 42'))
  assert.equal(result.originalOutputs?.length, 1)
  const original = JSON.parse(result.originalOutputs![0]!) as WebPage
  assert.equal(original.text, full.text)
  assert.equal(original.contentHash, full.contentHash)
})

test('short and response-clipped sources report their distinct completeness flags', () => {
  const preview = JSON.parse(previewWebPage({ ...page('pH 4.2'), responseTruncated: true })) as {
    text: string; responseTruncated: boolean; previewTruncated: boolean }
  assert.equal(preview.text, 'pH 4.2')
  assert.equal(preview.responseTruncated, true)
  assert.equal(preview.previewTruncated, false)
})

test('oversized source metadata fails before the final cap can break JSON or alter its URL', () => {
  assert.throws(() => previewWebPage({ ...page('fact'), url: 'https://example.com/?q=' + 'x'.repeat(40_000) }),
    /metadata exceeds/)
})
