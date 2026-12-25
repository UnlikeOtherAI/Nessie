import assert from 'node:assert/strict'
import test from 'node:test'
import { citationNumbers, isDeepWaterReport, reportReferences, researchWebUrl } from '../src/lib/research-report'
import { isKnowledgeHtml } from '@nessie/schemas'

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

test('a document that starts with the editor\'s image or divider is still rich text', () => {
  assert.equal(isKnowledgeHtml('<hr><p>After the line</p>'), true)
  assert.equal(isKnowledgeHtml('<img src="data:image/png;base64,AA==" class="max-w-full h-auto">'), true)
  assert.equal(isKnowledgeHtml('<imgur> is a site'), false)
})

test('report and summary provenance require nonempty durable references', () => {
  assert.equal(isDeepWaterReport({ deepWaterSummary: { runId: 'run', reportFileId: 'summary-file' } }), true)
  for (const marker of [null, {}, { runId: '', reportFileId: 'file' }, { runId: 'run', reportFileId: ' ' }]) {
    assert.equal(isDeepWaterReport({ deepWaterReport: marker }), false)
    assert.equal(isDeepWaterReport({ deepWaterSummary: marker }), false)
  }
})

test('source references preserve exact URLs and provider numbering, ignoring invalid identities and credentials', () => {
  const sources = reportReferences([
    '[7] Česká studie — https://example.org/study; (cs) · *Primary*',
    '[7] Duplicate — https://different.example',
    '[0] Invalid index — https://example.org/zero',
    '[9007199254740993] Invalid index — https://example.org/unsafe',
    '[12] Credentials — https://alice:secret@example.org',
    '[18] Valid — https://example.org/report.',
  ].join('\n'))
  assert.deepEqual([...sources.keys()], [7, 18])
  assert.equal(sources.get(7)?.title, 'Česká studie')
  assert.equal(sources.get(7)?.url, 'https://example.org/study;')
  assert.equal(sources.get(18)?.url, 'https://example.org/report.')
  assert.deepEqual(citationNumbers('[0] [9007199254740993] [7; #18]'), [7, 18])
})


test('report links accept only explicit credential-free web URLs', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,payload', 'file:///tmp/report',
    '//example.org', '/admin', 'https://', 'https://alice:secret@example.org',
    'https://example.org/\nnext', 'https://example.org/\u0000next']) {
    assert.equal(researchWebUrl(url), null, url)
  }
  assert.equal(researchWebUrl('https://example.org/path?q=a%20b#source'), 'https://example.org/path?q=a%20b#source')
  assert.equal(researchWebUrl('http://example.org'), 'http://example.org')
})
