import { selectedTeamIdOf } from '@nessie/db'
import type { VoiceSession } from '@prisma/client'
import type { FastifyInstance, RouteShorthandOptions } from 'fastify'
import {
  VoiceStreamClientFrameSchema,
  type AuthorizedActionContext,
  type VoiceStreamServerFrame,
} from '@nessie/schemas'

import { relayVoiceUsage } from '../services/voice/ledger-gemini-live.js'
import { isOpenAiVoiceModel, relayOpenAiLiveUsage } from '../services/voice/ledger-openai-live.js'
import { handleVoiceDelegation } from '../services/voice/voice-delegation.js'
import { postVoiceConversationMessage } from '../services/voice/voice-handoff-service.js'
import {
  closeOpenAiVoiceLedgerSession,
  endVoiceSession,
  requireActiveSession,
  voiceSessionBillingContext,
} from '../services/voice/voice-session.js'
import { runVoiceToolCall } from '../services/voice/voice-tools.js'
import {
  finalizeInterruptedVoiceTranscript,
  recordVoiceTranscriptBatch,
} from '../services/voice/voice-transcript-batches.js'
import { readAssistantReplies } from './voice-conversation.js'

import type { RouteDeps } from './types.js'

const RAW_AUDIO_KEYS = new Set(['audio', 'pcm', 'audioBase64', 'audioData', 'realtimeInput'])
const TOOL_REPLY_TIMEOUT_MS = 180_000

const containsRawAudio = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  return Object.keys(payload).some((key) => RAW_AUDIO_KEYS.has(key))
}

const watchToolReplies = async (
  deps: RouteDeps,
  input: {
    actorContext: AuthorizedActionContext
    anchor: { createdAt: Date; id: string; rootMessageId: string | null }
    session: VoiceSession
    signal: AbortSignal
    onReply: (text: string) => void
  },
): Promise<void> => {
  const deadline = Date.now() + TOOL_REPLY_TIMEOUT_MS
  const teamId = selectedTeamIdOf(input.actorContext.tenant)
  while (!input.signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    if (input.signal.aborted) return
    try {
      const replies = await readAssistantReplies(deps.prisma, {
        anchor: input.anchor,
        organizationId: input.session.organizationId,
        threadId: input.session.threadId,
        viewerUserId: input.session.userId,
        teamId,
        uoaIdentity: input.actorContext.actionContext.uoaIdentity,
        sourceActor: input.actorContext,
        personDisplays: deps.personDisplays,
      })
      const reply = replies.find((item) => item.text.trim().length > 0)
      if (reply) {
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

  app.get('/api/voice/sessions/:sessionId/stream', {
    ...duringACall,
    websocket: true,
  }, async (socket, request) => {
    const actorContext = request.actorContext
    if (!actorContext || actorContext.actor.actorType !== 'user') {
      socket.close(4001, 'Authentication required')
      return
    }
    const { sessionId } = request.params as { sessionId: string }

    let session: VoiceSession
    let billingContext: AuthorizedActionContext
    try {
      session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })
      billingContext = await voiceSessionBillingContext(prisma, actorContext, session)
    } catch {
      socket.close(4004, 'Voice session unavailable')
      return
    }

    const abortController = new AbortController()
    let finalizedCleanly = false

    const sendFrame = (frame: VoiceStreamServerFrame): void => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(frame))
      }
    }

    sendFrame({
      type: 'ready',
      voiceSessionId: session.id,
      lastTranscriptBatch: session.lastTranscriptBatch,
    })

    socket.on('message', async (rawMessage, isBinary) => {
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
        switch (frame.type) {
          case 'ping':
            sendFrame({ type: 'pong' })
            break

          case 'transcript.batch': {
            const ack = await recordVoiceTranscriptBatch(deps, {
              actorContext: billingContext,
              session,
              batchNumber: frame.batchNumber,
              lines: frame.lines,
              ...(frame.final !== undefined ? { final: frame.final } : {}),
              ...(frame.durationMs !== undefined ? { durationMs: frame.durationMs } : {}),
              log: request.log,
            })
            if (ack.complete) finalizedCleanly = true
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
            void handleVoiceDelegation(deps, {
              actorContext: billingContext,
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
              const text = typeof frame.args['text'] === 'string' ? frame.args['text'] : ''
              if (text.trim().length === 0) {
                sendFrame({
                  type: 'tool.result',
                  providerCallId: frame.providerCallId,
                  name: frame.name,
                  replayed: false,
                  result: { ok: false, error: 'No request text was provided.' },
                })
                break
              }
              const posted = await postVoiceConversationMessage(deps, {
                actorContext: billingContext,
                session,
                text,
                idempotencyKey: frame.providerCallId,
                log: request.log,
              })
              sendFrame({ type: 'chat.updated', threadId: session.threadId })
              sendFrame({
                type: 'tool.result',
                providerCallId: frame.providerCallId,
                name: 'pa_send',
                replayed: posted.replayed,
                result: {
                  status: 'working',
                  detail: 'Started. Tell the person you are on it — the answer will arrive shortly.',
                },
              })
              void watchToolReplies(deps, {
                actorContext: billingContext,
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
              })
              break
            }

            const result = await runVoiceToolCall(prisma, {
              session,
              name: frame.name,
              args: frame.args,
              providerCallId: frame.providerCallId,
              context: {
                actorContext: billingContext,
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
            const reportLedgerSessionId = frame.ledgerSessionId ?? session.ledgerSessionId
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
            finalizedCleanly = true
            await endVoiceSession(prisma, session.id)
            await finalizeInterruptedVoiceTranscript(deps, {
              actorContext: billingContext,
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
          code: 'VOICE_STREAM_ACTION_FAILED',
          message: error instanceof Error ? error.message : 'Call action failed.',
        })
      }
    })

    socket.on('close', async () => {
      abortController.abort()
      if (!finalizedCleanly) {
        await finalizeInterruptedVoiceTranscript(deps, {
          actorContext: billingContext,
          sessionId: session.id,
          log: request.log,
        }).catch(() => undefined)
        await closeOpenAiVoiceLedgerSession(prisma, {
          actorContext: billingContext,
          ledgerIdentity,
          session,
        })
      }
    })
  })
}
