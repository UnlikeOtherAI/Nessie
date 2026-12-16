import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { KB_DOCUMENT_COMPOSE_TOOL_ID, KB_DOCUMENT_EDIT_TOOL_ID } from '@nessie/runtime'
import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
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
