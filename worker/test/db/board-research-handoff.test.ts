import assert from 'node:assert/strict'
import { observeTicketDeliveryLocks } from './ticket-delivery-locks.js'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { resolveDeepCrmPerson } from '@nessie/runtime'
import { TICKET_WORK_STARTED_ACK_TOPIC } from '@nessie/schemas'
import { endTicketWorkForTrigger } from '@nessie/team-admin'
import { dispatchBoardResearch } from '../../src/control/board-research-dispatch.js'
import { dispatchBoardResearchHandoff } from '../../src/control/board-research-handoff.js'
import { prepareBoardResearchCrm } from '../../src/run/board-research-crm.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import { withRunExecutorFence, registerExecutorFence } from '../../src/run/execute/lifecycle.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runKbDocumentComposeTool } from '../../src/run/pa-tools/knowledge-compose.js'
import { runKbDocumentEditTool } from '../../src/run/pa-tools/knowledge-edit.js'
import { readMarkdownDocument } from '../../src/run/pa-tools/knowledge-document-io.js'
import { resolveKnowledgeAccessViewers } from '../../src/run/pa-tools/knowledge.js'
import { runBoardResearchReadyTool } from '../../src/run/pa-tools/board-research-ready.js'
import { boardResearchFixture } from './board-research-fixture.js'

const preparedCompany = async (t: Parameters<typeof boardResearchFixture>[0]) => {
  const f = await boardResearchFixture(t)
  const first = await f.company('First company')
  const second = await f.company('Second company')
  const job = { organizationId: f.organization.id, triggerId: f.trigger.id }
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  const r = await f.running()
  const provider = createNativeKnowledgeProvider(f.prisma)
  const space = await provider.createSpace({ createdBy: f.person.id, name: 'Sourced dossiers',
    organizationId: f.organization.id, projectId: f.project.id, teamId: f.team.id, visibility: 'project' })
  return { ...f, ...r, first, second, job, provider, space }
}

test('scoped dossier persists and reads its full bytes with chunks and links, skips AI enqueue, then hands off and starts exactly one next company', async t => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'nessie-board-research-dossier-'))
  const previous = { NESSIE_MODE: process.env.NESSIE_MODE,
    NESSIE_STORAGE_LOCAL_PATH: process.env.NESSIE_STORAGE_LOCAL_PATH }
  t.after(async () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await rm(storageRoot, { recursive: true, force: true, maxRetries: 0 })
  })
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_STORAGE_LOCAL_PATH = storageRoot
  assert.equal(loadConfig().storage.localPath, storageRoot)
  const f = await preparedCompany(t)
  await withRunExecutorFence(f.run.id, async () => {
    registerExecutorFence(f.run.id, f.token)
    const markdown = '# Company dossier\n\nSourced research: https://example.test/company\n\nEvidence: confirmed in the CRM readback.'
    await runKbDocumentComposeTool(f.context, { spaceId: f.space.id, taskId: f.first.id,
      title: 'Full company dossier', markdown })
    const unscoped = { ...f.context, actorContext: { ...f.actorContext, actionContext: {
      requestId: randomUUID() } } }
    await assert.rejects(runKbDocumentComposeTool(unscoped, { spaceId: f.space.id,
      title: 'Ordinary origin still required', markdown }), /KNOWLEDGE_INFERENCE_ORIGIN_REQUIRED/)
    const page = await f.prisma.knowledgePage.findFirstOrThrow({ where: { taskId: f.first.id } })
    const version = await f.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id },
      orderBy: { versionNumber: 'desc' } })
    assert.equal(version.authorType, 'agent')
    assert.equal(version.authorId, f.researcher.id)
    assert.ok(await f.prisma.taskDocumentLink.findUnique({
      where: { taskId_pageId: { taskId: f.first.id, pageId: page.id } } }))
    assert.ok(await f.prisma.knowledgePageChunk.count({ where: { versionId: version.id } }))
    assert.equal(await f.prisma.queueJob.count({ where: { topic: 'knowledge.embed',
      payload: { path: ['pageId'], equals: page.id } } }), 0)
    assert.equal(await f.prisma.projectMember.count({ where: { projectId: f.project.id, userId: f.person.id } }), 0,
      'the sponsor reads this project through current admin authority without joining it')
    await runKbDocumentEditTool(f.context, { pageId: page.id, baseVersionId: version.id,
      edits: [{ find: 'Sourced research:', replace: 'Checked sourced research:' }] })
    const edited = await f.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id },
      orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }] })
    const { disclosureViewer } = await resolveKnowledgeAccessViewers(f.context)
    const readback = await readMarkdownDocument(f.prisma, fileServiceFor(f.prisma), f.organization.id,
      page.id, { ...f.context, disclosureViewer })
    assert.equal(readback?.content, markdown.replace('Sourced research:', 'Checked sourced research:'))
    assert.equal(await f.prisma.queueJob.count({ where: { topic: 'knowledge.embed',
      payload: { path: ['pageId'], equals: page.id } } }), 0)
    const crm = await prepareBoardResearchCrm(f.prisma, {
      actorContext: f.actorContext, runId: f.run.id }, f.authority.admission)
    assert.ok(crm)
    const receipt = await crm.execute({ registryEntryId: f.tools[0]!.id, tool: 'fixture_read',
      toolCallId: randomUUID(), args: { recordId: 'fixture-company' } }, async () => ({ ok: true,
      answer: { kind: 'complete', output: 'Read company and saved dossier relation',
        structured: { recordId: 'fixture-company', documentLinkId: 'fixture-link', dossierPageId: page.id } } }))
    const ready = { ticketId: f.first.id, dossierPageId: page.id, dossierVersionId: edited.id,
      dossierDraftRevision: edited.draftRevision,
      crmReadbackEffectIds: [receipt.effectId], crmReferences: [{ readbackEffectId: receipt.effectId,
        recordId: 'fixture-company', dossierLinkId: 'fixture-link', recordUrl: 'https://crm.example.test/fixture-company' }], sourceLinks: ['https://example.test/company'],
      disposition: 'contact', reason: 'Sourced evidence is ready for coordinator review.' }
    await assert.rejects(runBoardResearchReadyTool(f.context, {
      ...ready, dossierDraftRevision: edited.draftRevision + 1,
    }), /The dossier changed/)
    const foreignActor = { ...f.context, actorContext: { ...f.actorContext,
      actor: { actorType: 'agent' as const, actorId: f.coordinator.id } } }
    await assert.rejects(runBoardResearchReadyTool(foreignActor, ready), /AUTHORITY_MISSING/)
    await assert.rejects(runKbDocumentComposeTool(foreignActor, { spaceId: f.space.id, taskId: f.first.id,
      title: 'Foreign actor cannot use dossier sponsorship', markdown }), /AUTHORITY_CHANGED/)
    await assert.rejects(runBoardResearchReadyTool(f.context, ready), /Review column/)
    await f.prisma.task.update({ where: { id: f.first.id }, data: { status: 'review' } })
    await f.prisma.taskBoardPlacement.update({ where: { taskId_boardId: { taskId: f.first.id, boardId: f.board.id } },
      data: { columnId: f.review.id } })
    await assert.rejects(runBoardResearchReadyTool(f.context, ready), /Checklist/)
    await f.prisma.taskChecklist.create({ data: { taskId: f.first.id, organizationId: f.organization.id,
      title: 'Research evidence', steps: { create: { sequence: 0, key: 'sources', title: 'Save sources and CRM/dossier evidence',
        completedAt: new Date(), result: `Dossier ${page.id} version ${edited.id}; CRM receipt ${receipt.effectId}.` } } } })
    const saved = await runBoardResearchReadyTool(f.context, ready)
    assert.equal(saved.deliveredToConversation, undefined, 'TaskEvent handoff is not a claimed chat delivery')
    const work = await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })
    assert.ok(work.researchReadyEventId)
    const event = await f.prisma.taskEvent.findUniqueOrThrow({ where: { id: work.researchReadyEventId } })
    const payload = event.payload as Prisma.JsonObject
    assert.equal(payload.dossierContentHash, createHash('sha256').update(readback!.content).digest('hex'))
    assert.deepEqual(payload.dossierTicketLink, { taskId: f.first.id, pageId: page.id })
    t.diagnostic(JSON.stringify({ boundary: 'dossier-direct-full-readback', workId: f.work.id, eventId: event.id,
      pageId: page.id, versionId: edited.id, attachmentId: edited.attachmentId,
      ticketLink: payload.dossierTicketLink, sha256: payload.dossierContentHash,
      crmReadbackEffectId: receipt.effectId }))
    await runBoardResearchReadyTool(f.context, ready)
    const handoff = { ...f.job, readyEventId: work.researchReadyEventId }
    const observed = observeTicketDeliveryLocks(f.prisma, f.trigger.id, f.receiving.id)
    await Promise.all([dispatchBoardResearchHandoff(observed, handoff, f.authority.admission),
      dispatchBoardResearchHandoff(observed, handoff, f.authority.admission)])
    assert.equal(await f.prisma.agentTicketWork.count({ where: { taskId: f.first.id, agentId: f.coordinator.id } }), 1)
    const coordinatorWork = await f.prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: f.first.id,
      agentId: f.coordinator.id } })
    assert.equal(coordinatorWork.boardResearchAuthorization, null)
    // No person started the handed-off work, so nobody is told it started.
    assert.equal(coordinatorWork.startedByUserId, null)
    assert.equal(await f.prisma.queueJob.count({ where: { topic: TICKET_WORK_STARTED_ACK_TOPIC,
      payload: { path: ['workId'], equals: coordinatorWork.id } } }), 0)
    const coordinator = { ...f.actorContext, actor: { actorId: f.coordinator.id, actorType: 'agent' as const },
      actionContext: { requestId: randomUUID(), purpose: 'ticket.work' } }
    assert.deepEqual(resolveDeepCrmPerson(coordinator, { externalOrgId: f.organization.externalOrgId!,
      externalTeamId: f.team.externalTeamId! }), { refusal: 'no_person' })
    await assert.rejects(dispatchBoardResearch(f.prisma, f.job, f.authority.admission), /settling/)
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed', finishedAt: new Date() } })
    await dispatchBoardResearch(f.prisma, f.job, f.authority.admission)
    const next = await f.prisma.agentTicketWork.findMany({ where: { agentId: f.researcher.id, status: 'active' } })
    assert.equal(next.length, 1)
    assert.equal(next[0]!.taskId, f.second.id)
    assert.equal(await f.prisma.taskEvent.count({ where: { taskId: f.first.id, eventType: 'research_ready' } }), 1)
  })
})

test('a dossier cannot widen the researcher’s private source into the project audience', async t => {
  const f = await preparedCompany(t)
  const source = await f.prisma.channel.create({ data: { organizationId: f.organization.id,
    projectId: f.project.id, teamId: f.team.id, label: 'Private research source', slug: randomUUID(),
    visibility: 'private' } })
  await f.prisma.agentBinding.create({ data: { agentId: f.researcher.id, channelId: source.id } })
  assert.equal(await f.prisma.channelMember.count({ where: { channelId: source.id, userId: f.person.id } }), 0)
  const consumedSources = createConsumedSourceSink()
  consumedSources.add({ scopeType: 'channel', scopeId: source.id })
  await withRunExecutorFence(f.run.id, async () => {
    registerExecutorFence(f.run.id, f.token)
    await assert.rejects(runKbDocumentComposeTool({ ...f.context, consumedSources }, {
      spaceId: f.space.id, taskId: f.first.id, title: 'Private-source dossier',
      markdown: '# Private source\n\nThis material belongs to the private source audience.',
    }), /BOARD_RESEARCH_AUTHORITY_CHANGED/)
    assert.equal(await f.prisma.knowledgePage.count({ where: { taskId: f.first.id } }), 0)
    assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).status, 'active')
  })
})

test('pause retains company ownership and resumes only the same original authorization after the old run settles', async t => {
  const f = await preparedCompany(t)
  await f.prisma.$transaction(async tx => {
    await tx.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: false } })
    await endTicketWorkForTrigger(tx, { triggerId: f.trigger.id })
  })
  const parked = await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })
  assert.equal(parked.status, 'parked')
  assert.deepEqual(parked.boardResearchAuthorization, f.authorization)
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: true } })
  await assert.rejects(dispatchBoardResearch(f.prisma, f.job, f.authority.admission), /settling/)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'cancelled', finishedAt: new Date() } })
  await dispatchBoardResearch(f.prisma, f.job, f.authority.admission)
  const resumed = await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })
  assert.equal(resumed.status, 'active')
  assert.equal(resumed.researchReadyEventId, null)
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 1)
})
