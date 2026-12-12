import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatchKbTool } from '../kb-tool-dispatch.js'
import { buildFakePrisma, buildPageRow, buildSpaceRow, makeContext } from './knowledge-fixture.js'
import { runKbListTool, runKbPageReadTool, runKbSearchTool } from './knowledge.js'

const page = buildPageRow({ title: 'Plan [draft] \\ next', body: '<p>Retained content.</p>', taskId: 'task-1',
  publishedVersionId: 'version-1' })
const space = buildSpaceRow({ name: 'Docs [private]', ownerAgentId: 'agent-1', visibility: 'private' })
const pageLink = '[Plan \\[draft\\] \\\\ next](/knowledge-base/spaces/space-1?pageId=page-1)'
const spaceLink = '[Docs \\[private\\]](/knowledge-base/spaces/space-1)'

test('authorized page read returns a copyable named link with its exact version and body', async () => {
  const result = await runKbPageReadTool(makeContext(buildFakePrisma({ page, space })), { pageId: page.id })
  assert.ok(result.outputPreview.includes(pageLink))
  assert.match(result.outputPreview, /pageId=page-1 spaceId=space-1 status=published/)
  assert.match(result.outputPreview, /kind=document/)
  assert.match(result.outputPreview, /versionId=version-1 versionNumber=1/)
  assert.match(result.outputPreview, /Retained content\./)
  assert.doesNotMatch(result.outputPreview, /link=/)
})

test('space catalogue, page tree and ticket list use names while retaining machine identifiers', async () => {
  const context = makeContext(buildFakePrisma({ page, space }))
  const catalogue = await runKbListTool(context, {})
  const tree = await runKbListTool(context, { spaceId: space.id })
  const ticket = await runKbListTool(context, { taskId: 'task-1' })
  assert.ok(catalogue.outputPreview.includes(spaceLink))
  assert.match(catalogue.outputPreview, /spaceId=space-1, visibility=private/)
  assert.ok(tree.outputPreview.includes(spaceLink) && tree.outputPreview.includes(pageLink))
  assert.match(tree.outputPreview, /kind=document, status=published/)
  assert.ok(ticket.outputPreview.includes(pageLink))
  assert.match(ticket.outputPreview, /kind=document, status=published, publishedVersionId=version-1/)
  for (const result of [catalogue, tree, ticket]) assert.doesNotMatch(result.outputPreview, /link=/)
})

test('an empty readable space retains its named doorway', async () => {
  const result = await runKbListTool(makeContext(buildFakePrisma({ space })), { spaceId: space.id })
  assert.equal(result.outputPreview, `${spaceLink} has no readable pages in this scope.`)
})

test('search returns an escaped exact-page link alongside its identifiers and snippet', async () => {
  const context = makeContext(buildFakePrisma({ page, space, searchRows: [{
    id: 'chunk-1', pageId: page.id, versionId: page.versions[0]!.id,
    content: 'Plan evidence excerpt', startOffset: 0, endOffset: 21, updatedAt: new Date('2026-01-01'),
  }] }))
  const result = await runKbSearchTool(context, { query: 'Plan' })
  assert.ok(result.outputPreview.includes(pageLink))
  assert.match(result.outputPreview, /pageId=page-1 spaceId=space-1/)
  assert.match(result.outputPreview, /kind=document status=published/)
  assert.match(result.outputPreview, /publishedVersionId=version-1/)
  assert.match(result.outputPreview, /Plan evidence excerpt/)
  assert.doesNotMatch(result.outputPreview, /link=/)
})

// docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §5: one space
// read per distinct space, shared by the confinement check and the provenance.
test('search reads each hit space once', async () => {
  const prisma = buildFakePrisma({ page, space, searchRows: [{
    id: 'chunk-1', pageId: page.id, versionId: page.versions[0]!.id,
    content: 'Plan evidence excerpt', startOffset: 0, endOffset: 21, updatedAt: new Date('2026-01-01'),
  }] }) as unknown as { knowledgeSpace: { findFirst: (...args: unknown[]) => Promise<unknown> } }
  const findFirst = prisma.knowledgeSpace.findFirst
  let reads = 0
  prisma.knowledgeSpace.findFirst = async (...args) => {
    reads += 1
    return findFirst(...args)
  }
  const result = await runKbSearchTool(makeContext(prisma as never), { query: 'Plan' })
  assert.ok(result.outputPreview.includes(pageLink))
  assert.equal(reads, 1)
})

test('published-only empty pages retain neutral links without exposing mutable draft titles', async () => {
  for (const kind of ['file', 'document'] as const) {
    const blank = buildPageRow({ kind, title: 'Hidden latest title', body: '',
      taskId: 'task-1', publishedVersionId: 'version-1' })
    // Match Prisma's included published relation, distinct from mutable page metadata.
    Object.assign(blank, { publishedVersion: blank.versions[0] })
    const context = makeContext(buildFakePrisma({ page: blank, space }))
    const results = [
      await runKbListTool(context, { spaceId: space.id, publishedOnly: true }),
      await runKbListTool(context, { taskId: 'task-1', publishedOnly: true }),
      await runKbPageReadTool(context, { pageId: blank.id, publishedOnly: true }),
    ]
    // Lists have no title-derived caption. Exact reads also permit the existing
    // stable page-id fallback; both must preserve a usable link and hide drafts.
    for (const result of results.slice(0, 2)) assert.match(result.outputPreview, /Untitled published page/)
    for (const result of results) {
      assert.match(result.outputPreview, /\[(?:Untitled published page|page-1)\]\(/)
      assert.match(result.outputPreview, /\/knowledge-base\/spaces\/space-1\?pageId=page-1/)
      assert.doesNotMatch(result.outputPreview, /Hidden latest title/)
    }
  }
})

test('dispatch honors explicit string booleans for published-only pages without widening to draft metadata', async () => {
  const blank = buildPageRow({ title: 'Hidden latest title', body: '', publishedVersionId: 'version-1' })
  Object.assign(blank, { publishedVersion: blank.versions[0] })
  const context = makeContext(buildFakePrisma({ page: blank, space }))
  for (const publishedOnly of [true, 'True', ' TRUE ', 'true']) {
    const result = await dispatchKbTool('kb_list', { spaceId: space.id, publishedOnly }, context, '')
    assert.equal(result?.success, true)
    assert.match(result!.output, /Untitled published page/u)
    assert.doesNotMatch(result!.output, /Hidden latest title/u)
  }
  for (const publishedOnly of [false, 'False', ' FALSE ', undefined]) {
    const result = await dispatchKbTool('kb_list', { spaceId: space.id, publishedOnly }, context, '')
    assert.equal(result?.success, true)
    assert.match(result!.output, /Hidden latest title/u)
  }
})

test('ambiguous published-only arguments are refused before any read or publication handler', async () => {
  for (const name of ['kb_list', 'kb_search', 'kb_page_read', 'kb_publish_request']) {
    for (const publishedOnly of ['yes', 'null', '', 1, null, {}, []]) {
      // No context is usable: a handler call would fail differently or attempt IO.
      const result = await dispatchKbTool(name, { publishedOnly }, {} as never, '')
      assert.equal(result?.success, false)
      assert.equal(result?.failureKind, 'invalid_arguments')
      assert.match(result!.output, /publishedOnly/u)
    }
  }
})
