import type { FastifyInstance } from 'fastify'
import WebSocket, { type RawData } from 'ws'
import { attributionFromActorContext } from '@nessie/runtime'
import { ServerVoiceClientFrameSchema, type AuthorizedActionContext, type ServerVoiceServerFrame,
  type VoiceTranscriptLine } from '@nessie/schemas'

import { organizationPersonNames } from '../services/organization-person-names.js'
import { claimServerVoiceMedia, SERVER_VOICE_MAX_RESPONSES } from '../services/voice/server-voice-session.js'
import { createServerVoiceToolRunner, prepareServerVoiceTools,
  serverVoiceToolDeclarations } from '../services/voice/server-voice-tools.js'
import { createLedgerTelephoneBridge, type LedgerVoiceBridge } from '../services/voice/telephony/ledger-telephone-bridge.js'
import { voiceSessionTransport } from '../services/voice/telephony/ledger-telephone-models.js'
import { telephoneLedgerHeaders } from '../services/voice/telephony/phone-paid-admission.js'
import { buildVoiceSystemInstruction, loadVoiceSeedTurns } from '../services/voice/voice-context.js'
import { endVoiceSession, voiceSessionBillingContext, VoiceSessionError } from '../services/voice/voice-session.js'
import { recordVoiceCall } from './voice-call-record.js'
import type { RouteDeps } from './types.js'

/** Two seconds of 24 kHz PCM; the browser sends about 27 ms at a time. */
const MAX_CLIENT_AUDIO_BYTES = 96_000
const MAX_QUEUED_FRAMES = 64
const MAX_BUFFERED_OUTPUT_BYTES = 1_000_000
const AUTHORITY_CHECK_MS = 15_000

const bytesOf = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)

/**
 * The audio of a call whose agent speaks with a Grok voice.
 *
 * The browser streams 24 kHz PCM here with its own session token; this route
 * claims the call's one media slot, opens the paid xAI session through Ledger
 * with the caller's signed identity pinned to the call's team, and runs the
 * same bridge a phone line does: turn detection, playback marks, interruption.
 * Tools run as the caller, re-verified before each one and every fifteen
 * seconds, and the call ends when that access does. When the session closes,
 * the call's record is written from the speech Nessie relayed, so a tab that
 * dies mid-call still leaves one.
 */
export const registerVoiceMediaRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, ledgerIdentity } = deps
  app.get('/api/voice/sessions/:sessionId/media', { websocket: true }, (socket, request) => {
    const opener = request.actorContext
    const { sessionId } = request.params as { sessionId: string }
    if (!opener || opener.actor.actorType !== 'user' || !ledgerIdentity) {
      socket.close(4001, 'Authentication required')
      return
    }
    let phase: 'opening' | 'live' | 'ending' | 'closed' = 'opening'
    // Whether Ledger admitted the session, which decides how its close reads.
    let admitted = false
    let bridge: LedgerVoiceBridge | null = null
    let authorityTimer: ReturnType<typeof setInterval> | undefined
    let chain = Promise.resolve()
    let pending = 0
    const sendFrame = (frame: ServerVoiceServerFrame) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(frame))
    }
    const close = (code: number, reason: string) => {
      if (phase === 'closed') return
      phase = 'closed'
      clearInterval(authorityTimer)
      if (socket.readyState < 2) socket.close(code, reason)
      void bridge?.close().catch(() => undefined)
    }
    // Read through a call so the check sees a close that happened during an await.
    const isClosed = (): boolean => phase === 'closed'
    socket.on('close', () => close(1000, 'Call ended'))
    socket.on('error', () => close(1011, 'Voice connection failed'))
    socket.on('message', (data: RawData, isBinary: boolean) => {
      // Audio before the session is ready, or after the caller hung up, is dropped.
      if (phase !== 'live' || !bridge) return
      if (++pending > MAX_QUEUED_FRAMES) { close(1013, 'Voice connection congested'); return }
      const live = bridge
      const raw = bytesOf(data)
      chain = chain.then(async () => {
        if (isBinary) {
          if (!raw.length || raw.length > MAX_CLIENT_AUDIO_BYTES || raw.length % 2) throw new Error('Invalid audio')
          await live.receive({ audio: raw })
          return
        }
        const frame = ServerVoiceClientFrameSchema.parse(JSON.parse(raw.toString()))
        if (frame.type === 'played') await live.receive({ played: frame.mark })
        else { phase = 'ending'; await live.close() }
      }).catch(() => close(1008, 'Invalid voice stream')).finally(() => { pending -= 1 })
    })

    const currentActor = async (): Promise<AuthorizedActionContext> => {
      const authenticated = await deps.authenticateRequest(request, null)
      const actor = authenticated?.actorContext
      if (!actor || actor.actor.actorId !== opener.actor.actorId
        || actor.tenant.organizationId !== opener.tenant.organizationId) {
        throw new VoiceSessionError('VOICE_SESSION_REVOKED', 'Your access to this call ended.', 401)
      }
      return actor
    }

    void (async () => {
      const claimed = await claimServerVoiceMedia(prisma, { organizationId: opener.tenant.organizationId,
        sessionId, userId: opener.actor.actorId })
      if (!claimed) { close(4409, 'Call unavailable'); return }
      const session = claimed
      const startedAt = Date.now()
      const lines: VoiceTranscriptLine[] = []
      try {
        const rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver }
        const billing = await voiceSessionBillingContext(prisma, opener, session, true, rosterDeps)
        const [agent, channel] = await Promise.all([
          prisma.agent.findFirst({ where: { id: session.agentId, organizationId: session.organizationId,
            deletedAt: null }, select: { name: true, systemPrompt: true, agentKind: true, visibility: true,
            systemManaged: true, speakingStyle: true } }),
          prisma.channel.findUnique({ where: { id: session.channelId }, select: { type: true, visibility: true } }),
        ])
        if (!agent || !channel || !session.voice) throw new Error('Call agent unavailable')
        const toolDeps = { buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
          messageMemoryCaptureConfig: deps.messageMemoryCaptureConfig, prisma, realtimeHub: deps.realtimeHub,
          sharedModelClient: deps.sharedModelClient, identityDirectory: deps.uoaIdentityDirectory,
          ledgerIdentity, rosterDeps, personDisplays: deps.personDisplays }
        await prepareServerVoiceTools(toolDeps, { actorContext: opener, session })
        const tools = serverVoiceToolDeclarations()
        const [seed, people] = await Promise.all([
          loadVoiceSeedTurns(prisma, { sourceActor: billing, organizationId: session.organizationId,
            threadId: session.threadId, viewerUserId: session.userId }),
          organizationPersonNames(prisma, { organizationId: session.organizationId,
            teamId: billing.tenant.teamId!, uoaIdentity: billing.actionContext.uoaIdentity },
          deps.personDisplays)([session.userId]),
        ])
        const auth = await telephoneLedgerHeaders({ identity: ledgerIdentity,
          attribution: attributionFromActorContext(billing, { agentId: session.agentId,
            agentKind: agent.agentKind, systemComponent: 'voice-call' }) })
        const url = new URL(voiceSessionTransport('xai'), auth.origin); url.protocol = 'wss:'
        const ledger = new WebSocket(url, { headers: auth.headers, maxPayload: 1_000_000,
          handshakeTimeout: 15_000, followRedirects: false })
        bridge = await createLedgerTelephoneBridge({ socket: ledger,
          session: { sessionId: session.id, callId: session.id, model: session.model, voice: session.voice,
            instructions: buildVoiceSystemInstruction({ agentName: agent.name,
              agentSystemPrompt: agent.systemPrompt, agentKind: agent.agentKind,
              agentVisibility: agent.visibility, agentSystemManaged: agent.systemManaged,
              agentSpeakingStyle: agent.speakingStyle, conversationType: channel.type,
              conversationVisibility: channel.visibility, toolNames: tools.map(tool => tool.name),
              userDisplayName: people.get(session.userId) ?? null }),
            history: seed.map(turn => ({ role: turn.role === 'user' ? 'user' as const : 'assistant' as const,
              text: turn.text })),
            tools, maxDurationSeconds: Math.floor(session.maxDurationMs / 1000),
            maxResponses: SERVER_VOICE_MAX_RESPONSES, provider: 'xai', format: 'audio/pcm' },
          sendAudio: audio => {
            if (socket.bufferedAmount > MAX_BUFFERED_OUTPUT_BYTES) { close(1013, 'Voice connection congested'); return }
            if (socket.readyState === 1) socket.send(audio)
          },
          clearAudio: () => sendFrame({ type: 'clear' }),
          markAudio: mark => sendFrame({ type: 'mark', mark }),
          executeTool: createServerVoiceToolRunner(toolDeps, { session, log: request.log, currentActor }),
          onAssistantText: async text => {
            lines.push({ speaker: 'assistant', text: text.text.slice(0, 4_000), atMs: Date.now() - startedAt })
            sendFrame({ type: 'assistant_text', text: text.text })
          },
          onClosed: async receipt => {
            const wasLive = admitted
            clearInterval(authorityTimer)
            await endVoiceSession(prisma, session.id, wasLive ? 'ended' : 'failed')
            if (lines.length > 0) {
              const ended = await prisma.voiceSession.findUniqueOrThrow({ where: { id: session.id } })
              await recordVoiceCall(deps, { actorContext: billing, session: ended, lines,
                durationMs: Date.now() - startedAt, log: request.log })
                .catch((err: unknown) => request.log.error({ err }, 'voice_server_call_record_failed'))
            }
            sendFrame({ type: 'ended', outcome: wasLive ? receipt : 'failed' })
            close(1000, 'Call ended')
          },
        })
        admitted = true
        if (isClosed()) { await bridge.close(); return }
        phase = 'live'
        sendFrame({ type: 'ready' })
        authorityTimer = setInterval(() => {
          void currentActor().catch(() => close(4403, 'Call access ended'))
        }, AUTHORITY_CHECK_MS)
        authorityTimer.unref()
      } catch (err) {
        request.log.warn({ err, voiceSessionId: session.id }, 'voice_server_call_unavailable')
        await endVoiceSession(prisma, session.id, 'failed').catch(() => undefined)
        sendFrame({ type: 'ended', outcome: 'failed' })
        close(1011, 'Voice unavailable')
      }
    })().catch(() => close(1011, 'Voice unavailable'))
  })
}
