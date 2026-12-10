import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { claimRunExecution, resolveChannelOwningTeamId, runTriggerContributorsAreCurrent } from '@nessie/db'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import { registerRunRoutes } from '../../api/src/routes/runs.js'
import { runKbPageReadTool } from '../src/run/pa-tools/knowledge.js'
import { buildSpaceViewerPrincipal } from '../src/run/pa-tools/access.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage } from '../src/run/pa-tools/knowledge-page-gate.js'
import { createNestedRunAuthority } from '../src/run/execute/nested-manual-authority.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { localFixtureAdmission } from './local-human-authority.js'
import { freezeNestedRead } from './nested-resource-plan.js'

type Scope = { organizationId: string; projectId: string; teamId: string; userId: string; channelId: string }

export async function prepareNestedPages(t: TestContext, prisma: PrismaClient, scope: Scope) {
  const { organizationId, projectId, teamId, userId } = scope
  const tenant = { organizationId, projectId, teamId }
  const member = await prisma.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId } } })
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId } },
    create: { teamId, userId, role: member.role }, update: {} })
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role: member.role }, update: {} })
  const author = await prisma.user.create({ data: { displayName: 'Synthetic document author' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: author.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId, userId: author.id, role: 'member' } })
  const api = await triggerResourceApi(t, { ...scope, agentId: '' }, author.id, member.role, registerRunRoutes)
  const docs = createNativeKnowledgeProvider(prisma)
  const create = async (visibility: 'private' | 'project', marker: string) => {
    const space = await docs.createSpace({ ...tenant, visibility, createdBy: author.id, name: 'Fixture space',
      ...(visibility === 'private' ? { memberUserIds: [userId] } : {}) })
    const page = await docs.createPage({ ...tenant, spaceId: space.id, title: 'Fixture page', body: '<p>' + marker + '</p>',
      createdBy: author.id, authorId: author.id, authorType: 'user' })
    return { pageId: page.id, spaceId: space.id, marker }
  }
  const shared = await create('project', 'Shared fixture document contents')
  const restricted = await create('private', 'Restricted ordinary-page fixture')
  return { shared, restricted, api, author: author.id, scope,
    assignment: 'Read the assigned documents ' + shared.pageId + ' and ' + restricted.pageId }
}

/** Read the documents named in this assignment under its persisted execution principal. */
export async function compareNestedPage(prisma: PrismaClient, pages: Awaited<ReturnType<typeof prepareNestedPages>>,
  runId: string, entry: string) {
  const { scope, api } = pages
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    OR: [{ runId }, { payload: { path: ['runId'], equals: runId } }] } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const { actorContext, agentId, threadId } = payload
  assert.equal(actorContext.tenant.teamId, scope.teamId)
  assert.equal(actorContext.tenant.organizationId, scope.organizationId)
  const { channel } = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  const owningTeamId = await resolveChannelOwningTeamId(prisma, { organizationId: scope.organizationId, channelId: channel.id })
  assert.equal(owningTeamId, scope.teamId)
  const context = { actorContext, prisma, agentId, agentKind: agent.agentKind, channel: { ...channel, owningTeamId },
    run: { id: runId, messageId: payload.messageId, threadId, interactive: payload.interactive },
    consumedSources: createConsumedSourceSink(), realtimeTransport: { publishDocumentEphemeral: async () => undefined },
  } as unknown as BuiltinToolRuntimeContext
  const principal = buildSpaceViewerPrincipal(context)
  const human = principal.actorType === 'user'
  assert.equal(principal.actorId, human ? scope.userId : agentId)
  const target = human ? pages.restricted : pages.shared
  const observation = await freezeNestedRead(entry, ['13.01', '14.03'].includes(entry)
    ? 'read-authorized-handoff-input' : 'read-source-page', {
    team: scope.teamId, taskScope: runId, actor: principal.actorId, requester: scope.userId,
    allowTarget: target.pageId, denyTarget: pages.restricted.pageId })
  const { plan, save } = observation
  const assertAuthority = createNestedRunAuthority({ prisma, humanAuthorityAdmission: localFixtureAdmission(prisma) }, actorContext, runId)
  for (const arm of ['allow', 'deny'] as const) {
    const page = arm === 'allow' ? target : pages.restricted
    if (arm === 'deny') await prisma.knowledgeSpaceMember.delete({ where: {
      spaceId_userId: { spaceId: pages.restricted.spaceId, userId: scope.userId } } })
    const attempts = plan[arm].attempts
    const http = await api.observeRead(page.pageId)
    await save(arm + '-api.json', { attempts, principal: scope.userId, target: page.pageId, ...http,
      credentialClass: human ? 'human-session' : await api.checkAgentCredentialScope(page.pageId) })
    assert.equal(http.status, arm === 'allow' ? 200 : 403, http.body)
    assert.equal(http.body.includes(page.marker), arm === 'allow')
    const before = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { startedAt: true } })
    if (!before.startedAt) assert.equal((await claimRunExecution(prisma, runId, randomUUID())).claimed, true)
    const after = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { id: true, startedAt: true } })
    assert.ok(after.startedAt)
    const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
    assert.ok(receipt.verified && receipt.nestedLineage)
    assert.ok(await runTriggerContributorsAreCurrent(prisma, runId, payload))
    const authority = await assertAuthority()
    const tool = { ...context, toolCallId: attempts.agent }
    const gate = await openReadablePage(tool, page.pageId)
    await save(arm + '-worker-decision.json', { attempts, principal, authority: authority.status,
      target: page.pageId, gate: 'refused' in gate ? gate.refused : gate.page.id,
      run: after, alreadyStarted: Boolean(before.startedAt), lineage: receipt.nestedLineage })
    const result = await runKbPageReadTool(tool, { pageId: page.pageId })
    await save(arm + '-worker-effect.json', { attempts, target: page.pageId, principal, result })
    assert.equal('refused' in gate, arm === 'deny')
    if (arm === 'allow') assert.ok(result.outputPreview.includes(page.marker), result.outputPreview)
    else assert.equal(result.outputPreview, ACCESS_DENIED_MESSAGE)
  }
  await observation.finish()
}
