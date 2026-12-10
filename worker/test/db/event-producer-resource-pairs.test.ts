import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { revalidateMailArrivalRun } from '../../src/run/execute/mail-arrival-admission.js'
import { runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import { runGmailThreadReadTool } from '../../src/run/pa-tools/gmail-tools.js'
import { ACCESS_DENIED_MESSAGE } from '../../src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { seedCommsArrival } from './support/comms-arrival-fixture.js'
import { documentDeliveries, drainDocumentJobs, seedDocumentTrigger } from './document-trigger-fixture.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

async function queuedReader(prisma: PrismaClient, runId: string) {
  const job = await prisma.queueJob.findFirstOrThrow({ where: {
    topic: 'run.execute', payload: { path: ['runId'], equals: runId },
  } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const { channel } = await prisma.thread.findUniqueOrThrow({
    where: { id: payload.threadId }, include: { channel: true },
  })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: payload.agentId }, select: { agentKind: true } })
  const actorContext = payload.actorContext
  const humanAuthorityAdmission = localFixtureAdmission(prisma)
  const admit = createWorkerHumanAuthority({ prisma, humanAuthorityAdmission }, actorContext)
  const authority = await admit()
  assert.equal(authority.status, actorContext.actionContext.effectiveUserId ? 'allowed' : 'machine')
  const owningTeamId = await resolveChannelOwningTeamId(prisma, {
    channelId: channel.id, organizationId: channel.organizationId,
  })
  assert.equal(owningTeamId, actorContext.tenant.teamId)
  const context = { prisma, actorContext, agentId: payload.agentId, agentKind: agent.agentKind,
    channel: { ...channel, owningTeamId }, run: { id: runId, ...payload },
  } as unknown as BuiltinToolRuntimeContext
  return { context, jobId: job.id, actorContext, read: async (pageId: string) =>
    (await runKbPageReadTool(context, { pageId })).outputPreview }
}

runDatabaseTest('11.03 personal mailbox arrival reads a page as its owner until access is withdrawn', async t => {
  const f = await seedCommsArrival(t)
  const { agent, channel, trigger } = await f.createTrigger(f.owner.id)
  const scope = { agentId: agent.id, channelId: channel.id, organizationId: f.org.id,
    projectId: f.team.projectId!, teamId: f.team.id, userId: f.owner.id }
  await f.prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
  const { triggerResourceApi } = await import('../../../api/test/fixtures/trigger-resource-api.js')
  const mailMarker = randomUUID()
  const threadId = 'thread-arrival'
  let providerReads = 0
  const fetchThread = async (url: string | URL | Request) => {
    const endpoint = new URL(url instanceof Request ? url.url : url)
    assert.equal(endpoint.pathname.split('/').at(-1), threadId)
    providerReads++
    return Response.json({ id: threadId, messages: [{ id: 'arrival', threadId, internalDate: '1780000000000',
      snippet: mailMarker, payload: { mimeType: 'text/plain', headers: [
        { name: 'From', value: 'customer@example.test' }, { name: 'Subject', value: 'Printer question' },
      ], body: { data: Buffer.from(mailMarker).toString('base64url') } } }] })
  }
  const api = await triggerResourceApi(t, scope, f.colleague.id, { mailFetch: fetchThread })
  const provider = createNativeKnowledgeProvider(f.prisma)
  const author = { organizationId: scope.organizationId, projectId: scope.projectId,
    createdBy: f.colleague.id, authorId: f.colleague.id, authorType: 'user' as const }
  const space = await provider.createSpace({ ...author, visibility: 'private',
    memberUserIds: [f.owner.id], name: 'Private reference' })
  const marker = randomUUID()
  const page = await provider.createPage({ ...author, spaceId: space.id, title: 'Reference', body: marker })
  const observe = planProducerCase(['11.03', 'mail-poller', 'private-owner', 'read-mail-thread', 'read',
    'connected-mailbox'], { actor: scope.userId, agent: scope.agentId, team: scope.teamId,
    resource: f.connection.id + '/' + threadId, fixtureRevision: trigger.launchRevision }, {
    allow: 'active connection and responder grant', deny: 'connection disconnected', marker: mailMarker,
    pairedRead: { allow: { api: '200', agent: 'read' }, deny: { api: '404', agent: 'refused' } },
  })
  f.setEvents([f.mail('arrival', mailMarker)])
  await f.incremental()
  const jobs = await f.jobs()
  assert.equal(jobs.length, 1)
  await dispatchEventTriggers(f.prisma, jobs[0]!, {}, localFixtureAdmission(f.prisma))
  const delivery = await f.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
  const run = await f.prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const worker = await queuedReader(f.prisma, run.id)
  const queued = { ...run, organizationId: f.org.id }
  assert.equal(await revalidateMailArrivalRun(f.prisma, queued), 'admitted')
  assert.equal(worker.actorContext.actionContext.effectiveUserId, scope.userId)
  assert.equal(worker.actorContext.tenant.teamId, scope.teamId)
  const allowed = await api.read(page.id, marker, true)
  assert.ok((await worker.read(page.id)).includes(marker))
  const directMail = await api.readMailThread(f.connection.id, threadId)
  assert.equal(directMail.statusCode, 200, directMail.body)
  assert.ok(directMail.body.includes(mailMarker))
  const allowedRequest = directMail.headers['x-fixture-request-id']
  assert.ok(allowedRequest)
  observe('allow', 'api', { status: directMail.statusCode, requestId: allowedRequest },
    { body: directMail.body, providerReads })
  const readsBeforeTool = providerReads
  const agentMail = await runGmailThreadReadTool(worker.context, { threadId }, fetchThread)
  assert.ok(agentMail.outputPreview.includes(mailMarker))
  const lineage = { trigger: trigger.id, delivery: delivery.id, run: run.id, queue: worker.jobId,
    requestId: worker.actorContext.actionContext.requestId }
  observe('allow', 'agent', { ...lineage, tool: agentMail.toolName }, {
    body: agentMail.outputPreview, providerReads: providerReads - readsBeforeTool })
  const allowedReads = providerReads
  assert.ok(allowedReads >= 2)
  await f.prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: { spaceId: space.id, userId: scope.userId } } })
  const denied = await api.read(page.id, marker, false)
  assert.equal(await worker.read(page.id), ACCESS_DENIED_MESSAGE)
  await f.prisma.commsConnection.update({ where: { id: f.connection.id }, data: { status: 'disconnected' } })
  const deniedMail = await api.readMailThread(f.connection.id, threadId)
  assert.ok([403, 404, 409].includes(deniedMail.statusCode), deniedMail.body)
  assert.equal(deniedMail.body.includes(mailMarker), false)
  const deniedRequest = deniedMail.headers['x-fixture-request-id']
  assert.ok(deniedRequest && deniedRequest !== allowedRequest)
  observe('deny', 'api', { status: deniedMail.statusCode, requestId: deniedRequest }, { body: deniedMail.body,
    providerReads: providerReads - allowedReads })
  await assert.rejects(runGmailThreadReadTool(worker.context, { threadId }, fetchThread), error => {
    assert.ok(error instanceof Error && /gmail|connect|grant/i.test(error.message))
    observe('deny', 'agent', { ...lineage, error: error.message }, { providerReads: providerReads - allowedReads })
    return true
  })
  assert.equal(providerReads, allowedReads)
  assert.equal(await revalidateMailArrivalRun(f.prisma, queued), 'cancelled')
  t.diagnostic(JSON.stringify({ entry: '11.03', trigger: trigger.id, delivery: delivery.id, run: run.id,
    queue: worker.jobId, page: page.id, reader: scope.userId, allowed, denied, disconnected: 'cancelled',
    mailThread: threadId, mailAllow: directMail.statusCode, mailDeny: deniedMail.statusCode, allowedReads }))
})

for (const fireOn of ['save', 'publish'] as const) {
  const entry = fireOn === 'save' ? '09.01' : '09.02'
  runDatabaseTest(`${entry} document ${fireOn} reaches the change worker only from a writable space`, async t => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
    const d = await seedDocumentTrigger(prisma, s, { fireOn })
    await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
    if (fireOn === 'publish') await prisma.policyRule.create({ data: {
      organizationId: s.organizationId, scope: 'project', scopeId: s.projectId, resourceType: 'knowledge_page',
      action: 'approve', effect: 'allow', createdBy: s.editorId,
      bindings: { create: { actorType: 'user', actorId: s.editorId } },
    } })
    const { triggerResourceApi } = await import('../../../api/test/fixtures/trigger-resource-api.js')
    const api = await triggerResourceApi(t, { ...s, userId: s.editorId }, s.outsiderId, { documentWrite: true })
    const marker = randomUUID()
    const locked = await d.provider.createSpace({ ...d.scope, createdBy: s.outsiderId, visibility: 'private',
      name: 'Restricted changes' })
    const ingress = planProducerCase([entry, 'event-bus', 'team-agent', 'invoke-entry', 'admission',
      'configured-destination'], { actor: s.editorId, agent: s.agentId, team: s.teamId, resource: d.spaceId,
      deniedResource: locked.id, fixtureRevision: d.launchRevision },
    { allow: 'editor can write watched space', deny: 'private space excludes editor',
      partial: 'The HTTP actor writes a document. The subscriber admits a team-agent review.' })
    const response = await api.createPage(d.spaceId, 'Change review', marker)
    assert.equal(response.statusCode, 201, response.body)
    const pageId = response.json().data.id as string
    if (fireOn === 'publish') {
      assert.equal(await drainDocumentJobs(prisma, s, new Set()), 0)
      const published = await api.publishPage(pageId, response.json().data.latestVersion.id)
      assert.equal(published.statusCode, 200, published.body)
      ingress('allow', 'api', { status: published.statusCode }, { body: published.body })
    }
    if (fireOn === 'save') ingress('allow', 'api', { status: response.statusCode }, { body: response.body })
    await drainDocumentJobs(prisma, s, new Set())
    const deliveries = await documentDeliveries(prisma, d.documentTriggerId)
    const delivery = deliveries.find(row => row.parsed.pageId === pageId)
    assert.ok(delivery?.parsed.threadId)
    const run = await prisma.run.findFirstOrThrow({ where: { threadId: delivery.parsed.threadId } })
    ingress('allow', 'agent', { delivered: delivery.status, trigger: delivery.triggerId },
      { run: run.id, delivery: delivery.id, page: pageId })
    const worker = await queuedReader(prisma, run.id)
    assert.equal(worker.actorContext.actionContext.effectiveUserId, undefined)
    const editorRead = await api.read(pageId, marker, true)
    assert.ok((await worker.read(pageId)).includes(marker))
    const refused = await api.createPage(locked.id, 'Withheld change', marker)
    assert.ok([403, 404].includes(refused.statusCode), refused.body)
    assert.equal(await prisma.knowledgePage.count({ where: { spaceId: locked.id } }), 0)
    assert.equal((await documentDeliveries(prisma, d.documentTriggerId)).length, deliveries.length)
    if (fireOn === 'save') ingress('deny', 'api', { status: refused.statusCode }, { body: refused.body })
    const restrictedMarker = randomUUID()
    const privatePage = await d.provider.createPage({ ...d.scope, createdBy: s.outsiderId, authorId: s.outsiderId,
      spaceId: locked.id, title: 'Private reference', body: restrictedMarker })
    const restrictedRead = await api.read(privatePage.id, restrictedMarker, false)
    assert.equal(await worker.read(privatePage.id), ACCESS_DENIED_MESSAGE)
    assert.equal(await prisma.message.count({ where: { threadId: delivery.parsed.threadId,
      content: { contains: restrictedMarker } } }), 0)
    if (fireOn === 'publish') {
      assert.ok(privatePage.latestVersion)
      const denied = await api.publishPage(privatePage.id, privatePage.latestVersion.id)
      assert.ok([403, 404].includes(denied.statusCode), denied.body)
      const saved = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: privatePage.id } })
      assert.equal(saved.publishedVersionId, null)
      ingress('deny', 'api', { status: denied.statusCode }, { publishedVersionId: saved.publishedVersionId })
    }
    const after = await documentDeliveries(prisma, d.documentTriggerId)
    assert.equal(after.length, deliveries.length)
    ingress('deny', 'agent', { noNewDelivery: true },
      { before: deliveries.map(r => r.id), after: after.map(r => r.id) })
    t.diagnostic(JSON.stringify({ entry, trigger: d.documentTriggerId, delivery: delivery.id, run: run.id,
      page: pageId, queue: worker.jobId, writer: s.editorId, machineReader: worker.actorContext.actor.actorId,
      create: response.statusCode, refused: refused.statusCode, editorRead, restrictedRead }))
  })
}

runDatabaseTest('08.04 only an authorised work-thread steer reaches its ticket work run', async t => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.outsiderId } })
  const seen = new Set<string>()
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  await finishRuns(prisma, work.threadId)
  const { triggerResourceApi } = await import('../../../api/test/fixtures/trigger-resource-api.js')
  const api = await triggerResourceApi(t, { ...s, userId: s.editorId }, s.outsiderId, { ticketSteer: true })
  const count = () => prisma.run.count({ where: { threadId: work.threadId } })
  const before = await count()
  const rule = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  const observe = planProducerCase(['08.04', 'event-bus', 'team-agent', 'invoke-entry', 'admission', 'ticket-thread'],
    { actor: s.editorId, deniedActor: s.outsiderId, agent: s.agentId, team: s.teamId,
      resource: work.threadId, fixtureRevision: rule.launchRevision }, {
      allow: 'board editor', deny: 'teammate without board edit access',
      partial: 'The person steers the work. The admitted agent runs as itself.' })
  const deniedText = randomUUID()
  const denied = await api.postSteer(work.threadId, deniedText, s.outsiderId)
  assert.ok([403, 404].includes(denied.statusCode), denied.body)
  assert.equal(await prisma.message.count({ where: { threadId: work.threadId, content: deniedText } }), 0)
  await drainTicketJobs(prisma, s, seen)
  assert.equal(await count(), before)
  observe('deny', 'api', { status: denied.statusCode }, { body: denied.body })
  observe('deny', 'agent', { noWake: true }, { runsBefore: before, runsAfter: await count() })
  const marker = randomUUID()
  const allowed = await api.postSteer(work.threadId, marker)
  assert.equal(allowed.statusCode, 201, allowed.body)
  const messageId = allowed.json().data.message.id as string
  observe('allow', 'api', { status: allowed.statusCode }, { body: allowed.body })
  await drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: {
    triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${messageId}` },
  } })
  assert.equal(delivery.status, 'delivered')
  assert.equal(await count(), before + 1)
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: work.threadId }, orderBy: { createdAt: 'desc' } })
  const worker = await queuedReader(prisma, run.id)
  assert.equal(worker.actorContext.actionContext.effectiveUserId, undefined)
  assert.ok(await prisma.message.findFirst({ where: { threadId: work.threadId, role: 'system',
    content: { contains: marker } } }))
  observe('allow', 'agent', { status: delivery.status, delivery: delivery.id },
    { run: run.id, queue: worker.jobId, kickoffContains: marker, runsAfter: await count() })
  t.diagnostic(JSON.stringify({ entry: '08.04', task: task.id, messageId, delivery: delivery.id, run: run.id,
    allowed: allowed.statusCode, denied: denied.statusCode, runCounts: [before, before + 1] }))
})
