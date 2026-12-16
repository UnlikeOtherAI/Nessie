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
import { claimTranscript, legacyDisconnect, ownsTranscript, type TranscriptSnapshot } from './voice-transcript-claim.js'
import { compactCallTranscript } from './voice-compaction.js'
import { requireVoiceThreadWriteAccess } from './voice-record-access.js'
import {
  callMetadata,
  renderCallSummary,
  renderCompactedCallSummary,
  renderTranscriptMarkdown,
} from './voice-transcript.js'

import type { RouteDeps } from '../../routes/types.js'

export type TranscriptBatchDeps = Pick<
  RouteDeps,
  | 'prisma'
  | 'fileService'
  | 'personDisplays'
  | 'sharedModelClient'
  | 'realtimeHub'
  | 'buildChannelRealtimeScopes'
  | 'messageMemoryCaptureConfig'
>

export type TranscriptBatchLog = {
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
    snapshot: TranscriptSnapshot
    lines: VoiceTranscriptLine[]
    durationMs: number
    partial: boolean
    finalize: boolean
    endedFor?: 'credits_exhausted' | undefined
    log: TranscriptBatchLog
  },
): Promise<{ messageId: string | null; partial: boolean; complete: boolean; alreadyFinalized?: boolean }> => {
  const { prisma, fileService, sharedModelClient } = deps
  const { snapshot, lines, durationMs, partial, finalize } = input
  const { session } = snapshot

  if (lines.length === 0) {
    const complete = snapshot.claim && await prisma.voiceSession.updateMany({
      where: { id: session.id, transcriptComplete: false, transcriptClaim: { path: ['id'], equals: snapshot.claim.id } },
      data: { transcriptComplete: !partial, status: 'ended', endedAt: session.endedAt ?? new Date(),
        transcriptClaim: partial
          ? { ...snapshot.claim, published: true, expires: Number.MAX_SAFE_INTEGER } : Prisma.DbNull },
    })
    return { messageId: session.transcriptMessageId ?? null, partial, complete: complete?.count === 1 }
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
      modelClient: snapshot.compact ? sharedModelClient : null,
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
  let previousAttachment = snapshot.claim?.attachmentId
  let createdNewMessage = false
  let superseded = false
  let complete = false

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
      const latest = await tx.voiceSession.findUniqueOrThrow({
        where: { id: session.id, organizationId: session.organizationId, userId: session.userId,
          agentId: session.agentId, channelId: session.channelId, threadId: session.threadId },
      })
      // Older disconnect writers can set the bit without clearing our claim.
      // Only the final owner may replace their partial message and attachment.
      const legacy = await legacyDisconnect(tx, latest)
      complete = latest.transcriptComplete && !legacy
      if (complete || (legacy && !snapshot.claim?.final) || !await ownsTranscript(tx, latest, snapshot)) {
        superseded = true
        messageId = latest.transcriptMessageId
        return
      }
      previousAttachment = legacy?.transcriptAttachmentId ?? previousAttachment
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
          ...(snapshot.claim ? {
            transcriptClaim: partial
              ? { ...snapshot.claim, published: true, attachmentId, expires: Number.MAX_SAFE_INTEGER } : Prisma.DbNull,
            transcriptComplete: !partial, status: 'ended', endedAt: latest.endedAt ?? new Date(),
          } : {}),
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
    if (!attachmentId) throw error
    // A dropped COMMIT acknowledgement is indistinguishable from rollback
    // until the publishing transaction releases its session lock. Leave the
    // bytes intact if readback itself fails or ownership is ambiguous.
    const upload = attachmentId
    const binding = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
      return tx.attachment.findFirst({
        where: { id: upload, organizationId: session.organizationId }, select: { messageId: true },
      })
    })
    if (binding?.messageId === null) {
      await fileService.delete(upload, session.organizationId, attribution).catch(() => undefined)
    }
    if (!messageId || binding?.messageId !== messageId) throw error
  }

  // Files are immutable. Keep the previous attachment readable until its
  // replacement has committed, then retire just the losing upload.
  const obsolete = superseded ? attachmentId : previousAttachment
  if (obsolete) await fileService.delete(obsolete, session.organizationId, attribution)
    .catch(err => input.log.warn({ err }, 'Could not remove superseded voice transcript'))
  if (superseded) {
    return { messageId, partial, complete, alreadyFinalized: true }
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

export const saveSnapshot = async (deps: TranscriptBatchDeps, snapshot: TranscriptSnapshot, input: {
  actorContext: AuthorizedActionContext; log: TranscriptBatchLog
  durationMs?: number; endedFor?: 'credits_exhausted' | undefined
}) => {
  const { session, batches, claim } = snapshot
  const merged = mergeBatchFragmentsToLines(batches)
  try {
    return await persistTranscriptRecord(deps, {
      actorContext: input.actorContext, snapshot, lines: merged.lines,
      durationMs: claim?.durationMs ?? input.durationMs
        ?? Math.max(merged.maxEndMs, Date.now() - session.startedAt.getTime()),
      partial: !claim?.final, finalize: Boolean(claim),
      endedFor: claim?.final ? claim.endedFor : undefined, log: input.log,
    })
  } catch (error) {
    // Compare the entire lease. Publication keeps its ID but adds the
    // attachment and published flag, even when the commit response is lost.
    if (claim) await deps.prisma.voiceSession.updateMany({
      where: { id: session.id, transcriptClaim: { equals: claim } },
      data: { transcriptClaim: { ...claim, expires: 0 } },
    })
    throw error
  }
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

  const state = await claimTranscript(prisma, input.session.id, input.actorContext.tenant.teamId!, input)
  if (!state.batches.length) return {
    batchNumber: input.batchNumber, complete: state.session.transcriptComplete,
    partial: !state.session.transcriptComplete, messageId: state.session.transcriptMessageId,
  }
  const persisted = await saveSnapshot(deps, state, input)
  return {
    batchNumber: input.batchNumber,
    complete: persisted.complete && state.claim?.final === true,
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
  try {
    await requireVoiceThreadWriteAccess(prisma, input.actorContext, session, 'assistant')
  } catch {
    return { finalized: false, messageId: session.transcriptMessageId ?? null }
  }

  const snapshot = await claimTranscript(prisma, session.id, input.actorContext.tenant.teamId!)
  if (!snapshot.claim) return { finalized: false, messageId: snapshot.session.transcriptMessageId }
  const result = await saveSnapshot(deps, snapshot, input)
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
