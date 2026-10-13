import { Prisma } from '@prisma/client'
import {
  EnvSecretResolver,
  needsSetupCard,
  type SecretResolver,
} from '@nessie/mcp-manage'
import {
  parseAgentId,
  parseRunId,
  parseThreadId,
  type McpTransportConfig,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import { dispatchExternalChatTurn, type ExternalTurnOutcome } from './external-chat-turn.js'
import {
  prepareExternalEmailPrompt, stageExternalEmailReply, resumeExternalEmailReply, preserveExternalEmailWait,
} from './external-email.js'
import { QueueRetryAfterError } from '@nessie/runtime'
import { dispatchTool, type ToolDispatchResult } from './tool-dispatch.js'
import { withThreadLock } from './external-conversation-store.js'
import {
  resolveExternalConversationTarget,
} from './external-conversation-target.js'
import {
  claimRunForExecution,
  setAgentStatus,
  startExecutorHeartbeat,
  updateRunStatus,
  updateTaskStatus,
} from './execute/lifecycle.js'
import { cancelRunAtClaim } from './execute/cancel-stop.js'
import { validateRunActorContext } from './execute/policy.js'
import {
  publishAgentStatus,
  publishMessageCreated,
  publishRunUpdated,
  publishTaskUpdated,
} from './execute/realtime.js'
import { enqueueInteractiveReplyPush } from './execute/reply-push.js'
import { buildScopes } from './execute/scopes.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'

/**
 * External-conversation driver (DeepSignal integration plan §5).
 *
 * When a channel's bound agent has `executionMode = external_mcp`, the turn is
 * proxied directly to the external product over MCP — Nessie runs NO inference,
 * spends no model tokens, and never re-interprets the reply. This module owns
 * the full run lifecycle for those turns (claim → dispatch → persist → terminal
 * state) so `run-job` can branch to it and return. There is no fallback to the
 * inference path: every outcome ends the run in a terminal state.
 */

const CHAT_TOOL_NAME = 'chat'

/** MCP tool caller seam — injected in tests, defaults to the shared dispatcher. */
export type ExternalChatCaller = (input: {
  transport: McpTransportConfig
  args: Record<string, unknown>
}) => Promise<ToolDispatchResult>

export type ExternalConversationOptions = {
  callChat?: ExternalChatCaller
  secretResolver?: SecretResolver
}

const defaultSecretResolver = new EnvSecretResolver()

const defaultCallChat: ExternalChatCaller = (input) =>
  dispatchTool({
    spec: { transport: 'mcp', connection: input.transport, toolName: CHAT_TOOL_NAME },
    args: input.args,
    // Auth headers are already baked into `transport` by the catalog authConfig;
    // pass no bearer here (mirrors how the toolset dispatches).
    secret: null,
  })

const finalizeTurn = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  outcome: ExternalTurnOutcome,
  onMessageCreated?: () => void,
): Promise<void> => {
  const metadata: Record<string, unknown> = { uiCards: outcome.uiCards }
  if (outcome.agentFailureNotice) metadata.agentFailureNotice = outcome.agentFailureNotice
  if (outcome.external) {
    metadata.external = outcome.external
  }

  const message = await deps.prisma.message.create({
    data: {
      agentId: context.agent.id,
      content: outcome.content,
      metadata: metadata as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: context.run.threadId,
    },
  })
  // From this point onward an outer error handler must repair terminal state,
  // not write a second fallback message. The run-scoped push idempotency key
  // is a second guard against duplicate delivery during that repair.
  onMessageCreated?.()
  // Queue as soon as the reply is durable. Realtime and lifecycle effects may
  // still fail afterwards; a notification must not be lost because the outer
  // repair deliberately avoids writing a duplicate fallback message.
  await enqueueInteractiveReplyPush(deps, payload, context, message)

  await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
    agentId: parseAgentId(context.agent.id),
    content: outcome.content,
    metadata,
    createdAt: message.createdAt.toISOString(),
    messageId: message.id,
    runId: parseRunId(context.run.id),
  })
  await publishMessageCreated(deps.realtimeTransport, context, {
    content: outcome.content,
    messageId: message.id,
    role: 'assistant',
  })
  await updateRunStatus(deps.prisma, context.run.id, outcome.runStatus, deps.realtimeTransport)
  await updateTaskStatus(deps.prisma, context.task.id, outcome.runStatus === 'completed' ? 'done' : 'failed')
  await setAgentStatus(deps.prisma, context.agent.id, outcome.agentStatus)
  await publishRunUpdated(deps.realtimeTransport, context, outcome.runStatus)
  await publishTaskUpdated(
    deps.realtimeTransport,
    buildScopes(context),
    context.task.id,
    outcome.runStatus === 'completed' ? 'done' : 'failed',
  )
  await publishAgentStatus(deps.realtimeTransport, context, {
    currentRunId: context.run.id,
    status: outcome.agentStatus,
  })
}

/**
 * Drive one external-conversation turn end-to-end. Never throws for expected
 * failure modes (missing connector, expired auth, unreachable service): each
 * ends the run in a terminal state with an honest in-channel card. An
 * unexpected error is caught by the outer guard and marks the run failed — there
 * is no path back to Nessie inference.
 */
export const runExternalConversation = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  prompt: string,
  options: ExternalConversationOptions = {},
): Promise<void> => {
  // The claim stamps this run's fencing token into the surrounding job's
  // context, so an external turn's terminal writes are fenced by the same
  // chokepoint the inference path uses. The heartbeat keeps the claim alive
  // while the external product is answering, and is stopped below.
  const claim = await claimRunForExecution(deps.prisma, context.run.id)
  if (!claim.claimed && claim.reason === 'cancel_requested') {
    // Stop was requested before the turn started: end it, never send it.
    await cancelRunAtClaim(deps, payload, context)
    return
  }
  if (!claim.claimed) {
    // Terminal, or a live executor holds it: the turn is being driven
    // elsewhere, so this one records nothing and lets the job be acked.
    console.log(
      `[worker] external run ${context.run.id} is terminal or held by a live executor; skipping`,
    )
    return
  }
  const heartbeat = startExecutorHeartbeat(deps.prisma, context.run.id)

  const secretResolver = options.secretResolver ?? deps.mcpSecrets?.resolver ?? defaultSecretResolver
  const callChat = options.callChat ?? defaultCallChat
  let terminalMessageCreated = false
  const finalize = (outcome: ExternalTurnOutcome): Promise<void> =>
    finalizeTurn(deps, payload, context, outcome, () => {
      terminalMessageCreated = true
    })

  try {
    await updateTaskStatus(deps.prisma, context.task.id, 'in_progress')
    await setAgentStatus(deps.prisma, context.agent.id, 'thinking')
    await publishRunUpdated(deps.realtimeTransport, context, 'running')
    await publishTaskUpdated(deps.realtimeTransport, buildScopes(context), context.task.id, 'in_progress')
    await publishAgentStatus(deps.realtimeTransport, context, {
      currentRunId: context.run.id,
      status: 'thinking',
    })
    await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.start', {
      agentId: parseAgentId(context.agent.id),
      // External-agent turns are always top-level: their message flow is
      // proxied verbatim and never threads under the trigger.
      rootMessageId: null,
      runId: parseRunId(context.run.id),
      // The external product answers the turn; this run takes nothing mid-run,
      // and its claim stored null.
      steeringRequesterUserId: null,
      threadId: parseThreadId(context.run.threadId),
    })

    // Emit `stream.start` first so a validation failure still balances with the
    // `stream.done` the catch path finalizes.
    await validateRunActorContext(deps.prisma, payload.actorContext, context)
    const emailTurn = Boolean(context.emailConversationId && context.emailMailboxId)
    if (emailTurn && await resumeExternalEmailReply(deps, payload, context)) {
      await finalize({ content: 'The approved email is queued for delivery.', uiCards: [],
        runStatus: 'completed', agentStatus: 'idle' })
      return
    }

    // Serialize per thread so a concurrent first turn's conversationId write is
    // observed here rather than each turn minting a fresh DeepSignal conversation.
    await withThreadLock(context.run.threadId, async () => {
      const resolution = await resolveExternalConversationTarget(
        deps,
        payload,
        context,
        secretResolver,
      )
      if (!resolution) {
        // Not actually an external-agent channel — end the run cleanly rather than
        // silently doing nothing (the branch should never be taken, but be safe).
        await finalize({
          content: 'This conversation is not connected to an external agent.',
          uiCards: [],
          runStatus: 'failed',
          agentStatus: 'error',
        })
        return
      }

      if (resolution.kind === 'needs_setup') {
        await finalize({
          content: resolution.summary,
          uiCards: [needsSetupCard(resolution.slug, resolution.label, resolution.summary)],
          runStatus: 'completed',
          agentStatus: 'idle',
        })
        return
      }

      const emailPrompt = emailTurn ? await prepareExternalEmailPrompt(deps, payload, context) : null
      if (emailTurn && !emailPrompt) {
        await cancelRunAtClaim(deps, payload, context)
        return
      }
      const outcome = await dispatchExternalChatTurn(
        deps,
        payload,
        context,
        resolution.target,
        emailPrompt ?? prompt,
        callChat,
      )
      if (emailTurn && await stageExternalEmailReply(deps, payload, context, outcome)) return
      await finalize(outcome)
    })
  } catch (error) {
    if (error instanceof QueueRetryAfterError) throw error
    if (context.emailMailboxId && await preserveExternalEmailWait(deps, context)) return
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[worker] external conversation run ${context.run.id} failed`, message)
    if (terminalMessageCreated) {
      // `finalize` persisted the reply before a later realtime/status side
      // effect failed. Do not turn that one reply into a second in-channel
      // error; repair the durable terminal run state instead.
      await updateRunStatus(deps.prisma, context.run.id, 'failed', deps.realtimeTransport).catch(() => undefined)
      return
    }
    // Terminal failure without rethrow: no retry loop, no inference fallback.
    await finalize({
      content: 'I hit an unexpected error handling this request.',
      uiCards: [],
      runStatus: 'failed',
      agentStatus: 'error',
    }).catch(() => {
      // If even finalize fails, fall back to a bare terminal status write.
      return updateRunStatus(deps.prisma, context.run.id, 'failed', deps.realtimeTransport).catch(() => undefined)
    })
  } finally {
    heartbeat.stop()
  }
}
