import { selectedTeamIdOf } from '@nessie/db'
import type { Prisma, VoiceSession } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { readAssistantReplies } from '../../routes/voice-conversation.js'
import { postVoiceConversationMessage } from './voice-handoff-service.js'
import { loadRecentDelegationContextText } from './voice-transcript-batches.js'
import { hashToolArguments } from './voice-tools.js'

import type { RouteDeps } from '../../routes/types.js'

const DELEGATION_TOOL_NAME = 'gpt_live_delegation'
const DELEGATION_TIMEOUT_MS = 180_000
const POLL_INTERVAL_MS = 1_500

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

const checkPendingApproval = async (
  prisma: RouteDeps['prisma'],
  input: { organizationId: string; channelId: string; threadId: string; since: Date },
): Promise<{ hasApproval: boolean; summary: string }> => {
  const [openCard, pendingApproval] = await Promise.all([
    prisma.agentCard?.findFirst?.({
      where: {
        threadId: input.threadId,
        status: 'open',
        createdAt: { gte: input.since },
      },
      select: { id: true },
    }).catch(() => null),
    prisma.approvalRequest?.findFirst?.({
      where: {
        organizationId: input.organizationId,
        channelId: input.channelId,
        status: 'pending',
        createdAt: { gte: input.since },
      },
      select: { id: true, action: true, reason: true },
    }).catch(() => null),
  ])
  if (pendingApproval) {
    return {
      hasApproval: true,
      summary: `I have prepared an approval request in the chat for ${pendingApproval.action}. Please review and approve it in the chat before I proceed.`,
    }
  }
  if (openCard) {
    return {
      hasApproval: true,
      summary: 'I posted a card in the chat waiting for your confirmation. Let me know once you review it.',
    }
  }
  return { hasApproval: false, summary: '' }
}

/**
 * Handles GPT-Live `session.delegation.created` client delegation requests.
 *
 * `gpt-live-1.1` sends only a `delegationId` rather than the caller's request
 * text, so Nessie reads recent streamed transcript batches, posts a normal user
 * turn into the bound conversation (preserving permissions & approvals), records
 * the result keyed by `delegationId` so retries never repeat an action, and
 * emits the concise spoken result for `session.commentary.append`.
 */
export const handleVoiceDelegation = async (
  deps: Pick<
    RouteDeps,
    | 'buildChannelRealtimeScopes'
    | 'messageMemoryCaptureConfig'
    | 'personDisplays'
    | 'prisma'
    | 'realtimeHub'
    | 'sharedModelClient'
    | 'uoaIdentityDirectory'
  >,
  input: {
    actorContext: AuthorizedActionContext
    session: VoiceSession
    delegationId: string
    signal?: AbortSignal
    log: {
      error: (details: Record<string, unknown>, message: string) => void
      warn: (details: Record<string, unknown>, message: string) => void
    }
    onStatus: (status: 'working' | 'failed', detail?: string) => void
    onChatUpdated: (threadId: string) => void
    onResult: (content: string) => void
  },
): Promise<void> => {
  const { prisma } = deps
  const { session, delegationId } = input
  const argumentsHash = hashToolArguments({ delegationId })

  const claim = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
    const prior = await tx.voiceToolCall.findUnique({
      where: {
        voiceSessionId_providerCallId: { voiceSessionId: session.id, providerCallId: delegationId },
      },
    })
    if (prior) {
      const result = (prior.result ?? null) as Record<string, unknown> | null
      return {
        kind: prior.result === null ? 'pending' as const : 'replayed' as const,
        content: typeof result?.['content'] === 'string' ? result['content'] : null,
      }
    }
    await tx.voiceToolCall.create({
      data: {
        voiceSessionId: session.id,
        providerCallId: delegationId,
        toolName: DELEGATION_TOOL_NAME,
        argumentsHash,
      },
    })
    return { kind: 'claimed' as const, content: null }
  })

  if (claim.kind === 'replayed') {
    if (claim.content) input.onResult(claim.content)
    return
  }
  if (claim.kind === 'pending') {
    input.onStatus('working', 'Delegated task is already running.')
    return
  }

  let anchor: { createdAt: Date; messageId: string; rootMessageId: string }
  try {
    const promptText = await loadRecentDelegationContextText(prisma, session.id)
    const posted = await postVoiceConversationMessage(deps, {
      actorContext: input.actorContext,
      session,
      text: promptText,
      idempotencyKey: `delegation:${delegationId}`,
      log: input.log,
    })
    anchor = {
      createdAt: posted.createdAt,
      messageId: posted.messageId,
      rootMessageId: posted.rootMessageId,
    }
    input.onChatUpdated(session.threadId)
    input.onStatus('working')
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Could not run the delegated request.'
    await prisma.voiceToolCall.update({
      where: {
        voiceSessionId_providerCallId: { voiceSessionId: session.id, providerCallId: delegationId },
      },
      data: { result: { status: 'failed', content: detail } as Prisma.InputJsonValue },
    }).catch(() => undefined)
    input.onStatus('failed', detail)
    input.onResult(detail)
    return
  }

  const deadline = Date.now() + DELEGATION_TIMEOUT_MS
  const teamId = selectedTeamIdOf(input.actorContext.tenant)
  while (!input.signal?.aborted && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS, input.signal)
    if (input.signal?.aborted) return
    try {
      const [replies, approval] = await Promise.all([
        readAssistantReplies(prisma, {
          anchor: {
            createdAt: anchor.createdAt,
            id: anchor.messageId,
            rootMessageId: anchor.rootMessageId,
          },
          organizationId: session.organizationId,
          threadId: session.threadId,
          viewerUserId: session.userId,
          teamId,
          uoaIdentity: input.actorContext.actionContext.uoaIdentity,
          sourceActor: input.actorContext,
          personDisplays: deps.personDisplays,
        }),
        checkPendingApproval(prisma, {
          organizationId: session.organizationId,
          channelId: session.channelId,
          threadId: session.threadId,
          since: anchor.createdAt,
        }),
      ])

      const reply = replies.find((item) => item.text.trim().length > 0)
      const outcomeText = reply?.text.trim() || (approval.hasApproval ? approval.summary : '')
      if (outcomeText) {
        await prisma.voiceToolCall.update({
          where: {
            voiceSessionId_providerCallId: { voiceSessionId: session.id, providerCallId: delegationId },
          },
          data: { result: { status: 'completed', content: outcomeText } as Prisma.InputJsonValue },
        }).catch(() => undefined)
        input.onChatUpdated(session.threadId)
        input.onResult(outcomeText)
        return
      }
    } catch {
      // Transient read errors retry until deadline.
    }
  }
}
