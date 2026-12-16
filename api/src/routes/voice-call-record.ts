import { routeParams } from '../lib/request-input.js'
import { requireVoiceThreadWriteAccess } from '../services/voice/voice-record-access.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import type { FastifyInstance, RouteShorthandOptions } from 'fastify'

import { SubmitVoiceTranscriptRequestSchema, type MessageRole } from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { closeOpenAiVoiceLedgerSession, endVoiceSession } from '../services/voice/voice-session.js'
import { requireRecordableSession } from '../services/voice/voice-session-access.js'
import { VoiceSessionError } from '../services/voice/voice-session-caps.js'
import {
  assertTranscriptPlausible,
  writeVoiceCallRecord,
} from '../services/voice/voice-transcript.js'
import {
  finalizeInterruptedVoiceTranscript,
  recordVoiceTranscriptBatch,
} from '../services/voice/voice-transcript-batches.js'
import { legacyDisconnect } from '../services/voice/voice-transcript-claim.js'
import { sendVoiceError } from './voice-route-errors.js'

import type { RouteDeps } from './types.js'

/**
 * What a call leaves behind.
 *
 * A call is unreproducible, so this route's whole job is that the record
 * survives everything that can go wrong around it: the summariser, the
 * storage backend, a second tab racing the hang-up. The message is written in
 * the assistant's voice with the verbatim transcript attached as a file, and
 * the set-once transcript slot on the session is what makes it exactly one
 * record no matter how many clients submit it.
 */
export const registerVoiceCallRecordRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  /** The voice-credential scope marker, granted by the subsystem's front door. */
  duringACall: RouteShorthandOptions,
): void => {
  const { prisma, fileService, requireActorContext, requireUserActor } = deps

  app.post('/api/v1/messaging/voice/sessions/:sessionId/transcript', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')

    const body = parseInput(SubmitVoiceTranscriptRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      // Not `requireActiveSession`: a client that died mid-call submits its
      // record on a later launch, by which point the call may have been ended
      // by its duration cap or another tab.
      const session = await requireRecordableSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })
      const authorizeWrite = async () => {
        await requireVoiceThreadWriteAccess(prisma, actorContext, session, 'assistant')
      }
      await authorizeWrite()
      if ((session.transcriptComplete && !await legacyDisconnect(prisma, session))
        || (session.transcriptMessageId && session.lastTranscriptBatch === 0)) {
        throw new VoiceSessionError('VOICE_TRANSCRIPT_ALREADY_RECORDED', 'This call already has a record.', 409)
      }
      assertTranscriptPlausible(session, body.lines)

      if (session.transcriptMessageId && session.lastTranscriptBatch > 0) {
        const finalized = await recordVoiceTranscriptBatch(deps, {
          actorContext,
          session,
          batchNumber: session.lastTranscriptBatch + 1,
          lines: body.lines.map((item) => ({
            speaker: item.speaker,
            text: item.text,
            startMs: item.atMs,
            endMs: item.atMs,
          })),
          final: true,
          durationMs: body.durationMs,
          endedFor: body.endedFor,
          log: request.log,
        })
        await closeOpenAiVoiceLedgerSession(prisma, {
          actorContext,
          ledgerIdentity: deps.ledgerIdentity,
          session,
        })
        return reply.code(201).send(createApiResponse({ messageId: finalized.messageId }))
      }

      const [agent, people] = await Promise.all([
        prisma.agent.findUnique({ where: { id: session.agentId },
          select: { name: true, agentKind: true } }),
        organizationPersonNames(prisma, { organizationId: session.organizationId,
          teamId: actorContext.tenant.teamId!, uoaIdentity: actorContext.actionContext.uoaIdentity },
        deps.personDisplays)([session.userId]),
      ])

      const record = await writeVoiceCallRecord(prisma, {
        actorContext,
        authorizeWrite,
        agentKind: agent?.agentKind ?? 'shared',
        agentName: agent?.name ?? 'Agent',
        durationMs: body.durationMs,
        endedFor: body.endedFor,
        fileService,
        lines: body.lines,
        // Null on a deployment with no model service. The record is written
        // either way — compaction is the nicety, not the record.
        modelClient: deps.sharedModelClient,
        onCompactionFailure: (err) =>
          request.log.warn({ err }, 'voice compaction failed; recording verbatim'),
        // Leaked bytes and an over-counted storage ledger. Nothing else would
        // ever report it, and the request itself fails for its own reason.
        onTranscriptCleanupFailure: (err) =>
          request.log.error({ err }, 'voice transcript bytes could not be freed'),
        session,
        userDisplayName: people.get(session.userId) ?? 'You',
      })

      await closeOpenAiVoiceLedgerSession(prisma, {
        actorContext,
        ledgerIdentity: deps.ledgerIdentity,
        session,
      })

      await publishCallRecord(deps, {
        agentId: session.agentId,
        channelId: session.channelId,
        log: request.log,
        messageId: record.messageId,
        organizationId: session.organizationId,
        role: record.role,
        threadId: session.threadId,
      })

      return reply.code(201).send(createApiResponse({ messageId: record.messageId }))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  app.post('/api/v1/messaging/voice/sessions/:sessionId/end', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')

    const session = await prisma.voiceSession.findFirst({
      where: {
        id: sessionId,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      },
    })
    if (!session) {
      return sendApiError(reply, 404, 'VOICE_SESSION_NOT_FOUND', 'Call not found.')
    }
    await endVoiceSession(prisma, session.id)
    await finalizeInterruptedVoiceTranscript(deps, {
      actorContext,
      sessionId: session.id,
      log: request.log,
    }).catch(() => undefined)
    await closeOpenAiVoiceLedgerSession(prisma, {
      actorContext,
      ledgerIdentity: deps.ledgerIdentity,
      session,
    })
    return reply.code(204).send()
  })
}

/**
 * Announces the call record so an open feed shows it without a refetch.
 *
 * Best-effort: the message row is the record of truth, and a dropped event
 * costs a refresh rather than the record.
 */
const publishCallRecord = async (
  deps: RouteDeps,
  input: {
    agentId: string
    channelId: string
    log: { error: (details: Record<string, unknown>, message: string) => void }
    messageId: string
    organizationId: string
    role: MessageRole
    threadId: string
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
        // The record's own body is a call summary the feed fetches; the
        // announcement only says a call landed.
        content: 'Voice call',
        id: input.messageId,
        role: input.role,
      },
      threadId: input.threadId,
    })
  } catch (error) {
    // The feed refetches on its own, so a missed event is not worth failing the
    // request on — but it is worth knowing about: a silently discarded
    // announcement is how an invalid `role` went unnoticed here for months.
    input.log.error({ err: error, messageId: input.messageId }, 'voice_call_record_publish_failed')
  }
}
