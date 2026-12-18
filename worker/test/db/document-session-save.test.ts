import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { KB_DOCUMENT_COMPOSE_TOOL_ID, KB_DOCUMENT_EDIT_TOOL_ID } from '@nessie/runtime'
import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import { createWorkerKnowledgeProvider } from '../../src/run/pa-tools/knowledge-provider.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { cleanup, contextFor, holdRun, seed, sessionFor } from './document-session-fixture.js'
import { runDatabaseTest } from './support.js'

const setup = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const f = await seed(prisma)
  t.after(async () => { await cleanup(f); await prisma.$disconnect() })
  const { agentId, organizationId, spaceId, threadId, runId } = f
  const token = randomUUID()
  await holdRun(f, token)
  const markdown = 'Original.'
  await runKbDocumentComposeTool(contextFor(f, undefined, randomUUID()), { spaceId, markdown, title: 'Plan' })
  const page = await prisma.knowledgePage.findFirstOrThrow({ where: { spaceId } })
  const versionId = page.publishedVersionId!
  const edit = { pageId: page.id, baseVersionId: versionId, edits: [{ find: markdown, replace: 'Revised.' }] }
  const compose = { spaceId, markdown: 'Separate draft.', title: 'New' }
  const recorder = createDocumentStreamRecorder({
    claimToken: () => token, getRestrictionBasis: () => [], isRestricted: () => false,
    persistRestrictionBasis: async () => undefined, prisma, realtimeTransport: f.realtimeTransport,
    run: { agentId, id: runId, organizationId, threadId },
    loadDocument: async id => id === page.id
      ? { content: markdown, versionId, parentPageId: null, spaceId, title: page.title }
      : null,
  })
  t.after(() => recorder.close())
  const invocationId = randomUUID()
  recorder.beginInvocation(invocationId)
  let index = 0
  const stream = async (args: typeof edit | typeof compose) => {
    const id = randomUUID()
    const toolName = 'edits' in args ? KB_DOCUMENT_EDIT_TOOL_ID : KB_DOCUMENT_COMPOSE_TOOL_ID
    recorder.handleToolCallDelta({ id, index: index++, invocationId, text: JSON.stringify(args), toolName })
    const preview = await recorder.settle(id)
    return { context: contextFor(f, recorder, id), session: () => sessionFor(f, id), preview }
  }
  return { f, edit, compose, recorder, stream }
}

for (const mode of ['compose', 'edit']) {
  runDatabaseTest(`an upload failure closes only the failed ${mode} and its sibling still saves`, async t => {
    const { f, compose, edit, recorder, stream } = await setup(t)
    const failed = await stream(mode === 'compose' ? compose : edit)
    const sibling = await stream({ ...compose, title: 'Sibling' })
    const files = {
      ...fileServiceFor(f.prisma),
      store: async () => {
        assert.equal((await failed.session()).status, 'saving')
        throw new Error('Storage unavailable')
      },
    }
    await assert.rejects(mode === 'compose'
      ? runKbDocumentComposeTool(failed.context, compose, { files })
      : runKbDocumentEditTool(failed.context, edit, { files }), /Storage unavailable/)
    const session = await failed.session()
    assert.equal(session.status, 'failed')
    assert.equal(session.errorReason, 'save_failed')
    assert.equal((await sibling.session()).status, 'streaming')
    assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.organizationId } }), 1)
    await runKbDocumentComposeTool(sibling.context, { ...compose, title: 'Sibling' })
    assert.equal((await sibling.session()).status, 'saved')
    assert.equal(recorder.hasOpenSession(), false)
  })
}

for (const stop of [false, true]) {
  runDatabaseTest(`padded edit IDs keep preview and dispatch together (stop=${stop})`, async t => {
    const { f, edit, stream } = await setup(t)
    const args = { ...edit, pageId: ` ${edit.pageId}\n`, baseVersionId: `\t${edit.baseVersionId} ` }
    const call = await stream(args)
    if (stop && call.preview) {
      await f.prisma.runDocumentSession.update({
        where: { id: call.preview.sessionId }, data: { status: 'cancelled', errorReason: 'cancelled' },
      })
    }
    const result = await executeBuiltinTool(KB_DOCUMENT_EDIT_TOOL_ID, args, call.context)
    assert.equal(result.success, !stop, result.output)
    assert.equal(call.preview?.markdown, 'Revised.')
    const session = await call.session()
    assert.equal(session.pageId, edit.pageId)
    assert.equal(session.status, stop ? 'cancelled' : 'saved')
    assert.match(result.output, stop ? /stopped/ : /version 2/)
    assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: edit.pageId } }), stop ? 1 : 2)
  })
}

for (const state of ['draft', 'published', 'published then edited']) {
  runDatabaseTest(`a person publishes the saved version before auto-publication, successor ${state}`, async t => {
    const { f, compose, stream, edit } = await setup(t)
    const other = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: edit.baseVersionId } })
    const { attachmentId } = other
    assert.ok(attachmentId)
    const { context, session } = await stream(compose)
    const provider = createWorkerKnowledgeProvider(context)
    const result = await runKbDocumentComposeTool(context, compose, { provider: {
      ...provider,
      publishPage: async input => {
        const published = await provider.publishPage({ ...input, actorUserId: f.userId })
        assert.equal(published?.publishedVersionId, input.expectedVersionId)
        const successor = await provider.addFileVersion({
          pageId: input.pageId, organizationId: f.organizationId, attachmentId,
          authorId: f.userId, authorType: 'user',
        })
        if (state !== 'draft') {
          assert.ok(successor)
          await provider.publishPage({ ...input, actorUserId: f.userId, expectedVersionId: successor.id })
          if (state === 'published then edited') {
            await provider.addFileVersion({
              pageId: input.pageId, organizationId: f.organizationId, attachmentId,
              authorId: f.userId, authorType: 'user',
            })
          }
        }
        return provider.publishPage(input)
      },
    } })
    const saved = await session()
    assert.equal(saved.status, 'saved')
    assert.equal(saved.versionNumber, 1)
    const page = await provider.getPage(f.organizationId, saved.pageId!)
    assert.equal(page?.latestVersion?.versionNumber, state === 'published then edited' ? 3 : 2)
    assert.equal(page?.latestVersion?.attachmentId, attachmentId)
    if (state === 'draft') {
      assert.equal(page?.publishedVersion?.attachmentId, saved.attachmentId)
      assert.equal(saved.published, true)
      assert.match(result.outputPreview, /is (already )?published/i)
    } else {
      assert.equal(page?.publishedVersion?.versionNumber, 2)
      assert.equal(saved.published, false)
      assert.match(result.outputPreview, /newer version is published/i)
      assert.match(result.outputPreview, /saved version is not the current published version/i)
    }
    assert.doesNotMatch(result.outputPreview, /not published|could not be confirmed/i)
  })
}

runDatabaseTest('a newer draft alone does not make the published version newer than the saved edit', async t => {
  const { f, edit, stream } = await setup(t)
  await f.prisma.knowledgeSpace.update({ where: { id: f.spaceId }, data: { ownerAgentId: f.agentId } })
  const { context, session } = await stream(edit)
  const provider = createWorkerKnowledgeProvider(context)
  const original = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: edit.baseVersionId } })
  const result = await runKbDocumentEditTool(context, edit, { provider: {
    ...provider,
    publishPage: async input => {
      await provider.addFileVersion({
        pageId: edit.pageId, organizationId: f.organizationId, attachmentId: original.attachmentId!,
        authorId: f.userId, authorType: 'user',
      })
      return provider.publishPage(input)
    },
  } })
  const page = await provider.getPage(f.organizationId, edit.pageId)
  assert.equal(page?.publishedVersion?.versionNumber, 1)
  const saved = await session()
  assert.equal(saved.versionNumber, 2)
  assert.equal(page?.latestVersion?.versionNumber, 2)
  assert.equal(page?.latestVersion?.draftRevision, 1)
  assert.notEqual(page?.latestVersion?.attachmentId, saved.attachmentId)
  assert.match(result.outputPreview, /saved version is not the current published version/i)
  assert.doesNotMatch(result.outputPreview, /newer version is published|not published/i)
})
