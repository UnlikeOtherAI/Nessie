import assert from 'node:assert/strict'
import test from 'node:test'

import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import {
  APPROVAL_ACTIONS,
  APPROVAL_EFFECT_ACTIONS,
  ApprovalContextSchema,
  ApprovalGateMetadataSchema,
  ApprovalResumeStateSchema,
} from '../approval-records.js'
import {
  DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
  DEEP_CRM_SYNC_HEALTH_REASONS,
  DeepCrmAgentToolsResponseSchema,
  DeepCrmGuideTextSchema,
  DeepCrmReadinessSchema,
  DeepCrmSyncStateSchema,
  DeepCrmToolClassSchema,
  DeepCrmToolGroupSchema,
  DeepCrmToolGroupsResponseSchema,
} from '../deepcrm.js'
import { APP_CATEGORIES } from '../apps.js'
import { IntegratedProductCategorySchema, IntegratedProductResponseSchema } from '../integrations.js'
import { McpTransportConfigSchema } from '../mcp.js'
import { RunExecuteJobPayloadSchema } from '../jobs.js'
import { SetAgentToolPolicyEntriesRequestSchema } from '../tools.js'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = '2026-09-29T10:00:00.000Z'

const actorContext = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: uuid(1) },
  tenant: { organizationId: uuid(2) },
  actionContext: { requestId: 'request-1' },
})

test('a DeepCRM group is DeepCRM\'s stable id, label and order, and nothing else', () => {
  assert.ok(DeepCrmToolGroupSchema.safeParse({ id: 'lists-views', label: 'Lists and views', order: 4 }).success)
  for (const group of [
    { id: 'Records', label: 'Records', order: 2 },
    { id: 'records', label: '', order: 2 },
    { id: 'records', label: 'Records', order: 1000 },
    { id: 'records', label: 'Records', order: 2, colour: 'red' },
  ]) assert.equal(DeepCrmToolGroupSchema.safeParse(group).success, false, JSON.stringify(group))
  assert.ok(DeepCrmToolClassSchema.safeParse({ group: null, access: 'explicit' }).success)
  assert.equal(DeepCrmToolClassSchema.safeParse({ group: null, access: 'admin' }).success, false)
})

test('a guide is capped at 32 KiB of UTF-8, counted in bytes', () => {
  const guide = { id: 'filtering', title: 'Filtering', etag: null }
  assert.ok(DeepCrmGuideTextSchema.safeParse({ ...guide, text: 'a'.repeat(DEEP_CRM_GUIDE_TEXT_MAX_BYTES) }).success)
  // Two bytes per character: half the characters already fill the cap.
  const wide = 'é'.repeat(DEEP_CRM_GUIDE_TEXT_MAX_BYTES / 2 + 1)
  assert.equal(DeepCrmGuideTextSchema.safeParse({ ...guide, text: wide }).success, false)
})

test('the sync state names who keeps the list current and how that went', () => {
  const state = {
    authority: 'comms_crm_authority',
    sync: {
      identity: {
        userId: uuid(1), subject: 'uoa-user', tokenVersion: 7,
        organizationId: 'uoa-org', teamId: 'uoa-team', capturedAt: now,
      },
      toolListEtag: 'build-7',
      lastSyncedAt: now,
      lastAttemptAt: now,
      health: 'ok',
      healthReason: null,
      healthRevision: 0,
      counts: { tools: 75, explicit: 28, groups: 8 },
      guides: [{ id: 'playbook-qualify-lead', title: 'Qualify a lead', text: 'Call mcp_crm_search.', etag: 'p1' }],
    },
  }
  assert.ok(DeepCrmSyncStateSchema.safeParse(state).success)
  assert.equal(DeepCrmSyncStateSchema.safeParse({ ...state, authority: 'nessie_projection' }).success, false)
  assert.equal(
    DeepCrmSyncStateSchema.safeParse({ ...state, sync: { ...state.sync, health: 'broken' } }).success,
    false,
  )
})

test('the agent-tools read admits no field beyond the member-safe ones', () => {
  const tool = {
    registryEntryId: uuid(10), name: 'crm_record_get', exposedName: 'mcp_crm_record_get',
    description: 'Fetch one record.', access: 'standard', enabled: true, stale: false,
  }
  const response = {
    agentId: uuid(3), agentKind: 'shared', viewerCanGrant: true, viewerCanEdit: true,
    teams: [{
      teamId: uuid(4), teamName: 'Sales', instanceId: uuid(5), lastSyncedAt: now,
      counts: { tools: 1, enabled: 1, explicit: 0 },
      groups: [{ id: 'records', label: 'Records', order: 2, counts: { tools: 1, enabled: 1 }, tools: [tool] }],
    }],
  }
  assert.ok(DeepCrmAgentToolsResponseSchema.safeParse(response).success)
  // The leak this read exists to rule out: connector config riding along.
  const leaky = structuredClone(response)
  Object.assign(leaky.teams[0]!.groups[0]!.tools[0]!, { transportConfig: { url: 'https://api.deepcrm.live/mcp' } })
  assert.equal(DeepCrmAgentToolsResponseSchema.safeParse(leaky).success, false)
  const leakyTeam = structuredClone(response)
  Object.assign(leakyTeam.teams[0]!, { credentialRef: 'DEEPCRM_MCP_APP_KEY' })
  assert.equal(DeepCrmAgentToolsResponseSchema.safeParse(leakyTeam).success, false)
})

test('the health reasons name every one the API says, including a Nessie with no DeepCRM set up', () => {
  assert.deepEqual([...DEEP_CRM_SYNC_HEALTH_REASONS].sort(), [
    'deepcrm_unreachable', 'deployment_fault', 'malformed_list', 'not_configured', 'uoa_refused',
  ])
})

test('the About tab\'s group read carries counts and DeepCRM\'s labels, and nothing else', () => {
  const team = {
    teamId: uuid(1), teamName: 'Sales', lastSyncedAt: now,
    counts: { tools: 3, explicit: 1 },
    groups: [{ id: 'records', label: 'Records', order: 2, counts: { tools: 3, explicit: 1 } }],
  }
  assert.equal(DeepCrmToolGroupsResponseSchema.safeParse({ team }).success, true)
  assert.equal(DeepCrmToolGroupsResponseSchema.safeParse({ team: null }).success, true)
  assert.equal(DeepCrmToolGroupsResponseSchema.safeParse({
    team: { ...team, groups: [{ ...team.groups[0], tools: [{ name: 'crm_record_get' }] }] },
  }).success, false, 'a tool list is the Access tab\'s, never this read\'s')
})

test('the products entry carries the crm readiness block only when given', () => {
  const crm = {
    state: 'needs_reauthorization', toolCount: 75, explicitCount: 28, groupCount: 8, lastSyncedAt: now,
    health: { state: 'needs_reauthorization', reason: 'uoa_refused', at: now },
    viewer: { canConfigure: true, role: 'admin', signedIn: true },
    crmSettingsPath: '/comms/crm-settings',
  }
  assert.ok(DeepCrmReadinessSchema.safeParse(crm).success)
  assert.equal(DeepCrmReadinessSchema.safeParse({ ...crm, state: 'broken' }).success, false)
  assert.equal(IntegratedProductResponseSchema.shape.crm.safeParse(undefined).success, true)
  assert.equal(IntegratedProductResponseSchema.shape.crm.safeParse(crm).success, true)
})

test('deepcrm.tool.continue is an approval action with an effect, and its card parses', () => {
  assert.equal(APPROVAL_ACTIONS.deepCrmToolContinue, 'deepcrm.tool.continue')
  assert.ok(APPROVAL_EFFECT_ACTIONS.includes('deepcrm.tool.continue'))
  assert.ok(ApprovalGateMetadataSchema.safeParse({
    action: 'deepcrm.tool.continue', approvalId: 'approval-1', status: 'pending', toolName: 'crm_merge_records',
  }).success)
})

test('an approval carries the DeepCRM card context and the frozen continuation beside the usual resume state', () => {
  const deepCrm = {
    kind: 'approval', message: 'Approve merging B into A?', tool: 'crm_merge_records',
    exposedName: 'mcp_crm_merge_records', requiredRole: 'admin', requesterUserId: uuid(1),
    requesterName: 'Ondrej', agentName: 'Sales Assistant', teamId: uuid(4), teamName: 'Sales',
    argumentsSummary: 'survivor_id: rec_a',
  }
  assert.ok(ApprovalContextSchema.safeParse({ deepCrm }).success)
  // Other doors keep writing their own keys.
  assert.ok(ApprovalContextSchema.safeParse({ pageId: uuid(7), versionId: uuid(8) }).success)
  assert.equal(ApprovalContextSchema.safeParse({ deepCrm: { ...deepCrm, kind: 'maybe' } }).success, false)

  const resume = {
    actorContext, args: { survivor_id: 'rec_a' }, interactive: true, messageId: 'message-1',
    deepCrm: {
      instanceId: uuid(5), registryEntryId: uuid(10), descriptorFingerprint: 'sha256:abc',
      tool: 'crm_merge_records', exposedName: 'mcp_crm_merge_records', args: { survivor_id: 'rec_a' },
      requestKey: 'approval', requestedSchema: { type: 'object' }, requestState: 'sealed',
      externalOrgId: 'uoa-org', externalTeamId: 'uoa-team',
    },
  }
  assert.ok(ApprovalResumeStateSchema.safeParse(resume).success)
  const toolInvoke = { actorContext, args: resume.args, interactive: true, messageId: 'message-1' }
  assert.ok(ApprovalResumeStateSchema.safeParse(toolInvoke).success, 'a tool.invoke resume state still parses')
  assert.equal(ApprovalResumeStateSchema.safeParse({ ...resume, extra: true }).success, false)
})

test('an approval continuation carries the approver\'s identity, the prepared call and the decision', () => {
  const withApprover = AuthorizedActionContextSchema.safeParse({
    ...actorContext,
    approval: {
      approvalId: uuid(9), approvalProof: 'proof', approverId: uuid(1),
      approverIdentity: { subject: 'uoa-admin', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 4 },
    },
  })
  assert.ok(withApprover.success)
  assert.equal(withApprover.data.approval?.approverIdentity?.subject, 'uoa-admin')

  const payload = RunExecuteJobPayloadSchema.parse({
    actorContext, agentId: uuid(3), messageId: 'message-1', runId: uuid(11), taskId: uuid(12), threadId: uuid(13),
    preparedToolCalls: [{
      toolCallId: `approval:${uuid(9)}`, toolName: 'mcp_crm_merge_records', arguments: { survivor_id: 'rec_a' },
    }],
    deepCrmContinuation: { approvalId: uuid(9), decision: 'rejected', note: 'Wrong survivor' },
  })
  assert.equal(payload.preparedToolCalls?.[0]?.toolCallId, `approval:${uuid(9)}`)
  assert.equal(payload.deepCrmContinuation?.decision, 'rejected')
  assert.equal(RunExecuteJobPayloadSchema.safeParse({ ...payload, preparedToolCalls: [] }).success, false)
})

test('a batch policy write names 1 to 100 distinct rows', () => {
  const entry = (n: number, enabled = true) => ({ toolRegistryEntryId: uuid(n), enabled })
  assert.ok(SetAgentToolPolicyEntriesRequestSchema.safeParse({ entries: [entry(1), entry(2, false)] }).success)
  assert.equal(SetAgentToolPolicyEntriesRequestSchema.safeParse({ entries: [] }).success, false)
  const tooMany = Array.from({ length: 101 }, (_, n) => entry(n))
  assert.equal(SetAgentToolPolicyEntriesRequestSchema.safeParse({ entries: tooMany }).success, false)
  const duplicate = SetAgentToolPolicyEntriesRequestSchema.safeParse({ entries: [entry(1), entry(1, false)] })
  assert.equal(duplicate.success, false)
  assert.deepEqual(duplicate.error?.issues[0]?.path, ['entries', 1, 'toolRegistryEntryId'])
})

test('the stateless opt-in is an HTTP transport field, absent unless set', () => {
  const url = 'https://api.deepcrm.live/mcp'
  assert.deepEqual(McpTransportConfigSchema.parse({ transport: 'http', url, statelessMcp: true }), {
    transport: 'http', url, statelessMcp: true,
  })
  assert.equal('statelessMcp' in McpTransportConfigSchema.parse({ transport: 'http', url }), false)
  assert.equal(McpTransportConfigSchema.safeParse({ transport: 'http', url, statelessMcp: 'yes' }).success, false)
  // The legacy SSE transport never speaks the stateless protocol.
  assert.equal('statelessMcp' in McpTransportConfigSchema.parse({ transport: 'sse', url, statelessMcp: true }), false)
})

test('DeepCRM\'s product category is the App Store\'s CRM & Sales shelf', () => {
  assert.ok(IntegratedProductCategorySchema.safeParse('crm_sales').success)
  assert.ok((APP_CATEGORIES as readonly string[]).includes('crm_sales'))
})
