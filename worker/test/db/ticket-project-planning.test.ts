import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureProjectDocumentsSpace } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import { createWorkerKnowledgeProvider } from '../../src/run/pa-tools/knowledge-provider.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'

const setup = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const colleague = randomUUID()
  const provider = createNativeKnowledgeProvider(prisma)
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['organizationId'], equals: organizationId } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, colleague] } } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Booking team' } })
  await prisma.user.createMany({ data: [userId, colleague].map(id => ({ id, displayName: 'Planner', email: `${id}@test.local` })) })
  await prisma.organizationMember.createMany({ data: [userId, colleague].map(userId => ({
    organizationId, userId, role: 'member' as const,
  })) })
  const { id: projectId } = await prisma.project.create({ data: { organizationId, name: 'Booking' } })
  const { id: teamId } = await prisma.team.create({ data: { projectId, name: 'Delivery' } })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.teamMember.createMany({ data: [userId, colleague].map(userId => ({ teamId, userId })) })
  const other = await prisma.project.create({ data: { organizationId, teamId, name: 'Other' } })
  await prisma.projectMember.createMany({ data: [{ projectId, userId }, { projectId: other.id, userId }] })
  const rule = await prisma.policyRule.create({ data: { organizationId, createdBy: userId, scope: 'organization',
    scopeId: organizationId, resourceType: 'knowledge_page', action: 'view', effect: 'allow',
    bindings: { create: { actorType: 'role', actorId: '*' } } } })
  const { id: agentId } = await prisma.agent.create({ data: { organizationId, teamId, name: 'CTO', agentKind: 'shared' } })
  const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId, label: 'Planning', slug: 'planning' } })
  await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
  const board = await prisma.board.create({ data: { organizationId, projectId, name: 'Delivery', isDefault: true, position: 0 } })
  const column = await prisma.boardColumn.create({ data: { boardId: board.id, organizationId, category: 'todo',
    name: 'Backlog', position: 0 } })
  const { id: ticketId } = await prisma.task.create({ data: { organizationId, projectId, boardId: board.id,
    title: 'Reserve a slot', detail: 'Human note: keep keyboard access.', assigneeUserId: userId } })
  await prisma.taskBoardPlacement.create({ data: { boardId: board.id, columnId: column.id, taskId: ticketId } })
  const otherTicket = await prisma.task.create({ data: { organizationId, projectId: other.id, title: 'Reserve elsewhere' } })
  const projectDocs = () => ensureProjectDocumentsSpace(prisma, { organizationId, projectId, actorId: userId })
  const privatePage = async (owner: string) => {
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, teamId, projectId,
      name: 'Personal', createdBy: owner, userId: owner, visibility: 'private' } })
    return provider.createPage({ organizationId, projectId, spaceId: space.id, title: 'Undisclosed title',
      body: 'Undisclosed text', authorId: owner, authorType: 'user', createdBy: owner })
  }
  const actorContext = await prepareLocalFixtureActor(prisma, {
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId, projectId },
    actionContext: { requestId: randomUUID(), correlationId: randomUUID(), teamId, effectiveUserId: userId },
  } as BuiltinToolRuntimeContext['actorContext'])
  const open = (agentKind: 'shared' | 'personal_assistant' = 'shared') => {
    const context = {
      prisma, agentId, agentKind, channel: { ...channel, owningTeamId: teamId },
      actorContext,
      run: { id: randomUUID(), threadId: randomUUID(), messageId: randomUUID(), interactive: true },
      consumedSources: createConsumedSourceSink(), boardSourceEncryptionSecret: randomUUID(),
      realtimeTransport: { publishWs: async () => undefined, publishDocumentEphemeral: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    const call = async (tool: string, args: Record<string, unknown>, success = true) => {
      const result = await executeBuiltinTool(tool, args, context)
      assert.equal(result.success, success, `${tool}: ${result.output}`)
      return result.output
    }
    return { call, context }
  }
  const compose = async (chat: ReturnType<typeof open>) => {
    const { spaceId } = await projectDocs()
    const saved = await chat.call('kb_document_compose', { spaceId, title: 'Booking architecture',
      markdown: '# Booking\n\nHold for ten minutes.\n\n## Decisions\nD1: ten minutes.' })
    const pageId = /pageId=([\da-f-]{36})/.exec(saved)?.[1]
    assert.ok(pageId, saved)
    return pageId
  }
  const state = (id = ticketId) => prisma.task.findUniqueOrThrow({ where: { id }, select: {
    boardId: true, assigneeUserId: true, assigneeAgentId: true, status: true, dueDate: true,
    placements: { select: { columnId: true, position: true } },
  } })
  return { prisma, organizationId, projectId, teamId, agentId, channel, userId, colleague, rule, otherTicket,
    ticketId, projectDocs, privatePage, open, compose, state }
}

runDatabaseTest('two planning threads revise one linked plan and keep the ticket, human criteria and placement', async t => {
  const { prisma, ticketId, open, compose, state, projectId, organizationId, userId } = await setup(t)
  const before = await state()
  const reminder = await prisma.task.create({ data: { organizationId, projectId, boardId: before.boardId,
    title: 'Send reminders', detail: 'Keep opt-out.', dueDate: new Date('2027-01-15T00:00:00Z') } })
  const reminderBefore = await state(reminder.id)
  await prisma.taskEval.create({ data: { organizationId, taskId: ticketId, sequence: 0, title: 'Keyboard navigation works' } })
  const note = await prisma.taskComment.create({ data: { organizationId, taskId: ticketId,
    authorUserId: userId, body: 'Test with screen readers.' } })
  const first = open()
  const pageId = await compose(first)
  const linked = await first.call('ticket_document_link_add', { ticketId, pageId })
  assert.equal(JSON.parse(linked).linked, true)
  await first.call('ticket_document_link_add', { ticketId, pageId })
  assert.equal(await prisma.taskDocumentLink.count({ where: { taskId: ticketId } }), 1)
  await first.call('ticket_checklist_apply', { ticketId, title: 'First release', steps: [{ title: 'Lock the slot' }] })
  await first.call('ticket_document_link_add', { ticketId: reminder.id, pageId })
  const { call } = open()
  const found = await call('ticket_search', { text: 'Reserve' })
  assert.ok(found.includes(ticketId))
  assert.doesNotMatch(found, /elsewhere/)
  const ticket = await call('ticket_read', { ticketId })
  assert.ok(ticket.includes(`pageId=${pageId}`))
  const doc = await call('kb_page_read', { pageId })
  const baseVersionId = /versionId=([\da-f-]{36})/.exec(doc)?.[1]
  assert.ok(baseVersionId, doc)
  const saved = await call('kb_document_edit', { pageId, baseVersionId, edits: [
    { find: 'Hold for ten minutes.', replace: 'Hold for five minutes.' },
    { find: 'D1: ten minutes.', replace: 'D1: ten minutes.\nD2 supersedes D1: five minutes to reduce abandoned holds.' },
  ] })
  assert.match(saved, /version 1\b.*draftRevision=1\b/)
  const latest = await call('kb_page_read', { pageId })
  assert.match(latest, /Hold for five minutes[\s\S]*D2 supersedes D1/)
  assert.equal(await prisma.knowledgePage.count({ where: { projectId, kind: 'file' } }), 1)
  await call('ticket_update', { ticketId, detail: `${ticket.split('Detail (Markdown): ')[1]?.split('\n')[0]}\n`
    + 'Release 1: enforce exclusive five-minute holds. Release 2: reminders depend on expiry.' })
  await call('ticket_evals_update', { ticketId, change: { action: 'add', title: 'Only one customer can book the last slot' } })
  const dependent = await call('ticket_read', { ticketId: reminder.id })
  assert.ok(dependent.includes(`pageId=${pageId}`))
  await call('ticket_update', { ticketId: reminder.id,
    detail: `Keep opt-out. Blocked by ${ticketId}. Remind before the five-minute hold expires.` })
  const changed = await call('ticket_read', { ticketId: reminder.id })
  assert.ok(changed.includes(`Keep opt-out. Blocked by ${ticketId}`))
  assert.deepEqual(await state(reminder.id), reminderBefore)
  assert.deepEqual(await prisma.taskComment.findUnique({ where: { id: note.id } }), note)
  assert.match(await call('ticket_read', { ticketId }), /Human note: keep keyboard access.[\s\S]*Release 2/)
  assert.match(await call('ticket_checklist_read', { ticketId }), /Lock the slot/)
  assert.match(await call('ticket_evals_read', { ticketId }), /Keyboard navigation works[\s\S]*Only one customer/)
  assert.deepEqual(await state(), before)
  assert.equal(before.dueDate, null)
})

runDatabaseTest('board and source access stay independent, including after revocation', async t => {
  const {
    prisma, ticketId, otherTicket, privatePage, userId, colleague, open, compose, rule, projectId,
  } = await setup(t)
  const chat = open()
  const { call } = chat
  const link = (pageId: string, success: boolean) => call('ticket_document_link_add', { pageId, ticketId }, success)
  const pageId = await compose(chat)
  const hidden = await privatePage(colleague)
  const personal = await privatePage(userId)
  assert.match(await call('ticket_search', { text: 'Reserve', projectId: otherTicket.projectId }, false), /own project/)
  assert.equal(await call('ticket_search', { text: otherTicket.id }), 'No tickets matched.')
  const unavailable = await link(hidden.id, false)
  assert.equal(unavailable, await link(randomUUID(), false))
  assert.doesNotMatch(unavailable, /Undisclosed/)
  assert.equal(await link(personal.id, false), unavailable)
  assert.match(unavailable, /Nothing was linked/)
  assert.doesNotMatch(unavailable, /copy_required|private|Undisclosed/)
  const refused = JSON.parse(await open('personal_assistant').call('ticket_document_link_add', { ticketId, pageId: personal.id }))
  assert.equal(refused.status, 'copy_required')
  assert.equal(refused.linked, false)
  assert.match(refused.personStep, /Make a copy/)
  assert.doesNotMatch(refused.personStep, /Undisclosed/)
  await call('ticket_document_link_add', { pageId, ticketId: otherTicket.id }, false)
  assert.equal(await prisma.taskDocumentLink.count({ where: { taskId: { in: [ticketId, otherTicket.id] } } }), 0)
  await link(pageId, true)
  await prisma.knowledgePage.update({ where: { id: pageId }, data: { status: 'archived' } })
  assert.doesNotMatch(await call('ticket_read', { ticketId }), /pageId=/)
  assert.equal(await link(pageId, false), unavailable)
  await prisma.knowledgePage.update({ where: { id: pageId }, data: { status: 'draft' } })
  assert.ok((await call('ticket_read', { ticketId })).includes(pageId))
  await prisma.policyRule.update({ where: { id: rule.id }, data: { effect: 'deny' } })
  assert.doesNotMatch(await call('ticket_read', { ticketId }), /pageId=/)
  assert.match(await link(pageId, false), /access denied/)
  await prisma.projectMember.deleteMany({ where: { projectId, userId } })
  assert.match(await call('ticket_search', { text: 'Reserve' }, false), /cannot open this project/)
  assert.match(await link(pageId, false), /cannot open this project/)
})

runDatabaseTest('a human saving after the worker read wins, including an unrelated change to the same page', async t => {
  const { prisma, open, compose, organizationId, userId, projectId, teamId, projectDocs } = await setup(t)
  const { spaceId } = await projectDocs()
  const chat = open()
  const pageId = await compose(chat)
  const original = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId } })
  const files = fileServiceFor(prisma)
  const provider = createWorkerKnowledgeProvider(chat.context)
  const edits = [{ find: 'Hold for ten minutes.', replace: 'Hold for five minutes.' }]
  const current = '# Booking\n\nHold for ten minutes.\n\nHuman addition.'
  const race = { ...provider, addFileVersion: async (input: Parameters<typeof provider.addFileVersion>[0]) => {
    const { attachment } = await files.store({
      attribution: attributionFromActorContext(chat.context.actorContext), body: Readable.from([Buffer.from(current)]),
      filename: 'Booking architecture.md', mime: 'text/markdown', organizationId,
      scope: { projectId, spaceId, teamId }, uploaderId: userId,
    })
    await provider.addFileVersion({ organizationId, pageId, authorType: 'user', authorId: userId, attachmentId: attachment.id })
    return provider.addFileVersion(input)
  } }
  await assert.rejects(runKbDocumentEditTool(chat.context, {
    pageId, baseVersionId: original.id, edits }, { provider: race }),
    /changed.*Nothing was saved/)
  assert.match(await chat.call('kb_document_edit', { pageId, baseVersionId: original.id, edits }, false), /changed/)
  const versions = await prisma.knowledgePageVersion.findMany({ where: { pageId } })
  assert.deepEqual(versions.map(version => [version.id, version.draftRevision]), [[original.id, 1]])
  const attachments = await prisma.attachment.findMany({ where: { organizationId }, select: { id: true } })
  const expectedAttachments = new Set([original.attachmentId, versions[0]?.attachmentId])
  assert.deepEqual(new Set(attachments.map(file => file.id)), expectedAttachments)
  assert.ok((await chat.call('kb_page_read', { pageId })).includes(current))
})

runDatabaseTest('an exact provider key finds a read-only mirror, which refuses the proposed change', async t => {
  const { prisma, organizationId, projectId, ticketId, userId, open, state, channel, agentId } = await setup(t)
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId, ownerUserId: userId,
    provider: 'linear', externalAccountId: randomUUID(), externalTenantId: randomUUID() } })
  const source = await prisma.boardSource.create({ data: { organizationId, projectId, connectionId: connection.id,
    provider: 'linear', name: 'Booking', writeMode: 'read_only', createdByUserId: userId,
    container: { teamId: 'team' }, containerKey: 'team' } })
  await prisma.taskExternalLink.create({ data: { organizationId, taskId: ticketId, sourceId: source.id,
    externalId: '1', externalKey: 'BOOK-214', externalUrl: 'https://example.test/BOOK-214' } })
  const before = await state()
  const { call, context } = open()
  assert.ok((await call('ticket_search', { text: 'BOOK-214' })).includes(ticketId))
  assert.match(await call('ticket_read', { ticketId }), /read-only here/)
  assert.match(await call('ticket_update', { ticketId, detail: 'Overwrite' }, false), /owns this ticket/)
  assert.match(await call('ticket_read', { ticketId }), /Human note: keep keyboard access/)
  assert.deepEqual(await state(), before)
  await prisma.agentBinding.deleteMany({ where: { channelId: channel.id, agentId } })
  assert.match(await call('ticket_search', { text: 'BOOK-214' }, false), /no longer bound/)
  const unbound = { ...context, channel: { ...context.channel, projectId: null } }
  const result = await executeBuiltinTool('ticket_search', {}, unbound)
  assert.equal(result.success, false)
  assert.match(result.output, /bound project channel/)
})

runDatabaseTest('a shared agent cannot distinguish a foreign ticket from a missing ticket', async t => {
  const { open, otherTicket } = await setup(t)
  const { call } = open()
  const missing = randomUUID()
  for (const tool of ['ticket_read', 'ticket_document_link_add']) {
    const pageId = randomUUID()
    assert.equal(await call(tool, { ticketId: otherTicket.id, pageId }, false),
      await call(tool, { ticketId: missing, pageId }, false))
  }
})

runDatabaseTest('a link records the agent origin once while retaining the human actor', async t => {
  const { open, compose, ticketId, userId, agentId, prisma } = await setup(t)
  const chat = open()
  const pageId = await compose(chat)
  for (let i = 0; i < 2; i++) await chat.call('ticket_document_link_add', { ticketId, pageId })
  const rows = await prisma.auditLog.findMany({ where: { resourceId: ticketId, action: 'kb.page.ticket_linked' } })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.actorId, userId)
  assert.deepEqual(rows[0]?.metadata, { documentLinked: pageId,
    origin: { kind: 'agent', agentId, runId: chat.context.run.id } })
})

for (const local of [false, true]) {
  const scope = local ? 'finds local' : 'cannot see foreign'
  runDatabaseTest(`a shared search ${scope} Linear aggregate placements for archived tickets`, async t => {
    const { prisma, organizationId, ticketId, userId, projectId, state, otherTicket, open } = await setup(t)
    const boardProjectId = local ? projectId : otherTicket.projectId!
    const boardId = (await state()).boardId!
    const aggregate = await prisma.board.create({ data: { organizationId, projectId: boardProjectId, name: 'All', position: 0 } })
    const fallback = await prisma.board.create({ data: { organizationId, projectId: boardProjectId, name: 'Other', position: 1 } })
    const connection = await prisma.boardSourceConnection.create({ data: { organizationId, ownerUserId: userId,
      provider: 'linear', externalAccountId: randomUUID(), externalTenantId: randomUUID() } })
    const externalProjectId = randomUUID()
    const source = await prisma.boardSource.create({ data: { organizationId, projectId: boardProjectId,
      boardId: aggregate.id, connectionId: connection.id, provider: 'linear', name: 'Remote', writeMode: 'read_only',
      createdByUserId: userId, container: { teamId: 'team' }, containerKey: 'team',
      linearBoardConfig: { aggregateBoardId: aggregate.id,
        fallback: { boardId: fallback.id, projectId: boardProjectId },
        projectIds: null, projectRoutes: [{ projectId, boardId, externalProjectId, externalProjectName: 'Booking', archived: false }] },
    } })
    await prisma.board.update({ where: { id: aggregate.id }, data: { managedSourceId: source.id } })
    const column = await prisma.boardColumn.create({ data: { organizationId, boardId: aggregate.id,
      category: 'todo', name: 'Backlog', position: 0, stateBindings: [{ sourceId: source.id, externalStateId: 'todo' }] } })
    await prisma.taskExternalLink.create({ data: { organizationId, taskId: ticketId, sourceId: source.id,
      externalId: '2', externalKey: 'BOOK-215', externalUrl: 'https://example.test/BOOK-215',
      remoteProjectKnown: true, remoteProjectId: externalProjectId, remoteStateId: 'todo' } })
    await prisma.taskBoardPlacement.create({ data: { taskId: ticketId, boardId: aggregate.id,
      columnId: column.id, sourceId: source.id } })
    await prisma.task.update({ where: { id: ticketId }, data: { archivedAt: new Date() } })
    const query = { boardId: aggregate.id, text: 'BOOK-215' }
    assert.ok((await open('personal_assistant').call('ticket_search', query)).includes(ticketId))
    const { call } = open()
    assert.equal(await call('ticket_search', { text: query.text }), 'No tickets matched.')
    const result = await call('ticket_search', query)
    if (local) assert.ok(result.includes(ticketId), result)
    else assert.equal(result, 'No tickets matched.')
    assert.ok((await call('ticket_search', { ...query, boardId, includeArchived: true })).includes(ticketId))
  })
}

runDatabaseTest('shared copy refusals leave an unprovisioned project and its journal untouched', async t => {
  const { open, privatePage, userId, ticketId, prisma, organizationId, projectId } = await setup(t)
  const { id: pageId } = await privatePage(userId)
  const counts = async () => ({
    spaces: await prisma.knowledgeSpace.count({ where: { organizationId, projectId } }),
    changes: await prisma.knowledgeChangeJournal.count({ where: { organizationId } }),
    links: await prisma.taskDocumentLink.count({ where: { taskId: ticketId } }),
  })
  const before = await counts()
  assert.equal(before.spaces, 1)
  const { call } = open()
  const missing = await call('ticket_document_link_add', { ticketId, pageId: randomUUID() }, false)
  assert.equal(await call('ticket_document_link_add', { ticketId, pageId }, false), missing)
  assert.deepEqual(await counts(), before)
  const pa = open('personal_assistant')
  assert.equal(JSON.parse(await pa.call('ticket_document_link_add', { ticketId, pageId })).status, 'copy_required')
  assert.equal((await counts()).spaces, before.spaces + 1)
  assert.equal((await counts()).links, 0)
})

runDatabaseTest('reading published text identifies the pending draft to reconcile before the next edit', async t => {
  const { prisma, organizationId, open, compose } = await setup(t)
  const chat = open()
  const pageId = await compose(chat)
  const { id: baseVersionId } = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId } })
  await createWorkerKnowledgeProvider(chat.context).publishPage({
    organizationId, pageId, expectedVersionId: baseVersionId })
  const edit = { pageId, edits: [{ find: 'ten minutes.', replace: 'five minutes.' }] }
  await chat.call('kb_document_edit', { pageId, baseVersionId,
    edits: [{ find: '## Decisions', replace: 'Keep accessibility.\n\n## Decisions' }] })
  const { call } = open()
  const published = await call('kb_page_read', { pageId })
  assert.ok(published.includes('versionId=' + baseVersionId))
  assert.doesNotMatch(published, /Keep accessibility/)
  assert.doesNotMatch(await call('kb_page_read', { pageId, publishedOnly: true }), /latestVersionId|Keep accessibility/)
  const latest = /latestVersionId=([\da-f-]{36})/.exec(published)?.[1]
  assert.ok(latest, published)
  assert.notEqual(latest, baseVersionId)
  assert.match(await call('kb_document_edit', { ...edit, baseVersionId }, false), /kb_page_read/)
  const draft = await call('kb_page_read', { pageId, versionId: latest })
  assert.match(draft, /Keep accessibility/)
  const result = await call('kb_document_edit', { pageId, baseVersionId: latest,
    edits: [{ find: 'Hold for ten minutes.', replace: 'Hold for five minutes.' }] })
  assert.match(result, /version 2\b.*draftRevision=1\b/)
  const versionId = /versionId=([\da-f-]{36})/.exec(result)?.[1]
  assert.equal(versionId, latest)
  assert.match(await call('kb_page_read', { pageId, versionId }), /five minutes[\s\S]*Keep accessibility/)
})

runDatabaseTest('an edit without a valid base is refused even if the replacement is unambiguous', async t => {
  const { prisma, open, compose } = await setup(t)
  const chat = open()
  const pageId = await compose(chat)
  for (const baseVersionId of [undefined, '', '   ', 1]) {
    await chat.call('kb_document_edit', { pageId, baseVersionId,
      edits: [{ find: 'Hold for ten minutes.', replace: 'Hold for five minutes.' }] }, false)
  }
  assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId } }), 1)
})

runDatabaseTest('ticket work saves a project document without a person to embed it for', async t => {
  const { prisma, agentId, open, organizationId, projectDocs, projectId, teamId } = await setup(t)
  const { spaceId } = await projectDocs()
  const save = async (actionContext: Record<string, unknown>) => createWorkerKnowledgeProvider({ ...open().context,
    actorContext: { actor: { actorType: 'agent', actorId: agentId, roles: [] },
      tenant: { organizationId, teamId, projectId },
      actionContext: { requestId: randomUUID(), teamId, ...actionContext } },
  } as unknown as BuiltinToolRuntimeContext).createPage({ organizationId, projectId, spaceId, title: 'Requirements',
    body: '<p>Agencies get a team of their own.</p>', authorId: agentId, authorType: 'agent', createdBy: agentId })
  const page = await save({ purpose: TICKET_WORK_PURPOSE, ticketWorkId: randomUUID() })
  assert.ok(await prisma.knowledgePageChunk.count({ where: { pageId: page.id } }), 'found by its words')
  assert.equal(await prisma.queueJob.count({ where: { topic: 'knowledge.embed',
    payload: { path: ['pageId'], equals: page.id } } }), 0)
  await assert.rejects(save({}), /KNOWLEDGE_INFERENCE_ORIGIN_REQUIRED/)
})
