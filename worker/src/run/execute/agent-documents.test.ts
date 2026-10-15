import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildAgentDocumentsBlock,
  hasDocumentsPromptTools,
  hasKbWriteTools,
  resolveAgentDocumentsHome,
} from './agent-documents.js'

test('document homes are provisioned only for an assembled KB write tool', () => {
  assert.equal(hasKbWriteTools(new Set(['kb_search', 'kb_list'])), false)
  assert.equal(hasKbWriteTools(new Set(['kb_document_compose'])), true)
  assert.equal(hasKbWriteTools(new Set(['kb_document_edit'])), true)
})

test('the documents prompt requires the complete on-demand read toolset', () => {
  const complete = new Set([
    'kb_list',
    'kb_search',
    'kb_page_read',
  ])
  assert.equal(hasDocumentsPromptTools(complete), true)

  for (const missingTool of complete) {
    const partial = new Set(complete)
    partial.delete(missingTool)
    assert.equal(hasDocumentsPromptTools(partial), false, `missing ${missingTool}`)
  }
})

test('a projectless legacy agent still receives its organization-backed documents home', async () => {
  const projectId = '00000000-0000-4000-8000-000000000001'
  const spaceId = '00000000-0000-4000-8000-000000000002'
  const tx = {
    $executeRaw: async () => undefined,
    agent: {
      findFirst: async () => ({ systemManaged: false }),
    },
    knowledgeSpace: {
      findFirst: async ({ select }: { select: Record<string, boolean> }) =>
        select.projectId ? null : { id: spaceId },
    },
    project: {
      findFirst: async () => ({ id: projectId }),
    },
  }
  const prisma = {
    ...tx,
    $transaction: async <T>(operation: (client: typeof tx) => Promise<T>) => operation(tx),
  }

  const home = await resolveAgentDocumentsHome(prisma as never, {
    agentId: '00000000-0000-4000-8000-000000000003',
    agentName: 'Legacy agent',
    organizationId: '00000000-0000-4000-8000-000000000004',
    projectId: null,
  })

  assert.deepEqual(home, { spaceId, title: 'Legacy agent — Documents' })
})

test('a spreadsheet-only agent is told about its real tools without advertising disabled document tools', () => {
  const toolIds = new Set(['sheet_create', 'sheet_read_range', 'sheet_write_range'])
  const prompt = buildAgentDocumentsBlock({ spaceId: 'home', title: 'Jokes — Documents', toolIds })!
  assert.match(prompt, /`home`/)
  assert.match(prompt, /tracking across runs/)
  const advertised = [...prompt.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((match) => match[1])
  assert.deepEqual(advertised.sort(), [...toolIds].sort())
  assert.doesNotMatch(prompt, /kb_|sheet_describe|sheet_versions/)
})

test('page amendments and Markdown creation are advertised only when the assembled writer exists', () => {
  const reads = ['kb_list', 'kb_search', 'kb_page_read']
  const facts = { spaceId: 'home', title: 'Scribe — Documents' }
  const pages = buildAgentDocumentsBlock({ ...facts,
    toolIds: new Set([...reads, 'kb_draft_write', 'kb_publish_request']) })!
  assert.match(pages, /kind=document/)
  assert.match(pages, /same page/)
  assert.match(pages, /pageId/)
  assert.match(pages, /publishedVersionId as baseVersionId/)
  assert.match(pages, /human publication review/)
  assert.doesNotMatch(pages, /kb_document_compose|kb_document_edit/)
  const files = buildAgentDocumentsBlock({ ...facts, toolIds: new Set([...reads, 'kb_document_compose']) })!
  assert.match(files, /new Markdown file/)
  assert.match(files, /do not silently substitute a new copy/)
  assert.doesNotMatch(files, /kb_draft_write|kb_publish_request/)
  const readOnly = buildAgentDocumentsBlock({ ...facts, toolIds: new Set(reads) })!
  assert.doesNotMatch(readOnly, /kb_draft_write|kb_publish_request|kb_document_compose|kb_document_edit/)
})
