import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { applyDocumentEdits } from '../../src/run/execute/document-stream-edit.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanup, composeRecorder, contextFor, holdRun, interruptingProvider, seed, sessionFor } from './document-session-fixture.js'

// Real Postgres owns the executor/session fence. These cases cover save admission
// and a completed file's settlement when the executor or reaper races the save.

runDatabaseTest(
  'a superseded executor cannot claim a session for saving, and writes no document',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const markdown = '# Superseded\n\nThis document must never be filed.\n'
      const toolCallId = `claim-${randomUUID()}`
      const recorder = composeRecorder(fixture, {
        markdown,
        title: 'Superseded draft',
        token,
        toolCallId,
      })
      await recorder.settle(toolCallId)

      // Another worker takes the run over: `claimRunForExecution` stamps a new
      // token, and from this instant every write this executor makes about the
      // session is a write about a run it no longer holds.
      await holdRun(fixture, randomUUID())

      await assert.rejects(
        runKbDocumentComposeTool(
          contextFor(fixture, recorder, toolCallId),
          { markdown, spaceId: fixture.spaceId, title: 'Superseded draft' },
        ),
        /taken this run over/,
        'the claim for saving must be refused, and say why',
      )

      const session = await sessionFor(fixture, toolCallId)
      assert.equal(session.status, 'streaming', 'the refused claim changed nothing')
      assert.equal(session.pageId, null)
      assert.equal(
        await prisma.knowledgePage.count({ where: { organizationId: fixture.organizationId } }),
        0,
        'refused before the attachment and the page, so no document exists',
      )
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)

runDatabaseTest(
  'a superseded executor\'s compose save matches nothing, and its document is kept',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const markdown = '# Filed anyway\n\nThe bytes reached the knowledge base.\n'
      const toolCallId = `save-${randomUUID()}`
      const recorder = composeRecorder(fixture, {
        markdown,
        title: 'Filed anyway',
        token,
        toolCallId,
      })
      await recorder.settle(toolCallId)
      const context = contextFor(fixture, recorder, toolCallId)

      const result = await runKbDocumentComposeTool(
        context,
        { markdown, spaceId: fixture.spaceId, title: 'Filed anyway' },
        {
          provider: interruptingProvider(context, {
            at: 'createPage',
            // The takeover lands after the page exists and before the session
            // write — the one window in which the document is real and the
            // popup's record of it is not.
            interrupt: () => holdRun(fixture, randomUUID()),
          }),
        },
      )

      const session = await sessionFor(fixture, toolCallId)
      assert.equal(session.status, 'saving', 'the superseded save matched no row')
      assert.equal(session.pageId, null)

      // The decision this test pins down: nothing is deleted. The document is a
      // real .md page in its space, reachable by every route that reaches any
      // other document; only the session row is wrong about it.
      const page = await prisma.knowledgePage.findFirstOrThrow({
        where: { organizationId: fixture.organizationId, spaceId: fixture.spaceId },
      })
      assert.ok(page.id)
      assert.equal(
        await prisma.attachment.count({ where: { organizationId: fixture.organizationId } }),
        1,
        'the attachment the page points at is kept too',
      )
      assert.match(result.outputPreview, /document window may still show it as interrupted/)
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)

runDatabaseTest(
  'a superseded executor\'s edit save matches nothing, and its version is kept',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const original = '# Notes\n\nOne line.\n'
      const composeToolCallId = `edit-base-${randomUUID()}`
      const baseRecorder = composeRecorder(fixture, {
        markdown: original,
        title: 'Notes',
        token,
        toolCallId: composeToolCallId,
      })
      await baseRecorder.settle(composeToolCallId)
      await runKbDocumentComposeTool(
        contextFor(fixture, baseRecorder, composeToolCallId),
        { markdown: original, spaceId: fixture.spaceId, title: 'Notes' },
      )
      const pageId = (await sessionFor(fixture, composeToolCallId)).pageId
      assert.ok(pageId, 'the base document was saved')

      // A hand-built session row plus a stub recorder, deliberately: the edit
      // tool's own two session writes are what is under test here, and driving
      // the live edit protocol to produce a byte-identical preview would test
      // the scanner instead.
      const edits = [{ find: 'One line.', replace: 'Two lines.\nAnd a second.' }]
      const applied = applyDocumentEdits(original, edits).applied
      const editToolCallId = `edit-${randomUUID()}`
      const session = await prisma.runDocumentSession.create({
        data: {
          agentId: fixture.agentId,
          claimToken: token,
          invocationId: randomUUID(),
          organizationId: fixture.organizationId,
          pageId,
          runId: fixture.runId,
          threadId: fixture.threadId,
          toolCallId: editToolCallId,
        },
      })
      const recorder = {
        beginInvocation: () => undefined,
        close: async () => undefined,
        finalize: async () => undefined,
        finalizeOutstanding: async () => undefined,
        handleToolCallDelta: () => undefined,
        hasOpenSession: () => true,
        saved: async () => undefined,
        settle: async () => ({
          claimToken: token,
          markdown: applied,
          parentPageId: null,
          sessionId: session.id,
          spaceId: null,
          title: null,
        }),
      } satisfies BuiltinToolRuntimeContext['documentStream']
      const context = contextFor(fixture, recorder, editToolCallId)

      const base = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId } })
      const result = await runKbDocumentEditTool(
        context,
        { edits, pageId, baseVersionId: base.id },
        {
          provider: interruptingProvider(context, {
            at: 'addFileVersion',
            interrupt: () => holdRun(fixture, randomUUID()),
          }),
        },
      )

      const after = await prisma.runDocumentSession.findUniqueOrThrow({
        where: { id: session.id },
      })
      assert.equal(after.status, 'saving', 'the superseded save matched no row')
      assert.equal(after.versionNumber, null)
      // Kept, for the same reason as the compose path: the version exists.
      const versions = await prisma.knowledgePageVersion.count({ where: { pageId } })
      assert.equal(versions, 2, 'the new version is kept, not rolled back')
      assert.match(result.outputPreview, /document window may still show it as interrupted/)
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)

runDatabaseTest(
  'a stalled executor that still holds its run saves over a reaped status',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const markdown = '# Reaped too early\n\nThe document is real.\n'
      const toolCallId = `stalled-${randomUUID()}`
      const recorder = composeRecorder(fixture, {
        markdown,
        title: 'Reaped too early',
        token,
        toolCallId,
      })
      const handle = await recorder.settle(toolCallId)
      assert.ok(handle)
      const context = contextFor(fixture, recorder, toolCallId)

      const result = await runKbDocumentComposeTool(
        context,
        { markdown, spaceId: fixture.spaceId, title: 'Reaped too early' },
        {
          provider: interruptingProvider(context, {
            at: 'createPage',
            // Exactly what the reaper writes when it decides an executor is
            // gone. It is wrong here — this executor still holds the run, it
            // was merely slow — and the document it is writing is complete.
            interrupt: async () => {
              await prisma.runDocumentSession.updateMany({
                data: {
                  errorReason: 'executor_lost',
                  finishedAt: new Date(),
                  status: 'failed',
                },
                where: { id: handle.sessionId },
              })
            },
          }),
        },
      )

      const session = await sessionFor(fixture, toolCallId)
      // The save wins, because the save is the truth: fencing it on the status
      // would preserve a reap that was wrong and discard a filed document.
      assert.equal(session.status, 'saved')
      assert.equal(session.errorReason, 'executor_lost', 'the reap is not rewritten, only outrun')
      assert.ok(session.pageId)
      assert.equal(session.chars, markdown.length)
      assert.doesNotMatch(result.outputPreview, /document window/)
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)
