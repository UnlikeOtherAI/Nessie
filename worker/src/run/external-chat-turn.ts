import type { ToolDispatchResult } from './tool-dispatch.js'
import {
  applyMcpRequestIdentity, failedCard, mapChatResultToUiCards, needsSetupCard,
  mcpTransportAudience, parseChatToolResult,
} from '@nessie/mcp-manage'
import { attributionFromActorContext, buildExternalProductContext, recordConnectorUsage } from '@nessie/runtime'
import { BASIC_CHAT_CAPABILITIES, type IntegrationChatResult, type AgentFailureNotice, type RunExecuteJobPayload } from '@nessie/schemas'
import { tagInboundUserMessage, writeConversationId } from './external-conversation-store.js'
import type { ExternalTarget } from './external-conversation-target.js'
import type { ExternalChatCaller } from './external-conversation.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'

const CHAT_TOOL_NAME = 'chat'
const DEEPSIGNAL_SLUG = 'deepsignal'

const AUTH_ERROR_PATTERN =
  /\b(401|403)\b|unauthor|forbidden|invalid[_ ]?token|token.{0,12}expired|not.{0,4}authenticated/i

const looksLikeAuthError = (text: string): boolean => AUTH_ERROR_PATTERN.test(text)

export type ExternalTurnOutcome = {
  content: string
  agentFailureNotice?: AgentFailureNotice
  uiCards: IntegrationChatResult[]
  external?: { product: string; conversationId: string | null; turnId: string | null }
  runStatus: 'completed' | 'failed'
  agentStatus: 'idle' | 'error'
  replyAvailable?: boolean
}

export const dispatchExternalChatTurn = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  target: ExternalTarget,
  prompt: string,
  callChat: ExternalChatCaller,
): Promise<ExternalTurnOutcome> => {
  const args: Record<string, unknown> = {
    input: prompt,
    hostContext: buildExternalProductContext(context.agent, context.channel),
  }
  if (target.conversationId) {
    args.conversationId = target.conversationId
  }

  const attribution = attributionFromActorContext(payload.actorContext, {
    agentId: context.agent.id,
    runId: context.run.id,
  })
  const startedAt = Date.now()

  const recordUsage = (success: boolean): Promise<void> =>
    recordConnectorUsage(deps.prisma, {
      attribution,
      event: {
        connectorType: 'mcp',
        connectorId: target.instanceId,
        target: CHAT_TOOL_NAME,
        operation: CHAT_TOOL_NAME,
        success,
        latencyMs: Date.now() - startedAt,
      },
    }).catch(() => {
      // Best-effort operational usage capture.
    })

  let result: ToolDispatchResult
  try {
    let transport = target.transport
    if (target.slug === DEEPSIGNAL_SLUG) {
      if (!deps.deepSignalMcpIdentity) {
        throw new Error('DeepSignal application identity is not configured.')
      }
      const identityHeaders = await deps.deepSignalMcpIdentity.requestHeaders(
        attribution,
        {
          audience: mcpTransportAudience(transport),
          toolCallId: `${context.run.id}:${CHAT_TOOL_NAME}`,
        },
      )
      transport = applyMcpRequestIdentity(transport, identityHeaders)
    }
    result = await callChat({ transport, args, meta: { 'nessie.works/a2ui': BASIC_CHAT_CAPABILITIES } })
  } catch (error) {
    await recordUsage(false)
    const message = error instanceof Error ? error.message : String(error)
    if (looksLikeAuthError(message)) {
      if (target.slug === DEEPSIGNAL_SLUG) {
        return {
          content: `${target.label} rejected Nessie's application credential.`,
          uiCards: [
            failedCard(
              target.slug,
              target.label,
              'The product application key must be repaired by an administrator.',
            ),
          ],
          runStatus: 'failed',
          agentStatus: 'error',
        }
      }
      return {
        content: `Your ${target.label} sign-in has expired. Reconnect ${target.label} to continue.`,
        uiCards: [needsSetupCard(target.slug, target.label, 'Reconnect to refresh your access.')],
        runStatus: 'completed',
        agentStatus: 'idle',
      }
    }
    return {
      content: `I couldn't reach ${target.label} just now.`,
      uiCards: [failedCard(target.slug, target.label, message.slice(0, 300))],
      runStatus: 'failed',
      agentStatus: 'error',
    }
  }

  await recordUsage(result.success)

  if (!result.success) {
    if (looksLikeAuthError(result.output)) {
      if (target.slug === DEEPSIGNAL_SLUG) {
        return {
          content: `${target.label} rejected Nessie's application credential.`,
          uiCards: [
            failedCard(
              target.slug,
              target.label,
              'The product application key must be repaired by an administrator.',
            ),
          ],
          runStatus: 'failed',
          agentStatus: 'error',
        }
      }
      return {
        content: `Your ${target.label} sign-in has expired. Reconnect ${target.label} to continue.`,
        uiCards: [needsSetupCard(target.slug, target.label, 'Reconnect to refresh your access.')],
        runStatus: 'completed',
        agentStatus: 'idle',
      }
    }
    return {
      content: `${target.label} returned an error for this request.`,
      uiCards: [failedCard(target.slug, target.label, result.output.slice(0, 300))],
      runStatus: 'failed',
      agentStatus: 'error',
    }
  }

  const parsed = parseChatToolResult(result.output)
  if (parsed.hostContextVersion !== 1) {
    return {
      content: 'format',
      agentFailureNotice: { key: 'format', provider: target.label },
      uiCards: [failedCard(target.slug, target.label, 'HOST_CONTEXT_VERSION_UNSUPPORTED')],
      runStatus: 'failed',
      agentStatus: 'error',
    }
  }
  if (parsed.conversationId) {
    await writeConversationId(
      deps,
      context.run.threadId,
      target.threadMetadata,
      target.slug,
      parsed.conversationId,
    ).catch(() => {
      // Losing the conversationId only costs continuity, never the reply.
    })
  }

  if (parsed.userTurnId) {
    await tagInboundUserMessage(deps, payload.messageId, {
      product: target.slug,
      conversationId: parsed.conversationId,
      turnId: parsed.userTurnId,
    }).catch(() => {
      // Best-effort: a missed tag only risks a one-time re-import on reopen.
    })
  }

  return {
    replyAvailable: parsed.reply.trim().length > 0,
    content: parsed.reply.trim().length > 0 ? parsed.reply : `(${target.label} returned no reply.)`,
    uiCards: mapChatResultToUiCards(target.slug, parsed),
    external: {
      product: target.slug,
      conversationId: parsed.conversationId,
      turnId: parsed.turnId,
    },
    runStatus: 'completed',
    agentStatus: 'idle',
  }
}
