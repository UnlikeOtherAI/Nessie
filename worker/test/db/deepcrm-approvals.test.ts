import assert from 'node:assert/strict'

import { McpTransportError } from '@nessie/mcp-client'
import { deepCrmArgumentsSha256 } from '@nessie/runtime'
import { ApprovalContextSchema, ApprovalResumeStateSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { deepCrmContinuationToolCallId, loadDeepCrmContinuation } from '../../src/run/deepcrm-continuation.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { suspendRunForApproval } from '../../src/run/execute/approval-suspend.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import {
  approvalAsked,
  claimAsMainLoop,
  completed,
  deepCrmToolsetFor,
  grantExplicitTools,
  personContext,
  seedDeepCrmTeam,
  signedInAs,
  type DeepCrmSeed,
} from './deepcrm-fixture.js'
import { runDatabaseTest } from './support.js'
import { readPublicationTeamAudience } from '../../src/run/pa-tools/publication-audience.js'
import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot } from '@nessie/team-admin'

/**
 * Wave 2B verification cases 25 and 26
 * (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md): DeepCRM's
 * `input_required` becomes a `deepcrm.tool.continue` request that parks the
 * run, and the continuation run re-issues the frozen call once, before any
 * model turn, signed as the person who decided.
 */

const MINUTE = 60_000

const withSeed = async (body: (seed: DeepCrmSeed) => Promise<void>) => {
  const seed = await seedDeepCrmTeam()
  try {
    await grantExplicitTools(seed)
    await body(seed)
  } finally {
    await seed.cleanup()
  }
}

runDatabaseTest('DeepCRM audience uses canonical roles and distinguishes inactive from unavailable membership', async () => {
  await withSeed(async seed => {
    const actor = await seed.authority.prepare(personContext(seed))
    const context = { prisma: seed.prisma, actorContext: actor, uoaAssuranceResolver: seed.authority.resolver }
    seed.authority.setRole(seed.adminId, null)
    const readers = await readPublicationTeamAudience(context, seed.organizationId, seed.teamId)
    assert.equal(readers.some(reader => reader.userId === seed.adminId), false)
    assert.equal(readers.find(reader => reader.userId === seed.ownerId)?.role, 'owner')
    seed.authority.setRole(seed.adminId, undefined)
    await assert.rejects(readPublicationTeamAudience(context, seed.organizationId, seed.teamId),
      error => error instanceof Error && 'authorityStatus' in error && error.authorityStatus === 'unavailable')
    seed.authority.setRole(seed.adminId, 'future-role')
    await assert.rejects(readPublicationTeamAudience(context, seed.organizationId, seed.teamId),
      error => error instanceof Error && 'authorityStatus' in error && error.authorityStatus === 'unavailable')
    seed.authority.setRole(seed.adminId, 'admin')
    seed.authority.setRole(seed.personId, null)
    await assert.rejects(readPublicationTeamAudience(context, seed.organizationId, seed.teamId),
      error => error instanceof Error && 'authorityStatus' in error && error.authorityStatus === 'denied')
  })
})

runDatabaseTest('approval audience receipt consumes original custody under the delivery transaction without HTTP', async () => {
  await withSeed(async seed => {
    const actor = await seed.authority.prepare(personContext(seed))
    const receipt = await prepareTeamMembershipSnapshot(seed.prisma, actor, seed.authority.resolver)
    const scope = { organizationId: seed.organizationId, teamId: seed.teamId }
    const requests = seed.authority.requestCount()
    const readers = await seed.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx, receipt, scope))
    assert.equal(readers.length, 3)
    await assert.rejects(seed.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx, receipt,
      { ...scope, teamId: 'another-team' })), error => error instanceof Error && 'status' in error && error.status === 'denied')
    await assert.rejects(seed.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx,
      {} as typeof receipt, scope)), error => error instanceof Error && 'status' in error && error.status === 'denied')
    await seed.prisma.uoaAssuranceCredential.update({
      where: { id: signedInAs(seed, seed.personId).assuranceCredentialId }, data: { revokedAt: new Date() },
    })
    await assert.rejects(seed.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx, receipt, scope)), error => error instanceof Error && 'status' in error && error.status === 'denied')
    assert.equal(seed.authority.requestCount(), requests)
    assert.equal(await seed.prisma.organizationMember.count({ where: { organizationId: seed.organizationId } }), 0)
    assert.equal(await seed.prisma.teamMember.count({ where: { teamId: seed.teamId } }), 0)
  })
})

/** Ask for the delete as the person and park on DeepCRM's approval; returns the request id. */
const parkOnApproval = async (
  seed: DeepCrmSeed,
  toolCallId = 'call-delete',
  key: 'approval' | 'confirm' = 'approval',
  requiredRole?: 'owner' | 'admin',
) => {
  const tool = key === 'approval' ? 'mcp_crm_record_delete' : 'mcp_crm_attribute_archive'
  const { toolset, sent } = await deepCrmToolsetFor(seed, {
    actorContext: personContext(seed), answers: [approvalAsked(key, 'sealed-1', requiredRole)],
  })
  await claimAsMainLoop(seed, toolCallId)
  const result = await toolset.dispatch(tool, { id: 'rec_1' }, toolCallId)
  assert.equal(sent.length, 1, result.output)
  assert.ok(result.pendingApproval, 'the run parks on the request')
  return { result, approvalId: result.pendingApproval.approvalId }
}

/** What the API's resolve does, for the continuation to find: the decision, the presser and a continuation run. */
const decide = async (
  seed: DeepCrmSeed,
  approvalId: string,
  input: { status: 'approved' | 'rejected'; note?: string; by: string },
) => {
  // The row's note gains the effect's outcome after the resume; the continuation reads the payload's.
  const approval = await seed.prisma.approvalRequest.update({
    where: { id: approvalId },
    data: {
      status: input.status, resolverId: input.by, resolvedAt: new Date(),
      resolutionNote: `${input.note ?? ''} · effect: resumed`,
    },
  })
  const continuation = await seed.prisma.run.create({
    data: { agentId: seed.agentId, status: 'running', threadId: seed.threadId, continuationOfRunId: seed.runId },
  })
  const actorContext = personContext(seed, {
    approval: {
      approvalId, approvalProof: approval.continuationToken, approverId: input.by,
      approverIdentity: signedInAs(seed, input.by),
    },
  }) as AuthorizedActionContext
  return {
    runId: continuation.id,
    actorContext,
    continuation: {
      approvalId, proof: approval.continuationToken, approverId: input.by,
      // The presser's own session may be active in another team: the call is signed for the card's.
      approverIdentity: { ...signedInAs(seed, input.by), teamId: 'uoa-team-elsewhere' },
      decision: input.status, note: input.note ?? null,
    },
  }
}

runDatabaseTest('an approval DeepCRM asks for is a parked request with the shapes the card and the resume read', async () => {
  await withSeed(async (seed) => {
    const { result, approvalId } = await parkOnApproval(seed)
    assert.equal(result.success, false)
    assert.equal(result.output, 'DeepCRM needs an approval for crm_record_delete: "Approve crm_record_delete? '
      + 'Requires an admin.". It was posted in this conversation for a team admin; this run is paused until they '
      + 'decide (up to 23 hours). Do not call the tool again for the same change.')
    const row = await seed.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(row.action, 'deepcrm.tool.continue')
    assert.equal(row.toolName, 'crm_record_delete')
    assert.equal(row.toolCallId, 'call-delete')
    assert.equal(row.argsHash, deepCrmArgumentsSha256({ id: 'rec_1' }))
    assert.equal(row.requesterId, seed.agentId)
    assert.equal(row.runId, seed.runId)
    assert.equal(row.teamId, seed.teamId)
    assert.equal(row.channelId, seed.channelId)
    assert.equal(row.requiredApproverUserId, null)
    assert.equal(row.requiredApproverRole, null)
    const expiresIn = row.expiresAt.getTime() - row.createdAt.getTime()
    assert.ok(Math.abs(expiresIn - 23 * 60 * MINUTE) < MINUTE, 'inside DeepCRM\'s own 24 h')

    const context = ApprovalContextSchema.parse(row.context).deepCrm
    assert.deepEqual(context, {
      kind: 'approval', message: 'Approve crm_record_delete? Requires an admin.', tool: 'crm_record_delete',
      exposedName: 'mcp_crm_record_delete', requiredRole: 'admin', requesterUserId: seed.personId,
      requesterName: null, agentName: 'Sales Assistant', teamId: seed.teamId, teamName: null,
      argumentsSummary: context?.argumentsSummary,
    })
    const resume = ApprovalResumeStateSchema.parse(row.resumeState)
    assert.equal(resume.deepCrm?.requestState, 'sealed-1')
    assert.equal(resume.deepCrm?.requestKey, 'approval')
    assert.deepEqual(resume.deepCrm?.args, { id: 'rec_1' })
    assert.equal(resume.deepCrm?.externalTeamId, seed.uoa.teamId)
    assert.equal(resume.actorContext.actor.actorId, seed.personId)
    const loaded = await loadDeepCrmContinuation(seed.prisma, { organizationId: seed.organizationId,
      continuation: { approvalId, proof: 'display-read-only', approverId: seed.adminId,
        approverIdentity: null, decision: 'approved', note: null },
      readPeople: async userIds => {
        assert.deepEqual([...userIds].sort(), [seed.personId, seed.adminId].sort())
        return new Map([[seed.personId, 'Current requester'], [seed.adminId, 'Current approver']])
      } })
    assert.equal(loaded?.context.requesterName, 'Current requester')
    assert.equal(loaded?.context.teamName, null)
    assert.equal(loaded?.approver.name, 'Current approver')

    // Told: the team's admins and owners other than the person; an admin who
    // cannot read the room gets the card in their own assistant conversation.
    const alerts = await seed.prisma.userAlert.findMany({ where: { approvalRequestId: approvalId } })
    assert.deepEqual(alerts.map((alert) => alert.userId).sort(), [seed.adminId, seed.ownerId].sort())
    const copy = await seed.prisma.message.findFirst({ where: { threadId: seed.adminPaThreadId } })
    assert.equal((copy?.metadata as { approvalGate?: { action?: string } } | null)?.approvalGate?.action,
      'deepcrm.tool.continue')

    // A redelivered job asks DeepCRM again and finds the same request, echoing the newest state.
    const again = await deepCrmToolsetFor(seed, {
      actorContext: personContext(seed), answers: [approvalAsked('approval', 'sealed-2')],
    })
    const redelivered = await again.toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' }, 'call-delete')
    assert.equal(redelivered.pendingApproval?.approvalId, approvalId)
    const refreshed = await seed.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(ApprovalResumeStateSchema.parse(refreshed.resumeState).deepCrm?.requestState, 'sealed-2')
    assert.equal(await seed.prisma.message.count({ where: { threadId: seed.adminPaThreadId,
      metadata: { path: ['approvalGate', 'approvalId'], equals: approvalId } } }), 1)
  })
})

runDatabaseTest('the role DeepCRM names is the card\'s, and the run parks on a card the admin draws as DeepCRM\'s', async () => {
  await withSeed(async (seed) => {
    const { result, approvalId } = await parkOnApproval(seed, 'call-delete', 'approval', 'owner')
    const row = await seed.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(ApprovalContextSchema.parse(row.context).deepCrm?.requiredRole, 'owner',
      'DeepCRM\'s `live.deepcrm/required_role` decides the card\'s role')
    assert.equal(row.requiredApproverRole, null, 'never the organisation-role gate: DeepCRM roles are team roles')

    // The suspension the run then makes, through the real writer.
    const published: Array<{ event: string; data: Record<string, unknown> }> = []
    const deps = {
      prisma: seed.prisma,
      realtimeTransport: {
        publishSse: async () => undefined,
        publishWs: async (_scopes: unknown, input: { event: string; data: Record<string, unknown> }) => {
          published.push(input)
        },
      },
    } as unknown as ExecutionDependencies
    const context = {
      agent: { agentKind: 'shared', effort: 'medium', executionMode: 'inference', id: seed.agentId, model: null,
        name: 'Sales Assistant', parentAgentId: null, provider: null, systemPrompt: null },
      boundAgentIds: [],
      channel: { id: seed.channelId, organizationId: seed.organizationId, projectId: seed.projectId,
        systemChannelType: null, teamId: seed.teamId, visibility: 'private' },
      consumedSources: createConsumedSourceSink(),
      run: { createdAt: new Date(), id: seed.runId, replyPlacement: null, threadId: seed.threadId },
      task: { id: seed.taskId },
    } as unknown as RunContext
    await suspendRunForApproval(deps, { actorContext: personContext(seed) } as never, context, {
      approvalId,
      checkpointId: 'checkpoint-1',
      invocations: [],
      notice: result.pendingApproval!.notice,
      responseText: '',
      toolName: 'crm_record_delete',
    })
    const card = await seed.prisma.message.findFirst({
      where: { threadId: seed.threadId, role: 'assistant' }, orderBy: { createdAt: 'desc' },
    })
    assert.deepEqual((card?.metadata as { approvalGate?: unknown } | null)?.approvalGate, {
      action: 'deepcrm.tool.continue',
      notice: result.pendingApproval!.notice,
      approvalId,
      checkpointId: 'checkpoint-1',
      runId: seed.runId,
      status: 'pending',
      toolName: 'crm_record_delete',
    }, 'the shape admin/test/deep-crm-approval-gate.test.tsx draws as the DeepCRM card')
    assert.equal(published.find((frame) => frame.event === 'approval.needed')?.data.action, 'deepcrm.tool.continue')
  })
})

runDatabaseTest('a confirmation is pinned to the person for fourteen minutes; a sub-agent opens nothing', async () => {
  await withSeed(async (seed) => {
    const { result, approvalId } = await parkOnApproval(seed, 'call-archive', 'confirm')
    assert.match(result.output,
      /^DeepCRM needs the person you act for to confirm crm_attribute_archive: "Archive the "tier"/)
    const row = await seed.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(row.requiredApproverUserId, seed.personId)
    assert.ok(Math.abs(row.expiresAt.getTime() - row.createdAt.getTime() - 14 * MINUTE) < MINUTE)
    assert.equal(ApprovalContextSchema.parse(row.context).deepCrm?.requiredRole, null)

    const nested = await deepCrmToolsetFor(seed, {
      actorContext: personContext(seed), answers: [approvalAsked('approval')],
    })
    const subAgent = await nested.toolset.dispatch('mcp_crm_record_delete', { id: 'rec_2' }, 'sub-agent-call')
    assert.equal(subAgent.pendingApproval, undefined)
    assert.match(subAgent.output, /a sub-agent cannot wait for that/)
    assert.equal(await seed.prisma.approvalRequest.count({ where: { toolCallId: 'sub-agent-call' } }), 0)
  })
})

runDatabaseTest('an approved continuation runs the frozen call once, signed as the approver', async () => {
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed)
    const decided = await decide(seed, approvalId, { status: 'approved', note: 'Checked with Jana', by: seed.adminId })
    const { toolset, signer, sent } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation,
      answers: [completed({ deleted: true })],
    })
    const callId = deepCrmContinuationToolCallId(approvalId)
    assert.match(callId, /^approval_[0-9a-f_]+$/)
    const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' }, callId)
    assert.equal(result.success, true)
    assert.deepEqual(JSON.parse(result.output), { deleted: true })
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0]?.args, { id: 'rec_1' })
    assert.deepEqual(sent[0]?.continuation, {
      inputResponses: { approval: { action: 'accept', content: { approved: true, note: 'Checked with Jana' } } },
      requestState: 'sealed-1',
    })
    assert.deepEqual(signer.calls[0]?.call, {
      identity: { subject: signedInAs(seed, seed.adminId).subject, tokenVersion: 3 },
      team: { externalOrgId: seed.uoa.organizationId, externalTeamId: seed.uoa.teamId },
      audience: 'https://api.deepcrm.live/mcp',
      tool: 'crm_record_delete',
      args: { id: 'rec_1' },
      requestId: `req-${seed.runId}:approval:${approvalId}`,
      provenance: { agentId: seed.agentId, runId: decided.runId, toolCallId: `approval:${approvalId}` },
    })

    // The proof is consumed once: a redelivered continuation re-issues nothing.
    const replay = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation, answers: [],
    })
    const second = await replay.toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' }, callId)
    assert.equal(second.output, 'This approval was already used.')
    assert.equal(replay.sent.length, 0)
  })
})

runDatabaseTest('a rejection is sent to DeepCRM; a declined confirmation sends nothing', async () => {
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed)
    const decided = await decide(seed, approvalId, { status: 'rejected', note: 'Not this one.', by: seed.adminId })
    const rejectedAnswer = {
      isError: true, content: [{ type: 'text', text: 'POLICY_DENIED: approval rejected' }],
      structuredContent: { code: 'POLICY_DENIED', message: 'Denied', detail: 'approval rejected', next: 'fatal' },
    }
    const { toolset, sent } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation,
      answers: [rejectedAnswer],
    })
    const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' },
      deepCrmContinuationToolCallId(approvalId))
    assert.deepEqual(sent[0]?.continuation?.inputResponses, {
      approval: { action: 'accept', content: { approved: false, note: 'Not this one.' } },
    })
    assert.equal(result.output.split('\n').at(-1), 'Rejected by the approver: Not this one.')
  })
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed, 'call-archive', 'confirm')
    const decided = await decide(seed, approvalId, { status: 'rejected', by: seed.personId })
    const { toolset, sent } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation, answers: [],
    })
    const result = await toolset.dispatch('mcp_crm_attribute_archive', { id: 'rec_1' },
      deepCrmContinuationToolCallId(approvalId))
    assert.equal(result.output, 'The approver declined: Archive the "tier" attribute?.')
    assert.equal(sent.length, 0)
  })
})

runDatabaseTest('a tool that changed before the decision expires the approval with tool_changed; nothing is sent', async () => {
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed)
    const decided = await decide(seed, approvalId, { status: 'approved', by: seed.adminId })
    await seed.prisma.toolRegistryEntry.updateMany({
      where: { mcpInstanceId: seed.instanceId, label: 'crm_record_delete' },
      data: { description: 'DeepCRM redeployed with a new description.' },
    })
    const { toolset, sent } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation, answers: [],
    })
    const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' },
      deepCrmContinuationToolCallId(approvalId))
    assert.equal(result.output, 'DeepCRM no longer offers this tool as it was; the approval could not be used.')
    assert.equal(sent.length, 0)
    const row = await seed.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(row.status, 'expired')
    assert.equal(row.resolutionNote, 'tool_changed')
  })
})

runDatabaseTest('a second input_required is a fresh request; an unreachable DeepCRM keeps the decision standing', async () => {
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed)
    const decided = await decide(seed, approvalId, { status: 'approved', by: seed.adminId })
    const callId = deepCrmContinuationToolCallId(approvalId)
    await claimAsMainLoop(seed, callId, decided.runId)
    const { toolset } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation,
      answers: [approvalAsked('approval', 'sealed-3')],
    })
    const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' }, callId)
    assert.ok(result.pendingApproval)
    assert.notEqual(result.pendingApproval.approvalId, approvalId)
    assert.match(result.output, /^The earlier approval did not apply to this change; DeepCRM asked again\. /)
    const fresh = await seed.prisma.approvalRequest.findUniqueOrThrow({
      where: { id: result.pendingApproval.approvalId },
    })
    assert.equal(fresh.runId, decided.runId)
  })
  await withSeed(async (seed) => {
    const { approvalId } = await parkOnApproval(seed)
    const decided = await decide(seed, approvalId, { status: 'approved', by: seed.adminId })
    const { toolset, sent } = await deepCrmToolsetFor(seed, {
      actorContext: decided.actorContext, runId: decided.runId, continuation: decided.continuation,
      answers: [new McpTransportError('fetch failed: ECONNRESET')],
    })
    const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' },
      deepCrmContinuationToolCallId(approvalId))
    assert.equal(sent.length, 1)
    assert.match(result.output,
      /^DeepCRM did not answer; the approval by the approver stands for 2[34] hours — ask again/)
  })
})
