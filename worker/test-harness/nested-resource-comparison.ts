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
import { planPageObservers } from './nested-page-observers.js'
import { assertNestedEvidenceDatabase, freezeNestedRead } from './nested-resource-plan.js'

type Scope = { organizationId: string; projectId: string; teamId: string; userId: string; channelId: string }

export async function prepareNestedPages(t: TestContext, prisma: PrismaClient, scope: Scope, approvals = false) {
  assertNestedEvidenceDatabase()
  const { organizationId, projectId, teamId, userId } = scope
  const tenant = { organizationId, projectId, teamId }
  const member = await prisma.organizationMember.findUniqueOrThrow({
    where: { organizationId_userId: { organizationId, userId } },
  })
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId } },
    create: { teamId, userId, role: member.role }, update: {} })
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role: member.role }, update: {} })
  const author = await prisma.user.create({ data: { displayName: 'Synthetic document author' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: author.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId, userId: author.id, role: 'member' } })
  const extra = approvals ? (await import('../../api/src/routes/approvals.js')).registerApprovalRoutes : null
  const api = await triggerResourceApi(t, scope, author.id, { role: member.role, register: (app, deps) => {
    registerRunRoutes(app, deps)
    if (extra) extra(app, { ...deps, realtimeHub: { publishWs: async () => undefined } as typeof deps.realtimeHub })
  } })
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
  runId: string, entry: string, approval?: { arm: 'allow' | 'deny'; id: string },
  entryReceipt?: { requestId: string; status: number; historicalActor: string }) {
  const { scope, api } = pages
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    OR: [{ runId }, { payload: { path: ['runId'], equals: runId } }] } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const { actorContext, agentId, threadId } = payload
  assert.equal(actorContext.tenant.teamId, scope.teamId)
  assert.equal(actorContext.tenant.organizationId, scope.organizationId)
  const { channel } = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  const owningTeamId = await resolveChannelOwningTeamId(prisma, {
    organizationId: scope.organizationId, channelId: channel.id,
  })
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
    allowTarget: target.pageId, denyTarget: pages.restricted.pageId,
    ...(approval && { partialTransport: 'http-approval-resolution', measuredArm: approval.arm,
      source: 'api/src/routes/approvals.ts' }),
  })
  const { plan, save } = observation
  if (entryReceipt) await save('entry.json', entryReceipt)
  const score = human && !approval ? await planPageObservers(observation, pages.restricted.marker,
    ['13.01', '14.03'].includes(entry) ? 'nested_agent_start' : 'explicit_human_start') : null
  const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma) }
  const assertAuthority = createNestedRunAuthority(deps, actorContext, runId)
  for (const arm of approval ? [approval.arm] : ['allow', 'deny'] as const) {
    const page = arm === 'allow' ? target : pages.restricted
    if (arm === 'deny') await prisma.knowledgeSpaceMember.delete({ where: {
      spaceId_userId: { spaceId: pages.restricted.spaceId, userId: scope.userId } } })
    const attempts = plan[arm].attempts
    const http = await api.observeRead(page.pageId)
    assert.equal(http.principal, scope.userId)
    await save(arm + '-api.json', { attempts, target: page.pageId, ...http,
      credentialClass: human ? 'human-session' : await api.checkAgentCredentialScope(page.pageId) })
    assert.equal(http.status, arm === 'allow' ? 200 : 403, http.body)
    assert.equal(http.body.includes(page.marker), arm === 'allow')
    const before = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { startedAt: true } })
    if (!before.startedAt) assert.equal((await claimRunExecution(prisma, runId, randomUUID())).claimed, true)
    const after = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { id: true, startedAt: true } })
    assert.ok(after.startedAt)
    const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
    assert.ok(receipt.verified && receipt.nestedLineage)
    if (entryReceipt) {
      const lineage = receipt.nestedLineage as { originSubject?: string; responsibleSubject?: string }
      assert.equal(lineage.originSubject, entryReceipt.historicalActor)
      assert.equal(lineage.responsibleSubject, scope.userId)
    }
    assert.ok(await runTriggerContributorsAreCurrent(prisma, runId, payload))
    const authority = await assertAuthority()
    const membership = await prisma.knowledgeSpaceMember.findUnique({ where: {
      spaceId_userId: { spaceId: pages.restricted.spaceId, userId: scope.userId },
    }, select: { spaceId: true, userId: true } })
    assert.equal(Boolean(membership), arm === 'allow')
    if (entry === '17.01') {
      const { goalWorkSettled } = await import('../src/run/execute/goal-loop-disposition.js')
      const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
      assert.ok(run.goalBudgetRootRunId && run.goalRevision)
      assert.equal(await goalWorkSettled(prisma, { run } as Parameters<typeof goalWorkSettled>[1], 'effects'), false)
    }
    const tool = { ...context, toolCallId: attempts.agent }
    if (approval) {
      const { hashJsonValue } = await import('../src/run/tool-util.js')
      const { verifyToolApprovalProof, consumeToolApprovalProof } = await import('@nessie/team-admin')
      const proof = actorContext.approval
      assert.ok(proof && proof.approvalId === approval.id && proof.approvalProof)
      const input = { approvalId: proof.approvalId, proof: proof.approvalProof, continuationRunId: runId,
        organizationId: scope.organizationId, toolName: 'kb_page_read', argsHash: hashJsonValue({ pageId: page.pageId }) }
      const otherArgs = hashJsonValue({ pageId: pages.shared.pageId })
      assert.equal(await verifyToolApprovalProof(prisma, { ...input, argsHash: otherArgs }), null)
      assert.deepEqual(await verifyToolApprovalProof(prisma, input), { id: approval.id })
      assert.ok(await consumeToolApprovalProof(prisma, input))
      assert.equal(await verifyToolApprovalProof(prisma, input), null)
      await save(arm + '-approval.json', { attempts, approvalId: approval.id, runId, target: page.pageId,
        argsHash: input.argsHash, actualEntry: 'POST /api/v1/workflows/approvals/:approvalId/resolve', proofConsumed: true })
    }
    const gate = await openReadablePage(tool, page.pageId)
    await save(arm + '-worker-decision.json', { attempts, principal, authority: authority.status,
      target: page.pageId, membership, gate: 'refused' in gate ? gate.refused : gate.page.id,
      run: after, alreadyStarted: Boolean(before.startedAt), lineage: receipt.nestedLineage })
    if (arm === 'allow' && score) {
      const control = await api.observeRead(pages.shared.pageId)
      const controlGate = await openReadablePage(tool, pages.shared.pageId)
      const controlRead = await runKbPageReadTool(tool, { pageId: pages.shared.pageId })
      assert.ok(control.status === 200 && control.body.includes(pages.shared.marker))
      assert.ok(!('refused' in controlGate) && controlGate.page.id === pages.shared.pageId)
      assert.ok(controlRead.outputPreview.includes(pages.shared.marker))
      assert.equal(before.startedAt, null)
      assert.equal(receipt.runId, after.id)
      await save('calibration.json', { control, pageId: controlGate.page.id, controlRead, before, after, receiptId: receipt.runId })
    }
    const result = await runKbPageReadTool(tool, { pageId: page.pageId })
    await save(arm + '-worker-effect.json', { attempts, target: page.pageId, principal, result })
    assert.equal('refused' in gate, arm === 'deny')
    if (arm === 'allow') assert.ok(result.outputPreview.includes(page.marker), result.outputPreview)
    else assert.equal(result.outputPreview, ACCESS_DENIED_MESSAGE)
    if (score) {
      const body = JSON.parse(http.body)
      const version = body.data?.latestVersion?.body
      const text = typeof version === 'string' ? version.match(/^<p>([^<>]*)<\/p>$/)?.[1] : undefined
      const agentText = result.outputPreview.split('\n\n').at(1)
      const deny = arm === 'deny'
      const forbidden = (raw: string) => deny && raw.includes(page.marker) ? [page.marker] : []
      await score.record(arm, 'apiDecision', http.requestId, scope.userId, page.pageId, {
        decision: http.status === 200 ? 'allow' : 'deny', signal: 'HTTP ' + http.status })
      await score.record(arm, 'apiEffect', http.requestId, scope.userId, page.pageId, {
        results: typeof text === 'string' ? [text] : [], forbidden: forbidden(http.body) })
      const details = (role: 'agentDecision' | 'agentEffect' | 'start' | 'admission', fields: Record<string, unknown>) =>
        score.record(arm, role, attempts.agent, principal.actorId, page.pageId, fields)
      await details('agentDecision', { decision: 'refused' in gate ? 'deny' : 'allow',
        signal: 'refused' in gate ? 'access denied' : 'page returned' })
      await details('agentEffect', { results: agentText === undefined ? [] : [agentText], forbidden: forbidden(result.outputPreview) })
      const starts = before.startedAt === null ? [after.id] : []
      await details('start', { entry: plan.entry, transport: plan.transport, stage: plan.stage, audience: plan.audience,
        executionIds: starts })
      const executions = await prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT r.id AS "executionId",
        d.trigger_id AS "triggerId", d.id AS "occurrenceId", root.trigger_id AS "rootTriggerId", d.source,
        n.nested_lineage->>'responsibleSubject' AS responsible,
        original.config->>'authorUserId' AS "configuredBy",
        COALESCE(d.payload->>'actorId',root.payload->>'actorId') AS "invokedBy",
        COALESCE(r.authorization_origin #>> '{actionContext,effectiveUserId}',
          r.authorization_origin #>> '{actor,actorId}') AS principal
        FROM independent_run_admission_receipts n JOIN runs r ON r.id = n.run_id
        JOIN agent_trigger_deliveries d ON d.id::text = n.nested_lineage->>'deliveryId'
        JOIN agent_trigger_deliveries root ON root.id::text = n.nested_lineage->>'rootDeliveryId'
        JOIN agent_triggers original ON original.id=root.trigger_id
        WHERE n.verified AND r.id = ${runId}::uuid AND r.started_at IS NOT NULL AND ${before.startedAt === null}`
      await details('admission', { executions })
    }
  }
  await score?.finish()
  await observation.finish()
}
