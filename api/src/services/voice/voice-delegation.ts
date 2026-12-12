import { randomUUID } from 'node:crypto'
import { parseVoiceToolCalls, selectedTeamIdOf, type VoiceToolCallEntry } from '@nessie/db'
import type { Prisma, VoiceSession } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { readAssistantReplies } from '../../routes/voice-conversation.js'
import { mapMessageRecordWithAttachments, messageInclude } from '../message-read-model.js'
import { loadReadableCard } from '../agent-cards.js'
import { approvalVisibilityWhere } from '../approval-visibility.js'
import { VoiceSessionError } from './voice-session.js'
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
  input: { actorContext: AuthorizedActionContext; threadId: string; messageId: string; channelId: string },
): Promise<{ hasApproval: boolean; summary: string }> => {
  const run = { threadId: input.threadId, OR: [
    { triggerMessageId: input.messageId }, { drainedMessageIds: { has: input.messageId } },
  ] }
  const [openCard, pendingApproval] = await Promise.all([
    prisma.agentCard?.findFirst?.({
      where: {
        threadId: input.threadId,
        status: 'open',
        run,
      },
      select: { id: true },
    }).catch(() => null),
    prisma.approvalRequest?.findFirst?.({
      where: {
        organizationId: input.actorContext.tenant.organizationId,
        AND: [approvalVisibilityWhere(input.actorContext)],
        channelId: input.channelId,
        status: 'pending',
        run,
      },
      select: { id: true },
    }).catch(() => null),
  ])
  if (pendingApproval) {
    return {
      hasApproval: true,
      summary: 'Please review the approval request in the chat before I proceed.',
    }
  }
  if (openCard && await loadReadableCard(prisma, {
    cardId: openCard.id, organizationId: input.actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(input.actorContext.tenant), userId: input.actorContext.actor.actorId,
    uoaIdentity: input.actorContext.actionContext.uoaIdentity, sourceActor: input.actorContext,
  })) {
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
    currentActor: () => Promise<AuthorizedActionContext>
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
    const row = await tx.voiceSession.findUnique({ where: { id: session.id }, select: { toolCalls: true } })
    const calls = parseVoiceToolCalls(row?.toolCalls)
    const prior = calls.find((entry) => entry.providerCallId === delegationId)
    if (prior) {
      if (prior.toolName !== DELEGATION_TOOL_NAME || prior.argumentsHash !== argumentsHash) {
        throw new VoiceSessionError('VOICE_TOOL_CALL_MISMATCH',
          'That call id was already used with different arguments.', 409)
      }
      const result = (prior.result ?? null) as Record<string, unknown> | null
      return {
        kind: prior.result === null ? 'pending' as const : 'replayed' as const,
        replyId: typeof result?.['replyId'] === 'string' ? result['replyId'] : null,
      }
    }
    const nextCalls: VoiceToolCallEntry[] = [
      ...calls,
      {
        id: randomUUID(),
        providerCallId: delegationId,
        toolName: DELEGATION_TOOL_NAME,
        argumentsHash,
        result: null,
        createdAt: new Date().toISOString(),
      },
    ]
    await tx.voiceSession.update({
      where: { id: session.id },
      data: { toolCalls: nextCalls as unknown as Prisma.InputJsonValue },
    })
    return { kind: 'claimed' as const }
  })

  if (claim.kind === 'replayed') {
    const reply = claim.replyId && await prisma.message.findFirst({
      where: { id: claim.replyId, threadId: session.threadId, role: 'assistant', deletedAt: null },
      include: messageInclude,
    })
    const visible = reply && await mapMessageRecordWithAttachments(prisma, reply, {
      sourceActor: input.actorContext, personDisplays: deps.personDisplays, channelId: session.channelId,
      organizationId: session.organizationId, teamId: selectedTeamIdOf(input.actorContext.tenant),
      userId: session.userId, uoaIdentity: input.actorContext.actionContext.uoaIdentity,
    })
    input.onResult(visible && visible.content.trim() ? visible.content : 'Check the conversation for the latest update.')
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
    const detail = error instanceof VoiceSessionError ? error.message : 'Could not run the delegated request.'
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
      const row = await tx.voiceSession.findUnique({ where: { id: session.id }, select: { toolCalls: true } })
      const nextCalls = parseVoiceToolCalls(row?.toolCalls).map((entry) =>
        entry.providerCallId === delegationId ? { ...entry, result: { status: 'failed' } as Prisma.JsonValue } : entry,
      )
      await tx.voiceSession.update({
        where: { id: session.id },
        data: { toolCalls: nextCalls as unknown as Prisma.InputJsonValue },
      })
    }).catch(() => undefined)
    input.onStatus('failed', detail)
    input.onResult(detail)
    return
  }

  const deadline = Date.now() + DELEGATION_TIMEOUT_MS
  while (!input.signal?.aborted && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS, input.signal)
    if (input.signal?.aborted) return
    try {
      const actorContext = await input.currentActor()
      if (input.signal?.aborted) return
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
          teamId: selectedTeamIdOf(actorContext.tenant),
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          sourceActor: actorContext,
          personDisplays: deps.personDisplays,
        }),
        checkPendingApproval(prisma, {
          actorContext,
          channelId: session.channelId,
          threadId: session.threadId,
          messageId: anchor.messageId,
        }),
      ])

      const reply = replies.find((item) => item.text.trim().length > 0)
      const outcomeText = reply?.text.trim() || (approval.hasApproval ? approval.summary : '')
      if (outcomeText && !input.signal?.aborted) {
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
          const row = await tx.voiceSession.findUnique({ where: { id: session.id }, select: { toolCalls: true } })
          const nextCalls = parseVoiceToolCalls(row?.toolCalls).map((entry) =>
            entry.providerCallId === delegationId
              ? { ...entry, result: { status: 'completed', replyId: reply?.messageId ?? null } as Prisma.JsonValue }
              : entry,
          )
          await tx.voiceSession.update({
            where: { id: session.id },
            data: { toolCalls: nextCalls as unknown as Prisma.InputJsonValue },
          })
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
