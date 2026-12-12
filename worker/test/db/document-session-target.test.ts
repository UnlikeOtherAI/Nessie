import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { KB_DOCUMENT_COMPOSE_TOOL_ID } from '@nessie/runtime'

import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { createDocumentTargetAnnouncer } from '../../src/run/execute/document-stream-target.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { cleanup, contextFor, holdRun, seed, sessionFor } from './document-session-fixture.js'
import { runDatabaseTest } from './support.js'

const setup = async () => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  const token = randomUUID()
  await holdRun(fixture, token)
  const markdown = '# Final brief\n\nExact saved bytes.\n'
  const toolCallId = randomUUID()
  const recorder = createDocumentStreamRecorder({
    claimToken: () => token,
    getRestrictionBasis: () => [],
    isRestricted: () => false,
    persistRestrictionBasis: async () => undefined,
    prisma,
    realtimeTransport: fixture.realtimeTransport,
    run: {
      agentId: fixture.agentId, id: fixture.runId,
      organizationId: fixture.organizationId, threadId: fixture.threadId,
    },
  })
  const invocationId = randomUUID()
  recorder.beginInvocation(invocationId)
  // The body was streamed, but destination metadata was not announced.
  recorder.handleToolCallDelta({
    id: toolCallId, index: 0, invocationId,
    text: JSON.stringify({ markdown }), toolName: KB_DOCUMENT_COMPOSE_TOOL_ID,
  })
  await recorder.settle(toolCallId)
  return { fixture, markdown, prisma, recorder, token, toolCallId }
}

type Setup = Awaited<ReturnType<typeof setup>>
const finish = async ({ fixture, prisma, recorder }: Setup) => {
  try { await recorder.close() } finally {
    try { await cleanup(fixture) } finally { await prisma.$disconnect() }
  }
}

for (const override of [false, true]) {
  runDatabaseTest(`compose settles NULL streamed target from final authorized metadata (override=${override})`, async (t) => {
    const state = await setup()
    t.after(() => finish(state))
    const { fixture, markdown, prisma, recorder, toolCallId } = state
    const initial = await sessionFor(fixture, toolCallId)
    assert.equal(initial.title, null)
    assert.equal(initial.spaceId, null)
    assert.equal(initial.parentPageId, null)
    if (override) {
      await prisma.runDocumentSession.update({
        where: { id: initial.id },
        data: { overrideSpaceId: fixture.spaceId, overrideParentPageId: null },
      })
    }
    await runKbDocumentComposeTool(contextFor(fixture, recorder, toolCallId), {
      markdown, title: 'Final / brief',
      spaceId: override ? randomUUID() : fixture.spaceId,
      ...(override ? { parentPageId: randomUUID() } : {}),
    })
    const saved = await sessionFor(fixture, toolCallId)
    assert.equal(saved.status, 'saved')
    assert.equal(saved.title, 'Final - brief.md')
    assert.equal(saved.spaceId, fixture.spaceId)
    assert.equal(saved.parentPageId, null, 'the override pair wins without retaining an input parent')
    assert.ok(saved.pageId)
    const page = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: saved.pageId } })
    assert.equal(page.title, saved.title)
    assert.equal(page.spaceId, saved.spaceId)
    assert.equal(page.parentPageId, saved.parentPageId)
    assert.equal(saved.chars, markdown.length)
  })
}

runDatabaseTest('a delayed partial target cannot overwrite or announce after final compose settlement', async (t) => {
  const state = await setup()
  t.after(() => finish(state))
  const { fixture, markdown, prisma, recorder, token, toolCallId } = state
  const session = await sessionFor(fixture, toolCallId)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => { release = resolve })
  let started!: () => void
  const reached = new Promise<void>((resolve) => { started = resolve })
  const events: unknown[] = []
  const announcer = createDocumentTargetAnnouncer({
    disclosure: { beforeRestrictedReadable: async () => undefined, isRestricted: () => false },
    organizationId: fixture.organizationId,
    prisma: {
      runDocumentSession: {
        ...prisma.runDocumentSession,
        updateMany: async (args: Parameters<PrismaClient['runDocumentSession']['updateMany']>[0]) => {
          started()
          await delayed
          return prisma.runDocumentSession.updateMany(args)
        },
      },
    } as unknown as PrismaClient,
    publish: async (_event, data) => { events.push(data) },
    runId: fixture.runId,
  })
  const pending = announcer.compose({
    claimToken: token, metaPublished: false, sessionId: session.id,
    scanner: { fields: () => ({ title: 'Old partial title', spaceId: fixture.spaceId }) } as never,
  })
  await reached
  try {
    await runKbDocumentComposeTool(contextFor(fixture, recorder, toolCallId), {
      markdown, spaceId: fixture.spaceId, title: 'Final brief',
    })
  } finally {
    release()
    await pending
  }
  const saved = await sessionFor(fixture, toolCallId)
  assert.equal(saved.status, 'saved')
  assert.equal(saved.title, 'Final brief.md')
  assert.equal(saved.spaceId, fixture.spaceId)
  assert.deepEqual(events, [], 'a closed partial update cannot publish stale target metadata')
})

for (const destination of ['sibling-team', 'private'] as const) {
  runDatabaseTest(`partial compose cannot disclose a guessed ${destination} destination`, async (t) => {
    const state = await setup()
    t.after(() => finish(state))
    const { fixture, prisma, token, toolCallId } = state
    const project = destination === 'sibling-team'
      ? await prisma.project.create({ data: { organizationId: fixture.organizationId, name: 'Sibling' } })
      : { id: fixture.projectId }
    const team = destination === 'sibling-team'
      ? await prisma.team.create({ data: { projectId: project.id, name: 'Sibling' } })
      : { id: fixture.teamId }
    const space = await prisma.knowledgeSpace.create({ data: {
      createdBy: randomUUID(), name: 'Not disclosed', organizationId: fixture.organizationId,
      projectId: project.id, teamId: team.id, visibility: 'private',
    } })
    const parent = await prisma.knowledgePage.create({ data: {
      createdBy: randomUUID(), title: 'Not disclosed parent', organizationId: fixture.organizationId,
      projectId: project.id, teamId: team.id, spaceId: space.id,
    } })
    const session = await sessionFor(fixture, toolCallId)
    const events: unknown[] = []
    const announcer = createDocumentTargetAnnouncer({
      disclosure: { beforeRestrictedReadable: async () => undefined, isRestricted: () => false },
      organizationId: fixture.organizationId,
      prisma: {
        knowledgePage: { findFirst: async () => assert.fail('unvalidated parent must not be resolved') },
        knowledgeSpace: { findFirst: async () => assert.fail('unvalidated space must not be resolved') },
        runDocumentSession: prisma.runDocumentSession,
      } as unknown as PrismaClient,
      publish: async (_event, data) => { events.push(data) }, runId: fixture.runId,
    })
    await announcer.compose({
      claimToken: token, metaPublished: false, sessionId: session.id,
      scanner: { fields: () => ({ title: 'Supplied title', spaceId: space.id, parentPageId: parent.id }) } as never,
    })
    const streamed = await sessionFor(fixture, toolCallId)
    assert.equal(streamed.spaceId, null)
    assert.equal(streamed.parentPageId, null)
    assert.deepEqual(events, [{ runId: fixture.runId, sessionId: session.id, title: 'Supplied title' }])
  })
}
