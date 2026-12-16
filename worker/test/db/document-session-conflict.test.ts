import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { KB_DOCUMENT_COMPOSE_TOOL_ID, KB_DOCUMENT_EDIT_TOOL_ID } from '@nessie/runtime'
import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import { createWorkerKnowledgeProvider } from '../../src/run/pa-tools/knowledge-provider.js'
import { cleanup, composeRecorder, contextFor, holdRun, seed, sessionFor } from './document-session-fixture.js'
import { runDatabaseTest } from './support.js'

for (const conflict of ['stale read', 'concurrent save', 'transfer before save', 'transfer before publication']) {
  runDatabaseTest(`a live document edit stops on a ${conflict}`, async t => {
    const prisma = new PrismaClient()
    const f = await seed(prisma)
    t.after(async () => { await cleanup(f); await prisma.$disconnect() })
    const { agentId, organizationId, spaceId, threadId, runId } = f
    const token = randomUUID()
    await holdRun(f, token)
    const markdown = '# Plan\n\nOne line.\n'
    const beforePublish = conflict === 'transfer before publication'
    if (beforePublish) {
      await prisma.knowledgeSpace.update({ where: { id: spaceId }, data: { ownerAgentId: agentId } })
    }
    await runKbDocumentComposeTool(contextFor(f, undefined, randomUUID()), { spaceId, markdown, title: 'Plan' })
    const page = await prisma.knowledgePage.findFirstOrThrow({ where: { spaceId } })
    const pageId = page.id
    const base = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId } })
    const toolCallId = randomUUID()
    const baseVersionId = conflict === 'stale read' ? randomUUID() : base.id
    const recorder = createDocumentStreamRecorder({
      claimToken: () => token, getRestrictionBasis: () => [], isRestricted: () => false,
      persistRestrictionBasis: async () => undefined, prisma, realtimeTransport: f.realtimeTransport,
      run: { agentId, id: runId, organizationId, threadId },
      loadDocument: async () => ({
        content: markdown, versionId: baseVersionId, parentPageId: null, spaceId, title: page.title,
      }),
    })
    t.after(() => recorder.close())
    const context = contextFor(f, recorder, toolCallId)
    const provider = createWorkerKnowledgeProvider(context)
    const args = { pageId, baseVersionId,
      edits: [{ find: 'One line.', replace: 'Two lines.' }] }
    const invocationId = randomUUID()
    recorder.beginInvocation(invocationId)
    recorder.handleToolCallDelta({ id: toolCallId, index: 0, invocationId, text: JSON.stringify(args),
      toolName: KB_DOCUMENT_EDIT_TOOL_ID })
    assert.equal((await recorder.settle(toolCallId))?.markdown, markdown.replace('One line.', 'Two lines.'))
    assert.equal((await sessionFor(f, toolCallId)).status, 'streaming')
    const siblingId = randomUUID()
    const sibling = { spaceId, markdown: 'Separate document.', title: 'Sibling' }
    recorder.handleToolCallDelta({ id: siblingId, index: 1, invocationId, text: JSON.stringify(sibling),
      toolName: KB_DOCUMENT_COMPOSE_TOOL_ID })
    assert.equal((await recorder.settle(siblingId))?.markdown, sibling.markdown)
    const edit = runKbDocumentEditTool(context, args, { provider: {
      ...provider,
      addFileVersion: async input => {
        assert.equal((await sessionFor(f, toolCallId)).status, 'saving')
        if (conflict === 'transfer before save') await transfer(f, pageId)
        if (conflict === 'concurrent save') {
          await provider.addFileVersion({ pageId, organizationId, attachmentId: base.attachmentId!,
            authorId: f.userId, authorType: 'user' })
        }
        const saved = await provider.addFileVersion(input)
        if (beforePublish) await transfer(f, pageId)
        return saved
      },
    } })
    if (beforePublish) assert.match((await edit).outputPreview, /publication could not be confirmed/i)
    else await assert.rejects(edit, /changed/)
    const session = await sessionFor(f, toolCallId)
    assert.equal(session.status, beforePublish ? 'saved' : 'failed')
    assert.equal(session.errorReason, beforePublish ? null : 'save_failed')
    if (beforePublish) {
      assert.equal(session.published, false)
      assert.equal(session.versionNumber, 2)
    }
    const current = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
    assert.equal(current.publishedVersionId, page.publishedVersionId)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId } }),
      beforePublish || conflict === 'concurrent save' ? 2 : 1)
    assert.equal(await prisma.attachment.count({ where: { organizationId } }), beforePublish ? 2 : 1)
    assert.equal((await sessionFor(f, siblingId)).status, 'streaming')
    assert.equal(recorder.hasOpenSession(), true)
    await runKbDocumentComposeTool(contextFor(f, recorder, siblingId), sibling)
    assert.equal((await sessionFor(f, siblingId)).status, 'saved')
    assert.equal(recorder.hasOpenSession(), false)
  })
}

const transfer = async (f: Awaited<ReturnType<typeof seed>>, pageId: string) => {
  const { prisma, organizationId, projectId, teamId, userId } = f
  const target = await prisma.knowledgeSpace.create({ data: {
    organizationId, projectId, teamId, createdBy: userId,
    name: 'Restricted', visibility: 'private', sensitivityTier: 'restricted' } })
  await prisma.knowledgePage.update({ where: { id: pageId },
    data: { spaceId: target.id, sensitivityTier: 'restricted', revision: { increment: 1 } } })
}

runDatabaseTest('a transfer after compose hides even a matching publication pointer in the destination', async t => {
  const prisma = new PrismaClient()
  const f = await seed(prisma)
  t.after(async () => { await cleanup(f); await prisma.$disconnect() })
  const token = randomUUID()
  await holdRun(f, token)
  const toolCallId = randomUUID()
  const args = { markdown: 'First draft.', title: 'Plan', spaceId: f.spaceId }
  const recorder = composeRecorder(f, { ...args, token, toolCallId })
  t.after(() => recorder.close())
  const context = contextFor(f, recorder, toolCallId)
  const provider = createWorkerKnowledgeProvider(context)
  const result = await runKbDocumentComposeTool(context, args, { provider: {
    ...provider,
    createPage: async input => {
      const page = await provider.createPage(input)
      await provider.publishPage({ organizationId: f.organizationId, pageId: page.id, actorUserId: f.userId })
      await transfer(f, page.id)
      return page
    },
  } })
  assert.match(result.outputPreview, /publication could not be confirmed/i)
  assert.doesNotMatch(result.outputPreview, /Restricted|not published|is (already )?published/i)
  const session = await sessionFor(f, toolCallId)
  assert.equal(session.status, 'saved')
  assert.equal(session.published, false)
  assert.equal(session.errorReason, null)
  assert.equal(session.versionNumber, 1)
  assert.equal(recorder.hasOpenSession(), false)
  const page = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: session.pageId! } })
  const version = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id } })
  assert.equal(page.publishedVersionId, version.id)
  assert.equal(version.attachmentId, session.attachmentId)
})

for (const mismatch of [true, false]) {
  const failure = mismatch ? 'preview mismatch' : 'page creation failure'
  runDatabaseTest(`a compose ${failure} fails only that call`, async t => {
    const prisma = new PrismaClient()
    const f = await seed(prisma)
    t.after(async () => { await cleanup(f); await prisma.$disconnect() })
    const token = randomUUID()
    await holdRun(f, token)
    const toolCallId = randomUUID()
    const args = { markdown: 'Draft.', title: 'Plan', spaceId: f.spaceId }
    const recorder = composeRecorder(f, { ...args, token, toolCallId })
    t.after(() => recorder.close())
    await recorder.settle(toolCallId)
    const { invocationId } = await sessionFor(f, toolCallId)
    const siblingId = randomUUID()
    recorder.handleToolCallDelta({ id: siblingId, index: 1, invocationId,
      text: JSON.stringify({ ...args, title: 'Other' }), toolName: KB_DOCUMENT_COMPOSE_TOOL_ID })
    await recorder.settle(siblingId)
    const context = contextFor(f, recorder, toolCallId)
    const provider = createWorkerKnowledgeProvider(context)
    await assert.rejects(runKbDocumentComposeTool(context, mismatch ? { ...args, markdown: 'Changed.' } : args, {
      provider: { ...provider, createPage: async () => { throw new Error('Creation failed') } },
    }), mismatch ? /did not match/ : /Creation failed/)
    assert.equal((await sessionFor(f, toolCallId)).errorReason, 'save_failed')
    assert.equal((await sessionFor(f, siblingId)).status, 'streaming')
    assert.equal(await prisma.attachment.count({ where: { organizationId: f.organizationId } }), 0)
    await recorder.finalizeOutstanding('run_failed')
    assert.equal((await sessionFor(f, siblingId)).errorReason, 'run_failed')
  })
}
