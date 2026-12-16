import { Readable } from 'node:stream'

import { Prisma, type PrismaClient, type VoiceSession } from '@prisma/client'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  VoiceTranscriptFragmentSchema,
  type AuthorizedActionContext,
  type MessageRole,
  type VoiceTranscriptFragment,
  type VoiceTranscriptLine,
} from '@nessie/schemas'

import { publishMessageNew } from '../message-delivery.js'
import { organizationPersonNames } from '../organization-person-names.js'
import { compactCallTranscript } from './voice-compaction.js'
import { requireVoiceThreadWriteAccess } from './voice-record-access.js'
import {
  callMetadata,
  renderCallSummary,
  renderCompactedCallSummary,
  renderTranscriptMarkdown,
} from './voice-transcript.js'

import type { RouteDeps } from '../../routes/types.js'

type TranscriptBatchDeps = Pick<
  RouteDeps,
  | 'prisma'
  | 'fileService'
  | 'personDisplays'
  | 'sharedModelClient'
  | 'realtimeHub'
  | 'buildChannelRealtimeScopes'
  | 'messageMemoryCaptureConfig'
>

type TranscriptBatchLog = {
  warn: (details: Record<string, unknown>, message: string) => void
  error: (details: Record<string, unknown>, message: string) => void
}

const joinFragmentText = (left: string, right: string): string => {
  const a = left.trimEnd()
  const b = right.trimStart()
  if (!a) return b
  if (!b) return a
  if (/^[.,!?;:'’)\]}]/u.test(b) || /^['’]/.test(b)) return `${a}${b}`
  return `${a} ${b}`
}

export const mergeBatchFragmentsToLines = (
  batches: ReadonlyArray<{ lines: unknown }>,
): { lines: VoiceTranscriptLine[]; maxEndMs: number } => {
  const fragments: VoiceTranscriptFragment[] = []
  let maxEndMs = 0
  for (const batch of batches) {
    const parsed = VoiceTranscriptFragmentSchema.array().safeParse(batch.lines)
    if (!parsed.success) continue
    for (const item of parsed.data) {
      fragments.push(item)
      if (item.endMs > maxEndMs) maxEndMs = item.endMs
    }
  }
  fragments.sort((a, b) => a.startMs - b.startMs)
  const merged: VoiceTranscriptLine[] = []
  for (const item of fragments) {
    const text = item.text.trim()
    if (!text) continue
    const prev = merged.at(-1)
    if (prev && prev.speaker === item.speaker) {
      prev.text = joinFragmentText(prev.text, text)
    } else {
      merged.push({ speaker: item.speaker, text, atMs: item.startMs })
    }
  }
  return { lines: merged, maxEndMs }
}

const announceCallMessage = async (
  deps: RouteDeps,
  input: {
    agentId: string
    channelId: string
    messageId: string
    organizationId: string
    role: MessageRole
    threadId: string
    log: { error: (details: Record<string, unknown>, message: string) => void }
  },
): Promise<void> => {
  try {
    const channel = await deps.prisma.channel.findFirst({
      where: { id: input.channelId, organizationId: input.organizationId },
      select: { id: true, organizationId: true, systemChannelType: true, visibility: true },
    })
    if (!channel) return
    await publishMessageNew(deps, {
      channel,
      message: {
        agentId: input.agentId,
        content: 'Voice call',
        id: input.messageId,
        role: input.role,
      },
      threadId: input.threadId,
    })
  } catch (error) {
    input.log.error({ err: error, messageId: input.messageId }, 'voice_call_batch_publish_failed')
  }
}

const persistTranscriptRecord = async (
  deps: TranscriptBatchDeps,
  input: {
    actorContext: AuthorizedActionContext
    session: VoiceSession
    lines: VoiceTranscriptLine[]
    durationMs: number
    partial: boolean
    finalize: boolean
    endedFor?: 'credits_exhausted' | undefined
    log: TranscriptBatchLog
  },
): Promise<{ messageId: string | null; partial: boolean; complete: boolean; alreadyFinalized?: boolean }> => {
  const { prisma, fileService, sharedModelClient } = deps
  const { session, lines, durationMs, partial, finalize } = input

  if (lines.length === 0) {
    if (finalize) {
      await prisma.voiceSession.updateMany({
        where: { id: session.id, transcriptComplete: false },
        data: { transcriptComplete: true, status: 'ended', endedAt: session.endedAt ?? new Date() },
      })
    }
    return { messageId: session.transcriptMessageId ?? null, partial, complete: finalize }
  }

  const teamId = input.actorContext.tenant.teamId
  const [agent, people] = await Promise.all([
    prisma.agent.findUnique({ where: { id: session.agentId }, select: { name: true, agentKind: true } }),
    teamId
      ? organizationPersonNames(prisma, {
        organizationId: session.organizationId,
        teamId,
        uoaIdentity: input.actorContext.actionContext.uoaIdentity,
      }, deps.personDisplays)([session.userId])
      : Promise.resolve(new Map<string, string>()),
  ])

  const agentKind = agent?.agentKind ?? 'shared'
  const agentName = agent?.name ?? 'Agent'
  const userDisplayName = people.get(session.userId) ?? 'You'

  let content: string
  let compacted = false
  let attachmentId: string | null = null

  const attribution = attributionFromActorContext(input.actorContext, {
    agentId: session.agentId,
    agentKind,
    systemComponent: 'voice-call',
  })

  if (finalize) {
    const summary = await compactCallTranscript({
      agentName,
      lines,
      modelClient: sharedModelClient,
      usage: attributionFromActorContext(input.actorContext, {
        agentId: session.agentId,
        agentKind,
        systemComponent: 'voice-call-compaction',
      }),
      userDisplayName,
      onFailure: (err) => input.log.warn({ err }, 'voice compaction failed; recording verbatim'),
    })
    compacted = summary !== null
    content = summary
      ? renderCompactedCallSummary({ compaction: summary, durationMs, turnCount: lines.length, partial })
      : renderCallSummary({ durationMs, lines, partial })

    const stamp = session.startedAt.toISOString().slice(0, 19).replace(/[:T]/gu, '-')
    const filename = partial ? `voice-call-${stamp}-partial.md` : `voice-call-${stamp}.md`
    const stored = await fileService.store({
      attribution,
      organizationId: session.organizationId,
      uploaderId: session.userId,
      filename,
      mime: 'text/markdown',
      body: Readable.from([
        Buffer.from(
          renderTranscriptMarkdown({
            agentName,
            durationMs,
            lines,
            startedAt: session.startedAt,
            userDisplayName,
            partial,
          }),
          'utf8',
        ),
      ]),
    })
    attachmentId = stored.attachment.id
  } else {
    content = renderCallSummary({ durationMs, lines, partial: true })
  }

  const metadata = callMetadata({
    compacted,
    durationMs,
    partial,
    endedFor: input.endedFor,
    session,
    transcriptAttachmentId: attachmentId,
    turnCount: lines.length,
  })

  let messageId = session.transcriptMessageId
  let createdNewMessage = false
  let alreadyFinalized = false

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
      const latest = await tx.voiceSession.findUniqueOrThrow({
        where: { id: session.id, organizationId: session.organizationId, userId: session.userId,
          agentId: session.agentId, channelId: session.channelId, threadId: session.threadId },
        select: { transcriptMessageId: true, transcriptComplete: true, endedAt: true },
      })
      if (latest.transcriptComplete) {
        alreadyFinalized = true
        messageId = latest.transcriptMessageId
        return
      }
      if (latest.transcriptMessageId) {
        await tx.message.update({
          where: { id: latest.transcriptMessageId, threadId: session.threadId, agentId: session.agentId,
            role: 'assistant', deletedAt: null },
          data: { content, metadata },
        })
        messageId = latest.transcriptMessageId
      } else {
        const created = await tx.message.create({
          data: {
            threadId: session.threadId,
            agentId: session.agentId,
            role: 'assistant',
            content,
            metadata,
          },
        })
        messageId = created.id
        createdNewMessage = true
      }

      await tx.voiceSession.update({
        where: { id: session.id },
        data: {
          transcriptMessageId: messageId,
          ...(finalize ? { transcriptComplete: true, status: 'ended', endedAt: latest.endedAt ?? new Date() } : {}),
        },
      })
      if (attachmentId && messageId) {
        await tx.attachment.update({
          where: { id: attachmentId },
          data: { messageId },
        })
      }
    })
  } catch (error) {
    if (attachmentId) {
      await fileService.delete(attachmentId, session.organizationId, attribution).catch(() => undefined)
    }
    throw error
  }

  if (alreadyFinalized) {
    // A concurrent disconnect or final batch won the session lock. Keep its
    // attachment and discard only the unused copy this attempt staged.
    if (attachmentId) await fileService.delete(attachmentId, session.organizationId, attribution)
    return { messageId, partial, complete: true, alreadyFinalized }
  }
  if (createdNewMessage && messageId) {
    await announceCallMessage(deps as RouteDeps, {
      agentId: session.agentId,
      channelId: session.channelId,
      log: input.log,
      messageId,
      organizationId: session.organizationId,
      role: 'assistant',
      threadId: session.threadId,
    })
  }

  return { messageId, partial, complete: finalize }
}

/**
 * Records a numbered transcript batch, streams an incremental transcript message
 * into the bound chat, and finalizes the `.md` attachment when `final: true`.
 */
export const recordVoiceTranscriptBatch = async (
  deps: TranscriptBatchDeps,
  input: {
    actorContext: AuthorizedActionContext
    session: VoiceSession
    batchNumber: number
    lines: VoiceTranscriptFragment[]
    final?: boolean
    durationMs?: number
    endedFor?: 'credits_exhausted' | undefined
    log: TranscriptBatchLog
  },
): Promise<{ batchNumber: number; complete: boolean; partial: boolean; messageId: string | null }> => {
  const { prisma } = deps
  await requireVoiceThreadWriteAccess(prisma, input.actorContext, input.session, 'assistant')

  const state = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${input.session.id}::uuid FOR UPDATE`
    const current = await tx.voiceSession.findUniqueOrThrow({ where: { id: input.session.id } })
    if (current.transcriptComplete) {
      return { alreadyComplete: true as const, session: current, batches: [] as Array<{ lines: unknown }> }
    }
    await tx.voiceTranscriptBatch.upsert({
      where: {
        voiceSessionId_batchNumber: {
          voiceSessionId: input.session.id,
          batchNumber: input.batchNumber,
        },
      },
      create: {
        voiceSessionId: input.session.id,
        batchNumber: input.batchNumber,
        lines: input.lines as unknown as Prisma.InputJsonValue,
      },
      update: {},
    })
    const updatedSession = await tx.voiceSession.update({
      where: { id: input.session.id },
      data: {
        lastTranscriptBatch: Math.max(current.lastTranscriptBatch, input.batchNumber),
      },
    })
    const batches = await tx.voiceTranscriptBatch.findMany({
      where: { voiceSessionId: input.session.id },
      orderBy: { batchNumber: 'asc' },
      select: { lines: true },
    })
    return { alreadyComplete: false as const, session: updatedSession, batches }
  })

  if (state.alreadyComplete) {
    return {
      batchNumber: input.batchNumber,
      complete: true,
      partial: false,
      messageId: state.session.transcriptMessageId ?? null,
    }
  }

  const merged = mergeBatchFragmentsToLines(state.batches)
  const durationMs = input.durationMs ?? Math.max(
    merged.maxEndMs,
    Date.now() - state.session.startedAt.getTime(),
  )
  const finalize = input.final === true
  const persisted = await persistTranscriptRecord(deps, {
    actorContext: input.actorContext,
    session: state.session,
    lines: merged.lines,
    durationMs,
    partial: !finalize,
    finalize,
    endedFor: finalize ? input.endedFor : undefined,
    log: input.log,
  })
  return {
    batchNumber: input.batchNumber,
    complete: persisted.complete,
    partial: persisted.partial,
    messageId: persisted.messageId,
  }
}

/**
 * Materializes saved transcript batches as a `partial` record if the app
 * disconnects before sending the final batch.
 */
export const finalizeInterruptedVoiceTranscript = async (
  deps: TranscriptBatchDeps,
  input: {
    actorContext: AuthorizedActionContext
    sessionId: string
    log: TranscriptBatchLog
  },
): Promise<{ finalized: boolean; messageId: string | null }> => {
  const { prisma } = deps
  const session = await prisma.voiceSession.findUnique({ where: { id: input.sessionId } })
  if (!session || session.transcriptComplete) {
    return { finalized: false, messageId: session?.transcriptMessageId ?? null }
  }
  const batches = await prisma.voiceTranscriptBatch.findMany({
    where: { voiceSessionId: session.id },
    orderBy: { batchNumber: 'asc' },
    select: { lines: true },
  })
  if (batches.length === 0) {
    await prisma.voiceSession.updateMany({
      where: { id: session.id, status: 'active' },
      data: { status: 'ended', endedAt: new Date() },
    })
    return { finalized: false, messageId: session.transcriptMessageId ?? null }
  }

  try {
    await requireVoiceThreadWriteAccess(prisma, input.actorContext, session, 'assistant')
  } catch {
    return { finalized: false, messageId: session.transcriptMessageId ?? null }
  }

  const merged = mergeBatchFragmentsToLines(batches)
  const durationMs = Math.max(merged.maxEndMs, Date.now() - session.startedAt.getTime())
  const result = await persistTranscriptRecord(deps, {
    actorContext: input.actorContext,
    session,
    lines: merged.lines,
    durationMs,
    partial: true,
    finalize: true,
    log: input.log,
  })
  return { finalized: result.complete && !result.alreadyFinalized, messageId: result.messageId }
}

/** Reads recent user turns from saved batches to fulfill a GPT-Live client delegation. */
export const loadRecentDelegationContextText = async (
  prisma: PrismaClient,
  voiceSessionId: string,
): Promise<string> => {
  const batches = await prisma.voiceTranscriptBatch.findMany({
    where: { voiceSessionId },
    orderBy: { batchNumber: 'asc' },
    select: { lines: true },
  })
  const merged = mergeBatchFragmentsToLines(batches).lines
  if (merged.length === 0) {
    return 'Respond to the caller’s latest request from the active live voice call.'
  }
  const tail = merged.slice(-6)
  const lastUser = [...tail].reverse().find((line) => line.speaker === 'user')
  if (tail.length <= 1 || (lastUser && lastUser.text.length >= 24 && tail.at(-1)?.speaker === 'user')) {
    return lastUser?.text ?? tail.map((l) => `${l.speaker === 'user' ? 'User' : 'Assistant'}: ${l.text}`).join('\n')
  }
  return tail
    .map((line) => `${line.speaker === 'user' ? 'Caller' : 'Assistant'}: ${line.text}`)
    .join('\n')
}
