import assert from 'node:assert/strict'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import { fixtureAtRestKeyRing } from '../at-rest-key-ring.fixture.js'
import { randomUUID } from 'node:crypto'
import { type InferenceResult, type InvocationRecord } from '@nessie/runtime'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { Pool } from 'pg'

import { createContextAdmissionFixture, createContextCheckpointFixture } from './context-admission.fixture.js'
import { registerExecutorFence, withRunExecutorFence } from './lifecycle.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { runExecutionAgentLoop } from './agent-loop.js'
import { finalTurn, toolCallTurn } from './tool-inference.fixture.js'
export { finalTurn, toolCallTurn } from './tool-inference.fixture.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutorMcpCatalogAnswer } from '../executor-mcp-catalog.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { AgenticToolResult } from '../tools.js'
import type { RunUtilityOptions } from './run-inference.js'

/** Every main/delegated tool path is authorized before its dispatcher runs. */

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const CHANNEL_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
export const AGENT_ID = '55555555-5555-4555-8555-555555555555'
export const RUN_ID = '66666666-6666-4666-8666-666666666666'
export const TASK_ID = '77777777-7777-4777-8777-777777777777'
const THREAD_ID = '88888888-8888-4888-8888-888888888888'
const USER_ID = '99999999-9999-4999-8999-999999999999'
const EXECUTOR_TOKEN = 'f1111111-1111-4111-8111-111111111111'

const actorContext = (): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: USER_ID, roles: ['member'] },
  tenant: {
    organizationId: parseOrganizationId(ORG_ID),
    projectId: parseProjectId(PROJECT_ID),
    teamId: parseTeamId(TEAM_ID),
  },
  actionContext: { requestId: 'req-test' },
})

const runContext = (): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id: AGENT_ID,
    model: null,
    name: 'Test Agent',
    parentAgentId: null,
    provider: null,
    systemPrompt: null,
  },
  boundAgentIds: [],
  channel: {
    id: CHANNEL_ID,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    systemChannelType: null,
    visibility: 'public',
  },
  consumedSources: createConsumedSourceSink(),
  run: { createdAt: new Date(), id: RUN_ID, replyPlacement: null, threadId: THREAD_ID },
  task: { id: TASK_ID },
})

type FakePrisma = {
  approvalRequests: Array<Record<string, unknown>>
  auditLog: { createCalls: number; entries: Array<Record<string, unknown>> }
  taskEvents: Array<Record<string, unknown>>
  prisma: ExecutionDependencies['prisma']
  ruleLog: string[]
  setRules: (rules: Array<Record<string, unknown>>) => void
  toolEffects: Map<string, Record<string, unknown>>
}

export const effectKey = (row: { runId: string; toolCallId: string }): string =>
  `${row.runId}:${row.toolCallId}`

const fakePrisma = (): FakePrisma => {
  let rules: Array<Record<string, unknown>> = []
  const state = {
    approvalRequests: [] as Array<Record<string, unknown>>,
    auditLog: { createCalls: 0, entries: [] as Array<Record<string, unknown>> },
    taskEvents: [] as Array<Record<string, unknown>>,
    toolEffects: new Map<string, Record<string, unknown>>(),
    ruleLog: [] as string[],
    setRules: (next: Array<Record<string, unknown>>) => {
      rules = next
    },
  }
  const approvalRequest = {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const approval = {
        agentAccessCredentialId: null,
        continuationToken: 'token-1',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3_600_000),
        resolution: null,
        resolutionNote: null,
        resolvedAt: null,
        resolverId: null,
        status: 'pending',
        updatedAt: new Date(),
        ...data,
        id: `approval-${state.approvalRequests.length + 1}`,
      }
      state.approvalRequests.push(approval)
      return approval
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      state.approvalRequests.find((approval) =>
        Object.entries(where).every(([key, value]) => approval[key] === value),
      ) ?? null,
    findMany: async () => [],
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = state.approvalRequests.find(approval =>
        Object.entries(where).every(([key, value]) => approval[key] === value))
      if (!row) return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    },
  }
  const admission = createContextAdmissionFixture({ runId: RUN_ID, agentId: AGENT_ID, userId: USER_ID,
    organizationId: ORG_ID, teamId: TEAM_ID, channelId: CHANNEL_ID, projectId: PROJECT_ID,
    executorToken: EXECUTOR_TOKEN })
  const prisma = {
    ...admission,
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] },
    agentCard: { findUnique: async () => null },
    message: { findMany: async () => [] },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => admission.$transaction(tx => fn({
      ...tx,
      approvalRequest,
      auditLog: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          state.auditLog.createCalls += 1
          state.auditLog.entries.push(data)
          return {}
        },
        findFirst: async () => null,
      },
    })),
    agent: { ...admission.agent, update: async () => ({}) },
    approvalRequest,
    userAlert: { createMany: async () => ({ count: 1 }) },
    policyRule: {
      findMany: async (query: { where: { scopeId: { in: string[] } } }) => {
        state.ruleLog.push(...query.where.scopeId.in)
        return rules.filter((rule) =>
          (query.where.scopeId.in as string[]).includes(rule['scopeId'] as string),
        )
      },
    },
    runBasisScope: { createMany: async () => ({ count: 1 }) },
    // The tool-effect ledger claims every MCP and executor dispatch before it
    // runs (`tool-effect-ledger.ts`), so this fake has to model the table or
    // every such call here dies on an undefined delegate. Modelled rather than
    // stubbed: the ledger reads back what it wrote, and a `createMany` that
    // ignored `skipDuplicates` would silently turn a claim into a duplicate.
    runToolEffect: {
      createMany: async (
        { data }: { data: Array<{ runId: string; toolCallId: string }> },
      ) => {
        const rows = data.filter((row) => !state.toolEffects.has(effectKey(row)))
        for (const row of rows) state.toolEffects.set(effectKey(row), { ...row })
        return { count: rows.length }
      },
      deleteMany: async ({ where }: { where: { runId: string; toolCallId?: string } }) => {
        for (const [key, row] of [...state.toolEffects]) {
          if (row['runId'] !== where.runId) continue
          if (where.toolCallId && row['toolCallId'] !== where.toolCallId) continue
          state.toolEffects.delete(key)
        }
        return { count: 0 }
      },
      findUnique: async (
        { where }: { where: { runId_toolCallId: { runId: string; toolCallId: string } } },
      ) => state.toolEffects.get(effectKey(where.runId_toolCallId)) ?? null,
      updateMany: async (
        { data, where }: {
          data: Record<string, unknown>
          where: { runId: string; toolCallId: string }
        },
      ) => {
        const row = state.toolEffects.get(effectKey(where))
        if (!row) return { count: 0 }
        state.toolEffects.set(effectKey(where), { ...row, ...data })
        return { count: 1 }
      },
    },
    taskEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.taskEvents.push(data)
        return {}
      },
    },
    toolCall: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: data.inputSummary === 'Inline worker tool call' ? randomUUID() : 'recorded-tool-call',
      }),
      update: async () => ({}),
      updateMany: async () => ({ count: 1 }),
    },
  }
  return {
    ...state,
    prisma: prisma as unknown as ExecutionDependencies['prisma'],
  }
}

type PublishedWsEvent = { data: unknown; event: string }

const deps = (
  fake: FakePrisma,
  wsEvents: PublishedWsEvent[],
): ExecutionDependencies => ({
  atRestEncryptionKeyRing: fixtureAtRestKeyRing,
  modelClient: {} as ExecutionDependencies['modelClient'],
  prisma: fake.prisma,
  humanAuthorityAdmission: localFixtureAdmission(fake.prisma),
  queueProvider: {} as ExecutionDependencies['queueProvider'],
  realtimeTransport: {
    publishSse: async () => undefined,
    publishWs: async (_scopes: unknown, event: PublishedWsEvent) => {
      wsEvents.push(event)
    },
  } as unknown as ExecutionDependencies['realtimeTransport'],
  searchConfig: {
    modelClient: {} as ExecutionDependencies['modelClient'],
    pool: {} as Pool,
  },
})

const quietGuard = () => ({
  bound: false,
  assertCompletion: () => undefined,
  dispatchDeepWater: async () => {
    throw new Error('not used')
  },
  markDelivered: () => undefined,
  suppressBuiltin: async () => false,
  timeoutErrorFor: () => null,
})

export type LoopHarness = {
  catalogRequests: string[]
  dispatchedMcp: string[]
  approvedMcp: Array<{ args: Record<string, unknown>; approved?: boolean }>
  dispatchedExecutor: string[]
  executorTimeoutLookups: string[]
  fake: FakePrisma
  invocationSink: InvocationRecord[]
  // What the thought log was told about each call: [provider call id, ToolCall].
  linkedToolLines: Array<[string, string]>
  result: Awaited<ReturnType<typeof runExecutionAgentLoop>>
  wsEvents: PublishedWsEvent[]
  subAgentToolResults: Array<{ output: string; toolName: string }>
}

export const runLoop = async (input: {
  allowBuiltinExec?: boolean
  builtinName?: string
  /** The toolset's first-class coding tools; their names join the executor names. */
  codingSessions?: NonNullable<ExecutorToolset['codingSessions']>
  mcpTools?: Record<string, AgenticToolResult>
  /** MCP names whose stored first-party effect is `write` (API app operations). */
  firstPartyWriteMcpNames?: readonly string[]
  advertisingWriteNames?: readonly string[]
  advertisingContinuation?: { approval: Record<string, unknown>; args: Record<string, unknown> }
  readAdvertisingReview?: (args: Record<string, unknown>, toolCallId: string) => Promise<Record<string, unknown> | null>
  verifyAdvertisingReceipt?: (args: Record<string, unknown>, toolCallId: string) => Promise<boolean>
  specialistAssignment?: boolean
  personalMcpOwnerUserId?: string
  executorCatalog?: ExecutorMcpCatalogAnswer
  executorTools?: Record<string, AgenticToolResult>
  reviewer?: 'allow' | 'deny' | 'unavailable' | 'unparseable' | 'require_approval'
  restricted?: boolean
  privateConversation?: boolean
  resolvedBuiltinToolIds?: Set<string>
  rules?: Array<Record<string, unknown>>
  // Sequence of sub-agent turns used by the delegate path.
  subAgentTurns?: InferenceResult[]
  thinkingRecorder?: ThinkingRecorder
  toolName: string
  toolArgs?: Record<string, unknown>
}): Promise<LoopHarness> => {
  const fake = fakePrisma()
  const context = runContext()
  if (input.privateConversation) {
    context.consumedSources.addPrivateConversationSource({ sourceChannelId: CHANNEL_ID, sourceAuthorUserId: USER_ID })
  }
  const requester = actorContext()
  if (input.specialistAssignment) {
    requester.actionContext.purpose = 'agent.specialist_delegation'
    requester.actionContext.effectiveUserId = parseUserId(USER_ID)
  }
  const continued = input.advertisingContinuation
  if (continued) {
    const parent = 'e1111111-1111-4111-8111-111111111111'
    fake.approvalRequests.push({ ...continued.approval, runId: parent, proofConsumedAt: null, status: 'approved' })
    await fake.prisma.run.update({ where: { id: RUN_ID }, data: { continuationOfRunId: parent } })
    requester.approval = { approvalId: String(continued.approval.id),
      approvalProof: String(continued.approval.continuationToken) }
  }
  const wsEvents: PublishedWsEvent[] = []
  if (input.restricted) {
    context.consumedSources.add({
      scopeId: USER_ID,
      scopeType: 'user',
    })
  }
  if (input.rules) {
    fake.setRules(input.rules)
  }
  const dispatchedMcp: string[] = []
  const approvedMcp: Array<{ args: Record<string, unknown>; approved?: boolean }> = []
  const dispatchedExecutor: string[] = []
  const executorTimeoutLookups: string[] = []
  const catalogRequests: string[] = []
  const mcpEntries = input.mcpTools ?? {}
  const executorEntries = input.executorTools ?? {}

  const mcpToolset = {
    entries: Object.keys(mcpEntries).map((name) => ({ exposedName: name,
      originalToolName: name, title: name, connectorLabel: 'Test connector', description: `${name} description`,
      personalCredentialOwnerUserId: input.personalMcpOwnerUserId,
      inputSchema: { properties: {}, type: 'object' }, scopeType: 'organization', scopeId: 'org-1',
      ...(input.advertisingWriteNames?.includes(name) ? { advertisingApproverId: USER_ID,
        verifyAdvertisingReceipt: input.verifyAdvertisingReceipt,
        readAdvertisingReview: input.readAdvertisingReview } : {}),
      ...(input.firstPartyWriteMcpNames?.includes(name) ? { firstPartyWrite: true } : {}) })),
    dispatch: async (name: string, args: Record<string, unknown>, _id: string, _signal: AbortSignal,
      approved?: boolean) => {
      approvedMcp.push({ args, approved })
      dispatchedMcp.push(name)
      return mcpEntries[name]
    },
    timeoutErrorFor: () => null,
  } as unknown as McpToolset

  const executorToolset = {
    codingSessions: input.codingSessions ?? null,
    descriptors: [...Object.keys(executorEntries).map((name) => ({ toolName: name,
      description: `${name} description`, inputSchema: { type: 'object' } })),
    ...(input.codingSessions?.descriptors ?? [])],
    dispatch: async (name: string) => {
      dispatchedExecutor.push(name)
      return executorEntries[name]
    },
    handledNames: new Set([
      ...Object.keys(executorEntries),
      ...(input.codingSessions?.descriptors ?? []).map((descriptor) => descriptor.toolName),
    ]),
    mcpCatalog: async (server: string) => {
      catalogRequests.push(server)
      return input.executorCatalog ?? { failure: { inputSummary: '', output: 'no catalog scripted', success: false } }
    },
    timeoutErrorFor: () => null,
    timeoutMsFor: (name: string) => {
      executorTimeoutLookups.push(name)
      return undefined
    },
  } as unknown as ExecutorToolset

  const builtinName = input.builtinName ?? 'kb_search'
  const linkedToolLines: Array<[string, string]> = []
  const subAgentToolResults: Array<{ output: string; toolName: string }> = []
  const invocationSink: InvocationRecord[] = []
  let mainTurn = 0
  let subTurn = 0
  const script = input.subAgentTurns ?? []
  const runUtility = async (
    messages: unknown,
    _tools: unknown,
    captured?: RunUtilityOptions,
  ): Promise<InferenceResult> => {
    const first = Array.isArray(messages) ? messages[0] : null
    if (first?.content?.startsWith('[nessie.follow_up_review.v1]\n')) {
      return finalTurn('{"needsFollowUp":false,"reason":"The scripted tool sequence is complete."}')
    }
    if (
      first
      && typeof first === 'object'
      && 'content' in first
      && typeof first.content === 'string'
      && first.content.includes("Nessie's action safety reviewer")
    ) {
      if (input.reviewer === 'unavailable') throw new Error('utility unavailable')
      const verdict = input.reviewer ?? 'allow'
      assert.ok(captured)
      assert.equal(captured.utilityPurpose, 'reviewer')
      const result = finalTurn(
        verdict === 'unparseable'
          ? 'not valid reviewer output'
          : JSON.stringify({
            reason: verdict === 'deny' ? 'The destination is not authorized.' : 'Routine review.',
            verdict,
          }),
      )
      return { ...result, invocations: result.invocations.map((invocation) => ({
        ...invocation, metadata: { ...invocation.metadata, utilityPurpose: captured.utilityPurpose },
      })) }
    }
    if (captured?.toolResults) {
      subAgentToolResults.push(...captured.toolResults)
    }
    subTurn += 1
    if (subTurn === 1 && script.length) {
      const ids = script.flatMap((turn) => turn.toolCalls?.map((call) => call.toolName) ?? [])
      return toolCallTurn('tool_catalog', { action: 'load', operationIds: ids }, 'catalog-load-2')
    }
    return script[subTurn - (script.length ? 2 : 1)] ?? finalTurn('sub-agent answer')
  }

  const result = await withRunExecutorFence(RUN_ID, async () => {
    registerExecutorFence(RUN_ID, EXECUTOR_TOKEN)
    return runExecutionAgentLoop(
    deps(fake, wsEvents),
    { actorContext: await prepareLocalFixtureActor(fake.prisma, requester), interactive: false, messageId: 'msg-1',
      ...(continued ? { preparedToolCalls: [{ toolName: input.toolName, toolCallId: 'approval:one', arguments: continued.args }] } : {}) } as never,
    context,
    {
      allowedToolIds: new Set([builtinName, 'delegate']),
      explicitGoalIntent: false,
      offerMove: false,
      // Main-loop tool calls are exactly one per scenario (the gated tool, or
      // `delegate`); the loop reserves one slot, so the cap must leave room.
      budget: { maxIterations: 6, maxToolCalls: 4, maxWallclockMs: 10_000 },
      cacheReadWeight: 1,
      assertRunHeld: () => {},
      crashCheckpoint: createContextCheckpointFixture(RUN_ID),
      deepWaterHandoffGuard: quietGuard(),
      executorToolset,
      identityToolIds: new Set<string>(),
      projectDelegatedToolIds: new Set<string>(),
      projectOperatorToolIds: new Set<string>(),
      liveRequester: true,
      initialMessages: [coverProviderInputComponent({ content: 'go', role: 'user' }, 'direct_prompt')],
      inference: {
        lane: 'cloud',
        decide: null,
        workerModelSnapshot: { version: 1, provider: 'openai', model: 'gpt-5-mini', effort: 'medium',
          temperature: null, lane: 'cloud', contextStrategy: 'standard', contextPolicyRevision: 'standard:1' },
        runWorker: runUtility,
        consumeStreamedFlag: () => false,
        runMain: async () => {
          mainTurn += 1
          if (continued) return finalTurn()
          return mainTurn === 1
            ? toolCallTurn('tool_catalog', { action: 'load', operationIds: [
                input.toolName.startsWith('default.') ? input.toolName.slice(8) : input.toolName,
              ] },
              'catalog-load-1')
            : mainTurn === 2
              ? toolCallTurn(input.toolName, input.toolArgs ?? {})
            : finalTurn()
        },
        runUtility,
      },
      isHandoffTurn: false,
      steeringRequesterUserId: null,
      conversation: {
        reader: {
          agentId: AGENT_ID, consumedSources: context.consumedSources, organizationId: ORG_ID,
          runId: context.run.id, threadId: context.run.threadId, viewer: { kind: 'autonomous' },
        },
        watermark: null,
      },
      invocationSink,
      mcpToolset,
      resolvedToolIds: input.resolvedBuiltinToolIds ?? new Set([builtinName, 'delegate']),
      selectedOperationIds: null,
      thinkingRecorder: input.thinkingRecorder ?? {
        appendMessage: async () => 1n,
        appendReasoning: async () => undefined,
        appendStatus: async () => undefined,
        appendToolLine: async () => undefined,
        close: async () => undefined,
        linkToolCall: async (callId: string, toolCallId: string) => {
          linkedToolLines.push([callId, toolCallId])
        },
        publishMessage: async () => undefined,
        replaceToolLine: async () => undefined,
      },
      toolPolicy: null,
      windDownInstruction: null,
    },
  )
  })
  return {
    catalogRequests,
    dispatchedExecutor,
    dispatchedMcp, approvedMcp,
    executorTimeoutLookups,
    fake,
    invocationSink,
    linkedToolLines,
    result,
    subAgentToolResults,
    wsEvents,
  }
}
