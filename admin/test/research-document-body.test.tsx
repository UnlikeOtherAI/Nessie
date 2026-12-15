import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { JSDOM } from 'jsdom'
import { markdownToHtml } from '../../packages/knowledge/src/markdown-projection.js'
import { htmlToMarkdown } from '../../packages/knowledge/src/sync-projection/html-markdown.js'
import { DocumentBody } from '../src/components/features/knowledge/DocumentBody'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'
import { reportReferences } from '../src/lib/research-report'
import { renderMarkupWhenReady } from './support/render-markup-when-ready.js'

const page = (body: string, marker = 'deepWaterReport'): KnowledgePageRecord => ({
  id: 'page', spaceId: 'space', title: 'Research', summary: null, kind: 'document',
  metadata: { [marker]: { runId: 'run', reportFileId: 'artifact' } },
  parentPageId: null, position: 0, status: 'draft', labels: [], publishedVersion: null, publishedVersionId: null,
  sourceRef: 'kb:page:v1', visibilityReason: 'allowed', policyChainTrace: [], createdAt: '', updatedAt: '',
  latestVersion: { id: 'v1', pageId: 'page', versionNumber: 1, body, bodyRef: null, attachmentId: null,
    sourceContentHash: null, authorType: 'user', authorId: 'owner', changeComment: null, createdAt: '' },
  researchReader: { versionId: 'v1', markdown: htmlToMarkdown(body) },
})
const render = async (document: KnowledgePageRecord): Promise<Document> =>
  new JSDOM(await renderMarkupWhenReady(
    createElement(DocumentBody, { page: document, canWrite: false }),
  )).window.document

test('imported report and summary HTML use the shared reader with canonical escaped citations', async () => {
  const markdown = '# Zpráva\n\n**Výsledek [7]** a [#18]. `Kód [21]`\n\n'
    + '- *Další [30]*\n\n[7] První — https://example.org/first\n[18] Druhý — https://example.org/second'
  for (const marker of ['deepWaterReport', 'deepWaterSummary']) {
    const document = page(markdownToHtml(markdown), marker)
    const doc = await render(document)
    assert.ok(doc.querySelector('[data-testid="research-report-reader"]'))
    assert.equal(doc.querySelector('h1')?.textContent, 'Zpráva')
    const citations = [...doc.querySelectorAll('[data-source-number]')]
      .map(node => node.getAttribute('data-source-number'))
    assert.deepEqual(citations, ['7', '18', '30', '7', '18'])
    assert.equal(doc.querySelector('code')?.textContent, 'Kód [21]')
    assert.equal(doc.querySelector('button button'), null)
    assert.equal(reportReferences(document.researchReader!.markdown).get(7)?.url, 'https://example.org/first')
  }
})

test('human edits display the current version; legacy Markdown ignores a stale projection', async () => {
  const edited = page('<h1>Human edit</h1><p>Corrected [8].</p><p>[8] New — https://new.example</p>')
  edited.latestVersion = { ...edited.latestVersion!, id: 'v2' }
  edited.researchReader = { ...edited.researchReader!, versionId: 'v2' }
  assert.match((await render(edited)).body.textContent ?? '', /Human edit/)
  const legacy = { ...edited, latestVersion: { ...edited.latestVersion!, id: 'v3', body: '# New legacy body [9]' } }
  const legacyBody = await render(legacy)
  assert.equal(legacyBody.querySelector('h1')?.textContent, 'New legacy body [9]')
  assert.doesNotMatch(legacyBody.body.textContent ?? '', /Human edit/)
})

test('the reader consumes published version bytes when a marked published projection is supplied', async () => {
  const document = page('<p>Private latest</p>')
  document.publishedReadOnly = true
  document.publishedVersion = { ...document.latestVersion!, id: 'released', body: '<p>Released [2]</p>' }
  document.researchReader = { versionId: 'released', markdown: 'Released [2]' }
  const text = (await render(document)).body.textContent ?? ''
  assert.match(text, /Released/)
  assert.doesNotMatch(text, /Private latest/)
})

test('hostile HTML projects through the safe reader without image fetches or executable links', async () => {
  const document = page('<h1>Report</h1><p><img src="https://tracker.example/pixel" alt="Tracker">'
    + '<a href="javascript:alert(1)">Script</a><a href="https://user:pass@example.org">Credentials</a>'
    + '<a href="/admin">Relative</a><a href="https://safe.example">Safe</a></p>'
    + '<script>alert(1)</script><iframe src="https://tracker.example"></iframe>')
  const doc = await render(document)
  assert.equal(doc.querySelector('img, script, iframe'), null)
  assert.deepEqual([...doc.querySelectorAll('a')].map(link => link.getAttribute('href')), ['https://safe.example'])
})
