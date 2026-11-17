import assert from 'node:assert/strict'
import test from 'node:test'

import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { hashJsonValue } from '../tool-util.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { authorizeToolExecution } from './tool-authorization.js'
import { autoReviewRule } from './tool-authorization.assertions.js'
import type { RunContext } from './types.js'

/**
 * A call a person approved on its tool-approval card is not handed to the
 * automated reviewer again when the run resumes: the person's answer is the
 * decision. Skipping is keyed on the verified proof for that exact call, so a
 * proof for other arguments still leaves the call to auto review.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const TEAM = '33333333-3333-4333-8333-333333333333'
const CHANNEL = '44444444-4444-4444-8444-444444444444'
const AGENT = '55555555-5555-4555-8555-555555555555'
const SUSPENDED = '66666666-6666-4666-8666-666666666666'
const CONTINUATION = '77777777-7777-4777-8777-777777777777'
const TASK = '88888888-8888-4888-8888-888888888888'
const THREAD = '99999999-9999-4999-8999-999999999999'
const ARGS = { channel_id: '123', content: 'Zítra porada v 9, nezapomeňte prosím' }

const approvalThenAutoReviewRule = (toolId: string): Record<string, unknown> => ({
  ...autoReviewRule(toolId),
  conditions: { approvalActionType: 'tool.invoke', requiresApproval: true, reviewMode: 'auto' },
  id: 'rule-approval-auto-review',
})

const context = (): RunContext => ({
  agent: { agentKind: 'shared', id: AGENT, parentAgentId: null },
  boundAgentIds: [],
  consumedSources: createConsumedSourceSink(),
  channel: { id: CHANNEL, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  run: { id: CONTINUATION, threadId: THREAD },
  task: { id: TASK },
}) as unknown as RunContext

const actor = (): AuthorizedActionContext => ({
  actor: { actorId: 'person', actorType: 'user', roles: [] },
  approval: { approvalId: 'approval-1', approvalProof: 'proof' },
  actionContext: { requestId: 'approved-call-auto-review' },
  tenant: {
    organizationId: parseOrganizationId(ORG),
    projectId: parseProjectId(PROJECT),
    teamId: parseTeamId(TEAM),
  },
})

type FakeInput = { approvedArgs: Record<string, unknown>; rule: Record<string, unknown>; toolName: string }
const fakePrisma = (input: FakeInput) => {
  const approval = {
    action: 'tool.invoke',
    argsHash: hashJsonValue(input.approvedArgs),
    continuationToken: 'proof',
    id: 'approval-1',
    organizationId: ORG,
    proofConsumedAt: null as Date | null,
    runId: SUSPENDED,
    status: 'approved',
    toolName: input.toolName,
  }
  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => approval[key as keyof typeof approval] === value)
  return {
    approval,
    prisma: {
      approvalRequest: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          matches(where) ? { id: approval.id, runId: approval.runId } : null,
        updateMany: async ({ where }: { where: Record<string, unknown> }) => {
          if (!matches(where)) return { count: 0 }
          approval.proofConsumedAt = new Date()
          return { count: 1 }
        },
      },
      policyRule: { findMany: async () => [input.rule] },
      run: { findUnique: async () => ({ continuationOfRunId: SUSPENDED }) },
      taskEvent: { create: async () => ({}) },
    },
  }
}

const authorize = async (input: {
  approvedArgs: Record<string, unknown>
  firstPartyWrite?: boolean
  rule: Record<string, unknown>
  toolName: string
}) => {
  const fake = fakePrisma(input)
  const reviews: string[] = []
  const decision = await authorizeToolExecution(
    fake.prisma as never,
    actor(),
    context(),
    input.toolName,
    ARGS,
    'tool-call',
    {
      agentKind: 'shared',
      allowedToolIds: new Set(),
      maySuspendForApproval: false,
      mcpEntries: [{ exposedName: input.toolName, originalToolName: input.toolName,
        ...(input.firstPartyWrite ? { firstPartyWrite: true } : {}) }] as never,
      mcpToolNames: new Set([input.toolName]),
      parentAgentId: null,
      resolvedBuiltinToolIds: new Set(),
      toolPolicy: null,
      unregisteredToolNames: new Set([input.toolName]),
    },
    {
      deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
      emitAudit: async () => undefined,
      reviewProposedAction: async ({ toolName }) => {
        reviews.push(toolName)
        return { reason: 'Ask the owner first.', reviewerModel: null, verdict: 'require_approval' }
      },
    },
  )
  return { approval: fake.approval, decision, reviews }
}

for (const [label, scenario] of [
  ['an API app write the person approved', {
    firstPartyWrite: true, rule: autoReviewRule('mcp_message_send'), toolName: 'mcp_message_send',
  }],
  ['an approval-required tool the person approved', {
    rule: approvalThenAutoReviewRule('mcp_publish'), toolName: 'mcp_publish',
  }],
  ['a call auto review sent to the person, once they approved it', {
    rule: autoReviewRule('mcp_publish'), toolName: 'mcp_publish',
  }],
] as const) {
  test(`${label} runs without a second automated review`, async () => {
    const result = await authorize({ approvedArgs: ARGS, ...scenario })
    assert.deepEqual(result.reviews, [])
    assert.equal(result.decision.decision, 'allow')
    assert.ok(result.approval.proofConsumedAt instanceof Date)
  })
}

test('a proof for other arguments leaves the call to auto review and is not consumed', async () => {
  const result = await authorize({
    approvedArgs: { ...ARGS, content: 'něco úplně jiného' },
    rule: autoReviewRule('mcp_publish'),
    toolName: 'mcp_publish',
  })
  assert.deepEqual(result.reviews, ['mcp_publish'])
  assert.equal(result.decision.decision, 'deny')
  assert.equal(result.approval.proofConsumedAt, null)
})

test('a proof for other arguments still asks the person for an API app write, not the reviewer', async () => {
  const result = await authorize({
    approvedArgs: { ...ARGS, content: 'jiná zpráva' },
    firstPartyWrite: true,
    rule: autoReviewRule('mcp_message_send'),
    toolName: 'mcp_message_send',
  })
  assert.deepEqual(result.reviews, [])
  assert.equal(result.decision.decision, 'deny')
  assert.equal(result.approval.proofConsumedAt, null)
})
