import assert from 'node:assert/strict'
import test from 'node:test'
import { markdownToHtml, publishedPageProjection, type KnowledgePageRecord } from '@nessie/knowledge'
import { projectResearchReader } from '../src/routes/knowledge-research-projection.js'
import { reportReferences } from '../../admin/src/lib/research-report.js'

const page = (body: string, marker = 'deepWaterReport'): KnowledgePageRecord => ({
  organizationId: 'org', projectId: 'project', id: 'page', spaceId: 'space', title: 'Research', summary: null,
  kind: 'document', metadata: { [marker]: { runId: 'run', reportFileId: 'immutable-artifact' } },
  documentRole: 'knowledge', taskId: null, revision: 1,
  parentPageId: null, position: 0, status: 'draft', labels: [], createdBy: 'owner', deletedAt: null,
  publishedVersion: null, publishedVersionId: null, createdAt: '2026-11-13', updatedAt: '2026-11-13',
  latestVersion: {
    id: 'v1', pageId: 'page', versionNumber: 1, body, bodyRef: null, attachmentId: null, sourceContentHash: null,
    trust: 'unverified_import', origin: 'agent_authored', authorType: 'user', authorId: 'owner',
    changeComment: null, createdAt: '2026-11-13', basisScopes: [], disclosureSources: [],
  },
})

test('import-shaped HTML reaches citation parsing through the real canonical projection', () => {
  const markdown = '# Zpráva\n\n**Tvrzení [12]** a [#18].\n\n'
    + '[12] Výsledek [A] — https://example.com/a_(b)?x=1&y=2 · *Academic*\n'
    + '[18] Second — https://example.org/source\n\n```text\n[99] Code — https://code.example\n```'
  for (const marker of ['deepWaterReport', 'deepWaterSummary']) {
    const original = page(markdownToHtml(markdown), marker)
    const snapshot = structuredClone(original)
    const projected = projectResearchReader(original)
    assert.equal(projected?.versionId, 'v1')
    assert.match(projected!.markdown, /\\\[12\\\]/)
    const references = reportReferences(projected!.markdown)
    assert.equal(references.get(12)?.title, 'Výsledek [A]')
    assert.equal(references.get(12)?.url, 'https://example.com/a_(b)?x=1&y=2')
    assert.equal(references.get(18)?.url, 'https://example.org/source')
    assert.equal(references.has(99), false)
    assert.deepEqual(original, snapshot, 'projection never changes stored body, metadata or editor input')
  }
})

test('current edits replace imported prose and references without reading the immutable artifact', () => {
  const document = page('<h1>Human correction</h1><p>Updated [7].</p>'
    + '<p>[7] Corrected — https://corrected.example/new</p>')
  document.latestVersion = { ...document.latestVersion!, id: 'v2', versionNumber: 2, authorType: 'user' }
  const result = projectResearchReader(document)
  assert.equal(result?.versionId, 'v2')
  assert.match(result!.markdown, /Human correction/)
  assert.equal(reportReferences(result!.markdown).get(7)?.url, 'https://corrected.example/new')
  assert.doesNotMatch(JSON.stringify(result), /immutable-artifact/)
})

test('published-only disclosures keep metadata stripped and do not acquire research provenance', () => {
  const document = page('<p>Private latest body [9]</p>')
  document.publishedVersion = { ...document.latestVersion!, id: 'published', body: '<p>Released body [2]</p>' }
  document.publishedVersionId = 'published'
  const released = publishedPageProjection(document)!
  assert.equal(released.metadata, null)
  assert.equal(released.latestVersion?.id, 'published')
  assert.equal(projectResearchReader(released), null)
  assert.doesNotMatch(JSON.stringify(released), /Private latest|immutable-artifact/)
  // The renderer chooses the published version even if both are supplied.
  const projected = projectResearchReader({ ...document, publishedReadOnly: true })
  assert.equal(projected?.versionId, 'published')
  assert.match(projected!.markdown, /Released body/)
  assert.doesNotMatch(projected!.markdown, /Private latest/)
})

test('missing provenance, empty/list-only versions and file nodes do not acquire the reader', () => {
  const document = page('<p>Body</p>')
  assert.equal(projectResearchReader({ ...document, metadata: null }), null)
  assert.equal(projectResearchReader({ ...document, metadata: { deepWaterReport: { runId: '', reportFileId: 'file' } } }), null)
  assert.equal(projectResearchReader({ ...document, kind: 'file' }), null)
  assert.equal(projectResearchReader({ ...document, latestVersion: null }), null)
  assert.equal(projectResearchReader(page('')), null)
  assert.equal(projectResearchReader(page('# Legacy markdown [7]'))?.markdown, '# Legacy markdown [7]')
  assert.match(projectResearchReader(page('<hr><h1>Edited heading</h1>'))!.markdown, /# Edited heading/)
})
