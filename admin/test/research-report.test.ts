import assert from 'node:assert/strict'
import test from 'node:test'
import { citationNumbers, isDeepWaterReport, reportReferences } from '../src/lib/research-report'
import { isKnowledgeHtml } from '../src/lib/knowledge-body'

test('DeepWater citation numbers preserve noncontiguous source identities', () => {
  assert.deepEqual(citationNumbers('Claim [12][13] and [#18, 12; 20].'), [12, 13, 18, 20])
  const sources = reportReferences('# Zpráva\n\n## Zdroje\n[12] Laundry — https://example.com/laundry\n[18] Hotel — https://example.org')
  assert.equal(sources.get(12)?.title, 'Laundry')
  assert.equal(sources.get(18)?.url, 'https://example.org')
  assert.equal(sources.has(1), false)
})

test('reference examples in code never become authoritative sources', () => {
  const sources = reportReferences('```text\n[12] Fake — https://fake.example\n```\n[12] Real — https://real.example\n    [13] Code — https://code.example')
  assert.equal(sources.get(12)?.url, 'https://real.example')
  assert.equal(sources.has(13), false)
  const invalidClose = reportReferences('```text\n```not-a-close\n[18] Still code — https://code.example\n```')
  assert.equal(invalidClose.has(18), false)
})

test('report provenance is structural and ordinary Markdown is not parsed as HTML', () => {
  assert.equal(isDeepWaterReport({ labels: ['deep-water'] }), false)
  assert.equal(isDeepWaterReport({ deepWaterReport: { runId: 'run', reportFileId: 'file' } }), true)
  assert.equal(isKnowledgeHtml('# Heading\n\n**Bold**\n\n- Item'), false)
  assert.equal(isKnowledgeHtml('<p>Rich <strong>text</strong></p>'), true)
})
