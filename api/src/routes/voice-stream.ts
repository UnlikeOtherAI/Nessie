import { routeParams } from '../lib/request-input.js'
import { requireVoiceOccurrence } from '../services/voice/voice-occurrence.js'
import { selectedTeamIdOf } from '@nessie/db'
import type { VoiceSession } from '@prisma/client'
import type { FastifyInstance, RouteShorthandOptions } from 'fastify'
import {
  VoiceStreamClientFrameSchema,
  VoiceSendToAssistantRequestSchema,
  type AuthorizedActionContext,
  type VoiceStreamServerFrame,
} from '@nessie/schemas'

import { relayVoiceUsage } from '../services/voice/ledger-gemini-live.js'
import { isOpenAiVoiceModel, relayOpenAiLiveUsage } from '../services/voice/ledger-openai-live.js'
import { handleVoiceDelegation } from '../services/voice/voice-delegation.js'
import { postVoiceConversationMessage } from '../services/voice/voice-handoff-service.js'
import { closeOpenAiVoiceLedgerSession, endVoiceSession } from '../services/voice/voice-session.js'
import {
  requireActiveSession,
  requireRecordableSession,
  resolveVoiceUsageGeneration,
  voiceSessionBillingContext,
} from '../services/voice/voice-session-access.js'
import { VoiceSessionError } from '../services/voice/voice-session-caps.js'
import { runVoiceToolCall } from '../services/voice/voice-tools.js'
import {
  finalizeInterruptedVoiceTranscript,
  recordVoiceTranscriptBatch,
} from '../services/voice/voice-transcript-batches.js'
import { requireVoiceThreadReadAccess } from '../services/voice/voice-record-access.js'
import { readVoiceStreamActor } from './voice-stream-access.js'
import { readAssistantReplies } from '../services/voice/voice-replies.js'

import type { RouteDeps } from './types.js'

const RAW_AUDIO_KEYS = new Set(['audio', 'pcm', 'audioBase64', 'audioData', 'realtimeInput'])
const TOOL_REPLY_TIMEOUT_MS = 180_000
const VOICE_WS_PING_INTERVAL_MS = 30_000
const VOICE_WS_MAX_MISSED_PONGS = 2
const VOICE_WS_FRAME_WINDOW_MS = 10_000
const VOICE_WS_MAX_FRAMES_PER_WINDOW = 120
const VOICE_WS_MAX_WATCHERS = 8

const containsRawAudio = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  return Object.keys(payload).some((key) => RAW_AUDIO_KEYS.has(key))
}

const watchToolReplies = async (
  deps: RouteDeps,
  input: {
    currentActor: () => Promise<AuthorizedActionContext>
    anchor: { createdAt: Date; id: string; rootMessageId: string | null }
    session: VoiceSession
    signal: AbortSignal
    onReply: (text: string) => void
  },
): Promise<void> => {
  const deadline = Date.now() + TOOL_REPLY_TIMEOUT_MS
  while (!input.signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    if (input.signal.aborted) return
    try {
      const actor = await input.currentActor()
      if (input.signal.aborted) return
      const replies = await readAssistantReplies(deps.prisma, {
        anchor: input.anchor,
        organizationId: input.session.organizationId,
        threadId: input.session.threadId,
        viewerUserId: input.session.userId,
        teamId: selectedTeamIdOf(actor.tenant),
        uoaIdentity: actor.actionContext.uoaIdentity,
        sourceActor: actor,
        personDisplays: deps.personDisplays,
      })
      const reply = replies.find((item) => item.text.trim().length > 0)
      if (reply && !input.signal.aborted) {
        input.onReply(reply.text)
        return
      }
    } catch {
      // Transient poll errors retry until deadline.
    }
  }
}

/**
 * Authenticated app-to-Nessie WebSocket kept open during a live voice call.
 *
 * Strictly rejects any binary or raw audio frames. Carries only numbered,
 * acknowledged transcript batches, GPT-Live client delegation events,
 * Gemini tool calls/results, usage reports, and clean call closure.
 */
export const registerVoiceStreamRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
  duringACall: RouteShorthandOptions,
): void => {
  const { ledgerIdentity, prisma } = deps

  app.get('/api/v1/messaging/voice/sessions/:sessionId/stream', {
    ...duringACall,
    config: { ...(duringACall.config ?? {}), websocketToken: true },
    websocket: true,
  }, async (socket, request) => {
    const initialActor = request.actorContext
    if (!initialActor || initialActor.actor.actorType !== 'user') {
      socket.close(4001, 'Authentication required')
      return
    }
    const { sessionId } = routeParams(request.params, 'sessionId')

    const owner = { organizationId: initialActor.tenant.organizationId, sessionId, userId: initialActor.actor.actorId }
    let initialSession: VoiceSession
    let billingContext: AuthorizedActionContext
    try {
      initialSession = await requireActiveSession(prisma, owner)
      await requireVoiceThreadReadAccess(prisma, initialActor, initialSession)
      billingContext = await voiceSessionBillingContext(prisma, initialActor, initialSession)
    } catch {
      socket.close(4004, 'Voice session unavailable')
      return
    }

    const abortController = new AbortController()
    let finalizedCleanly = false
    const frameTimes: number[] = []
    const activeWatchers = new Set<string>()
    let missedPongs = 0
    socket.on?.('pong', () => { missedPongs = 0 })
    const livenessInterval = typeof socket.ping === 'function' ? setInterval(() => {
      if (socket.readyState !== socket.OPEN) return
      if (missedPongs >= VOICE_WS_MAX_MISSED_PONGS) {
        abortController.abort()
        if (typeof socket.terminate === 'function') socket.terminate()
        else socket.close(4002, 'Connection unresponsive')
        return
      }
      missedPongs += 1
      try { socket.ping() } catch { /* close handler fires on dropped socket */ }
    }, VOICE_WS_PING_INTERVAL_MS) : null
    livenessInterval?.unref()

    const currentActor = async (): Promise<AuthorizedActionContext> => {
      const actor = await readVoiceStreamActor(deps, request)
      if (!actor || actor.actor.actorType !== 'user' || actor.actor.actorId !== owner.userId
        || actor.tenant.organizationId !== owner.organizationId || actor.tenant.teamId !== initialActor.tenant.teamId) {
        abortController.abort()
        socket.close(4001, 'Authentication required')
        throw new VoiceSessionError('AUTH_REQUIRED', 'Authentication required.', 401)
      }
      return actor
    }

    const currentConversationActor = async () => {
      const actor = await currentActor()
      await requireActiveSession(prisma, owner)
      await requireVoiceOccurrence(prisma, actor, initialSession)
      await requireVoiceThreadReadAccess(prisma, actor, initialSession)
      return actor
    }

    const sendFrame = (frame: VoiceStreamServerFrame): void => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(frame))
      }
    }

    sendFrame({
      type: 'ready',
      voiceSessionId: initialSession.id,
      lastTranscriptBatch: initialSession.lastTranscriptBatch,
    })

    const handleMessage = async (rawMessage: Buffer | ArrayBuffer | Buffer[], isBinary: boolean): Promise<void> => {
      missedPongs = 0
      const now = Date.now()
      while (frameTimes.length > 0 && now - frameTimes[0]! > VOICE_WS_FRAME_WINDOW_MS) frameTimes.shift()
      if (frameTimes.length >= VOICE_WS_MAX_FRAMES_PER_WINDOW) {
        sendFrame({ type: 'error', code: 'RATE_LIMITED', message: 'Too many call control frames.' })
        return
      }
      frameTimes.push(now)
      if (isBinary) {
        sendFrame({
          type: 'error',
          code: 'RAW_AUDIO_FORBIDDEN',
          message: 'Raw audio is not permitted on the Nessie call control socket.',
        })
        return
      }

      const rawText = Buffer.isBuffer(rawMessage)
        ? rawMessage.toString('utf8')
        : Array.isArray(rawMessage)
          ? Buffer.concat(rawMessage).toString('utf8')
          : Buffer.from(rawMessage).toString('utf8')

      let decoded: unknown
      try {
        decoded = JSON.parse(rawText)
      } catch {
        sendFrame({ type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON payload.' })
        return
      }

      if (containsRawAudio(decoded)) {
        sendFrame({
          type: 'error',
          code: 'RAW_AUDIO_FORBIDDEN',
          message: 'Raw audio is not permitted on the Nessie call control socket.',
        })
        return
      }

      const parsed = VoiceStreamClientFrameSchema.safeParse(decoded)
      if (!parsed.success) {
        sendFrame({ type: 'error', code: 'INVALID_FRAME', message: 'Unsupported call control frame.' })
        return
      }

      const frame = parsed.data
      try {
        if (frame.type === 'ping') {
          sendFrame({ type: 'pong' })
          return
        }
        if (frame.type === 'call.end') abortController.abort()
        const recoveryFrame = frame.type === 'usage.report' || frame.type === 'call.end'
          || (frame.type === 'transcript.batch' && frame.final === true)
        const actorContext = await currentActor()
        const session = recoveryFrame
          ? await requireRecordableSession(prisma, owner)
          : await requireActiveSession(prisma, owner)
        if (!recoveryFrame && abortController.signal.aborted) {
          throw new VoiceSessionError('VOICE_SESSION_ENDED', 'This call has ended.', 409)
        }
        if (frame.type === 'tool.request' || frame.type === 'delegation.request') {
          await requireVoiceOccurrence(prisma, actorContext, session)
          await requireVoiceThreadReadAccess(prisma, actorContext, session)
        }
        switch (frame.type) {
          case 'transcript.batch': {
            const ack = await recordVoiceTranscriptBatch(deps, {
              actorContext,
              session,
              batchNumber: frame.batchNumber,
              lines: frame.lines,
              ...(frame.final !== undefined ? { final: frame.final } : {}),
              ...(frame.durationMs !== undefined ? { durationMs: frame.durationMs } : {}),
              ...(frame.endedFor ? { endedFor: frame.endedFor } : {}),
              log: request.log,
            })
            if (ack.complete) {
              finalizedCleanly = true
              abortController.abort()
            }
            sendFrame({
              type: 'transcript.ack',
              batchNumber: ack.batchNumber,
              complete: ack.complete,
              partial: ack.partial,
              messageId: ack.messageId,
            })
            if (ack.complete) {
              sendFrame({ type: 'chat.updated', threadId: session.threadId })
              await closeOpenAiVoiceLedgerSession(prisma, {
                actorContext: billingContext,
                ledgerIdentity,
                session,
              })
            }
            break
          }

          case 'delegation.request': {
            await handleVoiceDelegation(deps, {
              actorContext,
              currentActor: currentConversationActor,
              session,
              delegationId: frame.delegationId,
              signal: abortController.signal,
              log: request.log,
              onStatus: (status, detail) => {
                sendFrame({
                  type: 'delegation.status',
                  delegationId: frame.delegationId,
                  status,
                  ...(detail ? { detail } : {}),
                })
              },
              onChatUpdated: (threadId) => sendFrame({ type: 'chat.updated', threadId }),
              onResult: (content) => {
                sendFrame({
                  type: 'delegation.result',
                  delegationId: frame.delegationId,
                  content,
                })
              },
            })
            break
          }

          case 'tool.request': {
            if (frame.name === 'pa_send') {
              const body = VoiceSendToAssistantRequestSchema.safeParse({ text: frame.args['text'] })
              if (!body.success || !body.data.text.trim()) {
                sendFrame({
                  type: 'tool.result',
                  providerCallId: frame.providerCallId,
                  name: frame.name,
                  replayed: false,
                  result: { ok: false, error: 'Send a request between 1 and 4,000 characters.' },
                })
                break
              }
              const posted = await postVoiceConversationMessage(deps, {
                actorContext,
                session,
                text: body.data.text,
                idempotencyKey: frame.providerCallId,
                log: request.log,
              })
              sendFrame({ type: 'chat.updated', threadId: session.threadId })
              const needsWatcher = !activeWatchers.has(posted.messageId)
              if (needsWatcher && activeWatchers.size >= VOICE_WS_MAX_WATCHERS) {
                sendFrame({
                  type: 'tool.result', providerCallId: frame.providerCallId, name: 'pa_send',
                  replayed: posted.replayed,
                  result: { ok: false, error: 'Too many assistant requests are already waiting for replies.' },
                })
                break
              }
              sendFrame({
                type: 'tool.result', providerCallId: frame.providerCallId, name: 'pa_send',
                replayed: posted.replayed,
                result: { status: 'working', detail: 'Started. Tell the person you are on it — the answer will arrive shortly.' },
              })
              if (needsWatcher) {
                activeWatchers.add(posted.messageId)
                void watchToolReplies(deps, {
                  currentActor: currentConversationActor,
                  anchor: {
                    createdAt: posted.createdAt,
                    id: posted.messageId,
                    rootMessageId: posted.rootMessageId,
                  },
                  session,
                  signal: abortController.signal,
                  onReply: (replyText) => {
                    sendFrame({ type: 'chat.updated', threadId: session.threadId })
                    sendFrame({ type: 'assistant.reply', text: replyText })
                  },
                }).finally(() => activeWatchers.delete(posted.messageId))
              }
              break
            }

            const result = await runVoiceToolCall(prisma, {
              session,
              name: frame.name,
              args: frame.args,
              providerCallId: frame.providerCallId,
              context: {
                actorContext,
                ledgerIdentity,
                prisma,
                session,
                rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
              },
            })
            sendFrame({
              type: 'tool.result',
              providerCallId: frame.providerCallId,
              name: frame.name,
              result: result.result,
              replayed: result.replayed,
              ...(result.catalog ? { catalog: result.catalog } : {}),
            })
            break
          }

          case 'usage.report': {
            if (session.model === 'live-3') {
              throw new VoiceSessionError('VOICE_USAGE_UNSUPPORTED', 'Fish calls do not report model tokens.', 409)
            }
            const reportLedgerSessionId = resolveVoiceUsageGeneration(session, frame.ledgerSessionId)
            if (isOpenAiVoiceModel(session.model)) {
              const relayed = await relayOpenAiLiveUsage({
                actorContext: billingContext,
                ledgerIdentity,
                ledgerSessionId: reportLedgerSessionId,
                sequence: frame.sequence,
                ...(frame.seconds !== undefined ? { seconds: frame.seconds } : {}),
                ...(frame.standbySeconds !== undefined ? { standbySeconds: frame.standbySeconds } : {}),
                ...(frame.complete !== undefined ? { complete: frame.complete } : {}),
                ...(frame.confirmed !== undefined ? { confirmed: frame.confirmed } : {}),
              })
              await prisma.voiceSession.updateMany({
                where: { id: session.id, lastUsageSequence: { lt: relayed.acceptedSequence } },
                data: { lastUsageSequence: relayed.acceptedSequence },
              })
              if (relayed.complete) {
                await prisma.voiceSession.update({
                  where: { id: session.id },
                  data: { usageComplete: true },
                })
              }
              sendFrame({
                type: 'usage.ack',
                acceptedSequence: relayed.acceptedSequence,
                complete: relayed.complete,
              })
            } else {
              const relayed = await relayVoiceUsage({
                actorContext: billingContext,
                ledgerIdentity,
                ledgerSessionId: reportLedgerSessionId,
                sequence: frame.sequence,
                model: frame.model ?? session.model,
                usage: frame.usage ?? null,
                complete: frame.complete === true,
              })
              await prisma.voiceSession.updateMany({
                where: { id: session.id, lastUsageSequence: { lt: relayed.acceptedSequence } },
                data: { lastUsageSequence: relayed.acceptedSequence },
              })
              if (relayed.complete) {
                await prisma.voiceSession.update({
                  where: { id: session.id },
                  data: { usageComplete: true },
                })
              }
              sendFrame({
                type: 'usage.ack',
                acceptedSequence: relayed.acceptedSequence,
                complete: relayed.complete,
              })
            }
            break
          }

          case 'call.end': {
            await endVoiceSession(prisma, session.id)
            finalizedCleanly = true
            await finalizeInterruptedVoiceTranscript(deps, {
              actorContext,
              sessionId: session.id,
              log: request.log,
            }).catch(() => undefined)
            await closeOpenAiVoiceLedgerSession(prisma, {
              actorContext: billingContext,
              ledgerIdentity,
              session,
            })
            break
          }
        }
      } catch (error) {
        sendFrame({
          type: 'error',
          code: error instanceof VoiceSessionError ? error.code : 'VOICE_STREAM_ACTION_FAILED',
          message: error instanceof VoiceSessionError ? error.message : 'Call action failed.',
        })
      }
    }

    socket.on('message', (rawMessage, isBinary) => {
      void handleMessage(rawMessage, isBinary).catch(() => {
        if (socket.readyState < 2) socket.close(1011, 'Voice stream failed')
      })
    })

    const handleClose = async (): Promise<void> => {
      if (livenessInterval) clearInterval(livenessInterval)
      abortController.abort()
      if (finalizedCleanly) return
      try {
        const actor = await readVoiceStreamActor(deps, request)
        if (actor) {
          await finalizeInterruptedVoiceTranscript(deps, {
            actorContext: actor, sessionId, log: request.log,
          })
        } else {
          await endVoiceSession(prisma, sessionId)
        }
      } catch {
        request.log.warn({ sessionId }, 'Could not finalize disconnected voice call')
      }
      const latest = await requireRecordableSession(prisma, owner).catch(() => null)
      await closeOpenAiVoiceLedgerSession(prisma, {
        actorContext: billingContext, ledgerIdentity, session: latest ?? initialSession,
      }).catch(() => {
        request.log.warn({ sessionId }, 'Could not close voice ledger session on disconnect')
      })
    }

    socket.on('close', () => {
      void handleClose().catch(() => {
        request.log.warn({ sessionId }, 'Voice stream close handler failed')
      })
    })
  })
}
