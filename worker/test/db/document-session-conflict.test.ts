import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { KB_DOCUMENT_EDIT_TOOL_ID } from '@nessie/runtime'
import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import { createWorkerKnowledgeProvider } from '../../src/run/pa-tools/knowledge-provider.js'
import { cleanup, contextFor, holdRun, seed, sessionFor } from './document-session-fixture.js'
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
    const recorder = createDocumentStreamRecorder({
      claimToken: () => token, getRestrictionBasis: () => [], isRestricted: () => false,
      persistRestrictionBasis: async () => undefined, prisma, realtimeTransport: f.realtimeTransport,
      run: { agentId, id: runId, organizationId, threadId },
      loadDocument: async () => ({ content: markdown, parentPageId: null, spaceId, title: page.title }),
    })
    t.after(() => recorder.close())
    const context = contextFor(f, recorder, toolCallId)
    const provider = createWorkerKnowledgeProvider(context)
    const args = { pageId, baseVersionId: conflict === 'stale read' ? randomUUID() : base.id,
      edits: [{ find: 'One line.', replace: 'Two lines.' }] }
    const invocationId = randomUUID()
    recorder.beginInvocation(invocationId)
    recorder.handleToolCallDelta({ id: toolCallId, index: 0, invocationId, text: JSON.stringify(args),
      toolName: KB_DOCUMENT_EDIT_TOOL_ID })
    assert.equal((await recorder.settle(toolCallId))?.markdown, markdown.replace('One line.', 'Two lines.'))
    assert.equal((await sessionFor(f, toolCallId)).status, 'streaming')
    const transfer = async () => {
      const target = await prisma.knowledgeSpace.create({ data: {
        organizationId, projectId: f.projectId, teamId: f.teamId, createdBy: f.userId,
        name: 'Restricted', visibility: 'private', sensitivityTier: 'restricted' } })
      await prisma.knowledgePage.update({ where: { id: pageId },
        data: { spaceId: target.id, sensitivityTier: 'restricted', revision: { increment: 1 } } })
    }
    const edit = runKbDocumentEditTool(context, args, { provider: {
      ...provider,
      addFileVersion: async input => {
        assert.equal((await sessionFor(f, toolCallId)).status, 'saving')
        if (conflict === 'transfer before save') await transfer()
        if (conflict === 'concurrent save') {
          await provider.addFileVersion({ pageId, organizationId, attachmentId: base.attachmentId!,
            authorId: f.userId, authorType: 'user' })
        }
        const saved = await provider.addFileVersion(input)
        if (beforePublish) await transfer()
        return saved
      },
    } })
    await assert.rejects(edit, beforePublish ? /publish/i : /changed/)
    const session = await sessionFor(f, toolCallId)
    assert.equal(session.status, 'failed')
    assert.equal(session.errorReason, 'save_failed')
    assert.equal(recorder.hasOpenSession(), false)
    const current = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
    assert.equal(current.publishedVersionId, page.publishedVersionId)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId } }),
      beforePublish || conflict === 'concurrent save' ? 2 : 1)
    assert.equal(await prisma.attachment.count({ where: { organizationId } }), beforePublish ? 2 : 1)
  })
}
