import { PersonalInferenceRunSnapshotSchema, type ExecutorInferenceSource } from '@nessie/schemas'
import { captureWorkerFault } from '../instrument.js'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  attributionFromActorContext,
  recordInferenceUsage,
  resolveDirectModelSelection,
  type ProviderMessage,
  type JsonObjectResponseFormat,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  InvocationRecord,
  MultiProviderFailure,
  MultiProviderResult,
  ProviderReasoningEffort,
  RouteStage,
  RoutingMode,
} from '@nessie/schemas'
import type { StageSubscriptionBinding } from './inference-provider.js'
import type { ProviderRequestHeadersResolver } from './inference-identity.js'
import { executeStage, type PrepareProviderMessages } from './inference-stage.js'
import type { InferenceOutputCapacity } from './inference-output-capacity.js'

export { resolveStageApiKey } from './inference-provider.js'
export { buildPromptCacheKey } from './inference-stage.js'
export type { PrepareProviderMessages } from './inference-stage.js'

type RunInferenceGraphInput = {
  actorContext: AuthorizedActionContext
  /** Only the main agent-loop answer may use its checkpointed empty-response recovery. */
  allowEmptySuccess?: boolean
  agent: {
    id: string
    model: string | null
    provider: string | null
    routingProfileId: string | null
  }
  baseMessages: ProviderMessage[]
  modelConfig: ModelConfig
  maxOutputTokensOverride?: number
  admittedOutputCapacity?: InferenceOutputCapacity
  onInferenceAttempt?: (attempt: { invocationId: string }) => void | Promise<void>
  onToolCallDelta?: (event: {
    id: string
    index: number
    invocationId: string
    text: string
    toolName: string
  }) => void | Promise<void>
  onVisibleReasoningDelta?: (delta: string) => Promise<void>
  onVisibleTextDelta?: (delta: string) => Promise<void>
  signal?: AbortSignal
  /** Utility calls must not inherit the main turn's streaming/thinking path. */
  stream?: boolean
  organizationId: string
  /** See `PrepareProviderMessages`; only the main agent loop passes one. */
  prepareMessages?: PrepareProviderMessages
  responseFormat?: JsonObjectResponseFormat
  reasoningEffort?: ProviderReasoningEffort
  requestHeadersForProvider?: ProviderRequestHeadersResolver
  /**
   * The run's pinned personal-subscription lane. Present for every call in a
   * subscription-routed run — main turn, delegates, compaction — so no single
   * run mixes a person's plan with the organization's Ledger credits.
   */
  subscription?: StageSubscriptionBinding | null
  tools?: ToolSchemaDescriptor[]
  toolChoice?: 'auto' | 'none' | 'required'
}

type PersistInvocationLedgerInput = {
  actorContext: AuthorizedActionContext
  agentId: string
  runId?: string | null
  invocations: InvocationRecord[]
}

type ResolvedRoute = {
  mode: RoutingMode
  profileId?: string
  stages: RouteStage[]
  streamLive: boolean
}

const toFailure = (
  input: {
    code: string
    message: string
    stageId?: string
  },
): MultiProviderFailure => ({
  code: input.code,
  message: input.message,
  stageId: input.stageId,
})

export const buildDirectRoute = (
  input: {
    model: string | null
    provider: string | null
  },
  modelConfig: ModelConfig,
): ResolvedRoute => {
  // The provider key doubles as Ledger's `/v1/:serviceId` segment (see
  // `resolveLedgerServiceBaseUrl`), which is why a configured service id wins
  // over the compiled provider name: a deployment default on a Ledger service
  // with no compiled adapter — Meta's `muse-spark-*`, say — must address
  // `/v1/meta`, not `/v1/openai`. An agent's explicit selection still wins over
  // both. `resolveRuntimeProvider` returns null for such a key and the stage
  // falls back to the generic OpenAI-compatible connector.
  const { model, provider: providerKey } = resolveDirectModelSelection(input, modelConfig)

  return {
    mode: 'single',
    stages: [
      {
        id: 'direct',
        model,
        provider: providerKey,
        role: 'executor',
        userVisible: true,
      },
    ],
    streamLive: true,
  }
}

const executeSingleMode = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    allowEmptySuccess?: boolean
    baseMessages: ProviderMessage[]
    modelConfig: ModelConfig
    maxOutputTokensOverride?: number
    admittedOutputCapacity?: InferenceOutputCapacity
    onInferenceAttempt?: (attempt: { invocationId: string }) => void | Promise<void>
    onToolCallDelta?: (event: {
      id: string
      index: number
      invocationId: string
      text: string
      toolName: string
    }) => void | Promise<void>
    onVisibleReasoningDelta?: (delta: string) => Promise<void>
    onVisibleTextDelta?: (delta: string) => Promise<void>
    signal?: AbortSignal
    organizationId: string
    prepareMessages?: PrepareProviderMessages
    responseFormat?: JsonObjectResponseFormat
    reasoningEffort?: ProviderReasoningEffort
    route: ResolvedRoute
    routeSource: 'direct' | 'routing-profile'
    requestHeadersForProvider?: ProviderRequestHeadersResolver
    subscription?: StageSubscriptionBinding | null
    tools?: ToolSchemaDescriptor[]
    toolChoice?: 'auto' | 'none' | 'required'
  },
): Promise<MultiProviderResult> => {
  const stage = input.route.stages[0]
  if (!stage) {
    return {
      correlationId: input.actorContext.actionContext.correlationId,
      failure: toFailure({
        code: 'INFERENCE_SINGLE_NO_STAGE',
        message: 'Single route has no stage',
      }),
      invocations: [],
      requestId: input.actorContext.actionContext.requestId,
      status: 'failed',
      toolCalls: [],
      toolExecutionOwner: null,
    }
  }

  const success = await executeStage(prisma, {
    actorContext: input.actorContext,
    ...(input.allowEmptySuccess ? { allowEmptySuccess: true } : {}),
    baseMessages: input.baseMessages,
    emitBufferedOutput: !input.route.streamLive,
    mode: input.route.mode,
    maxOutputTokensOverride: input.maxOutputTokensOverride,
    admittedOutputCapacity: input.admittedOutputCapacity,
    modelConfig: input.modelConfig,
    onInferenceAttempt: input.onInferenceAttempt,
    onToolCallDelta: input.onToolCallDelta,
    onVisibleReasoningDelta: input.onVisibleReasoningDelta,
    onVisibleTextDelta: input.onVisibleTextDelta,
    organizationId: input.organizationId,
    ...(input.prepareMessages ? { prepareMessages: input.prepareMessages } : {}),
    profileId: input.route.profileId,
    signal: input.signal,
    responseFormat: input.responseFormat,
    reasoningEffort: input.reasoningEffort,
    routeSource: input.routeSource,
    requestHeadersForProvider: input.requestHeadersForProvider,
    subscription: input.subscription ?? null,
    stage,
    stageIndex: 0,
    stream: input.route.streamLive,
    toolChoice: input.toolChoice,
    tools: input.tools,
    upstream: [],
  })

  return {
    answerOwner: {
      invocationId: success.invocation.invocationId,
      model: success.invocation.model,
      provider: success.invocation.provider,
      stageId: stage.id,
      stageRole: stage.role,
    },
    correlationId: input.actorContext.actionContext.correlationId,
    finalAnswer: success.candidate.outputText,
    ...(success.reasoningText ? { finalReasoning: success.reasoningText } : {}),
    invocations: [success.invocation],
    requestId: input.actorContext.actionContext.requestId,
    status: 'completed',
    toolCalls: success.toolCalls,
    toolExecutionOwner:
      success.toolCalls.length > 0
        ? {
            invocationId: success.invocation.invocationId,
            model: success.invocation.model,
            provider: success.invocation.provider,
            stageId: stage.id,
          }
        : null,
  }
}

export const runInferenceGraph = async (
  prisma: PrismaClient,
  input: RunInferenceGraphInput,
): Promise<MultiProviderResult> => {
  // Inference always runs a single direct stage: the agent's provider/model,
  // executed via `executeSingleMode`. Multi-stage routing profiles
  // (fallback/committee/pipeline/shadow) were never reachable — agents never
  // persist a routing profile id — and have been removed.
  const route = buildDirectRoute(
    {
      model: input.agent.model,
      provider: input.agent.provider,
    },
    input.modelConfig,
  )
  route.streamLive = input.stream !== false

  return executeSingleMode(prisma, {
    actorContext: input.actorContext,
    ...(input.allowEmptySuccess ? { allowEmptySuccess: true } : {}),
    baseMessages: input.baseMessages,
    maxOutputTokensOverride: input.maxOutputTokensOverride,
    admittedOutputCapacity: input.admittedOutputCapacity,
    modelConfig: input.modelConfig,
    onInferenceAttempt: input.onInferenceAttempt,
    onToolCallDelta: input.onToolCallDelta,
    onVisibleReasoningDelta: input.onVisibleReasoningDelta,
    onVisibleTextDelta: input.onVisibleTextDelta,
    organizationId: input.organizationId,
    ...(input.prepareMessages ? { prepareMessages: input.prepareMessages } : {}),
    responseFormat: input.responseFormat,
    reasoningEffort: input.reasoningEffort,
    route,
    signal: input.signal,
    routeSource: 'direct',
    requestHeadersForProvider: input.requestHeadersForProvider,
    subscription: input.subscription ?? null,
    toolChoice: input.toolChoice,
    tools: input.tools,
  })
}

// The agentic loop's invocations are billed through the shared ledger writer
// (@nessie/runtime), the same path the API shared model client uses — one writer,
// one attribution shape. Attribution is derived from the run's actorContext plus
// the agent and run ids, so token spend ties back to org/project/team/channel/
// thread/task/agent/actor/run.
/**
 * Which purse a run spent is read from the run's OWN pin rather than passed in
 * by each caller.
 *
 * Five terminal paths write ledger events (completion, failure, cancel,
 * suspend, outcome). Threading a flag through all five is exactly the shape
 * where one gets forgotten and a personal-subscription run silently reports as
 * organization spend, so the obligation sits on the single writer instead.
 */
type RunBillingSource =
  | { bindingId: string; hostId: string; ownerUserId: string; kind: 'personal_plan';
    inferenceSource: Extract<ExecutorInferenceSource, { kind: 'chatgpt' }> }
  | { bindingId: string; hostId: string; kind: 'local_device' }
  | { ownerUserId: string; kind: 'personal_subscription'; subscriptionId: string }
  | null

const loadRunBillingSource = async (
  prisma: PrismaClient,
  runId: string | null | undefined,
): Promise<RunBillingSource> => {
  if (!runId) return null
  const run = await prisma.run.findUnique({
    select: {
      personalInferenceSnapshot: true,
      localInferenceBindingId: true,
      localInferenceHostId: true,
      modelSubscription: { select: { id: true, userId: true } },
    },
    where: { id: runId },
  })
  if (run?.personalInferenceSnapshot) {
    const pin = PersonalInferenceRunSnapshotSchema.parse(run.personalInferenceSnapshot)
    return { bindingId: pin.bindingId, hostId: pin.hostId, kind: 'personal_plan',
      ownerUserId: pin.personalAuthority.principal.ownerUserId, inferenceSource: pin.inferenceSource }
  }
  if (run?.localInferenceBindingId && run.localInferenceHostId) {
    return {
      bindingId: run.localInferenceBindingId,
      hostId: run.localInferenceHostId,
      kind: 'local_device',
    }
  }
  const subscription = run?.modelSubscription
  return subscription
    ? { ownerUserId: subscription.userId, kind: 'personal_subscription', subscriptionId: subscription.id }
    : null
}

export const persistInvocationLedgerEvents = async (
  prisma: PrismaClient,
  input: PersistInvocationLedgerInput,
): Promise<void> => {
  try {
    const billingSource = await loadRunBillingSource(prisma, input.runId)
    await recordInferenceUsage(prisma, {
      attribution: {
        ...attributionFromActorContext(input.actorContext, {
          agentId: input.agentId,
          runId: input.runId ?? null,
        }),
        personalPlan: billingSource?.kind === 'personal_plan' ? billingSource : null,
        personalSubscription: billingSource?.kind === 'personal_subscription' ? billingSource : null,
        localDevice: billingSource?.kind === 'local_device' ? billingSource : null,
      },
      invocations: input.invocations,
    })
  } catch (error) {
    captureWorkerFault(error, 'usage_ledger', 'inference_usage_write_failed')
    throw error
  }
}
