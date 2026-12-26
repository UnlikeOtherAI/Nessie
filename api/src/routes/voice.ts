import { routeParams } from '../lib/request-input.js'
import { randomUUID } from 'node:crypto'
import { requireVoiceOccurrence } from '../services/voice/voice-occurrence.js'
import { readAgentCoreForPerson } from '../services/agent-core-read.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { voiceAgentCore } from '../services/voice/voice-agent-core.js'
import type { FastifyInstance } from 'fastify'

import {
  ConnectVoiceWebrtcRequestSchema,
  ConnectVoiceWebrtcResponseSchema,
  findFishLiveVoice,
  ReportVoiceUsageRequestSchema,
  RotateVoiceSessionRequestSchema,
  StartVoiceSessionRequestSchema,
  VoiceSessionCredentialSchema,
  VoiceSessionRotationSchema,
  VoiceDictationRequestSchema,
  VoiceDictationResponseSchema,
  VoiceToolCallRequestSchema,
  VoiceToolCallResponseSchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { fishCallingConfigured } from '../services/voice/ledger-fish-live.js'
import { relayVoiceUsage } from '../services/voice/ledger-gemini-live.js'
import {
  isOpenAiVoiceModel,
  toGptLiveInput,
} from '../services/voice/ledger-openai-live.js'
import { transcribeVoiceDictation } from '../services/voice/ledger-google-speech.js'
import {
  resolveCallProvider, resolveGeminiVoiceModel, resolveOpenAiVoiceName, resolveVoiceName,
} from '../services/voice/voice-config.js'
import {
  buildGptLiveInstructions, buildVoiceSystemInstruction, loadVoiceSeedTurns,
} from '../services/voice/voice-context.js'
import {
  requireActiveSession,
  requireRecordableSession,
  resolveVoiceUsageGeneration,
  voiceSessionBillingContext,
} from '../services/voice/voice-session-access.js'
import { requireOwnedInstallation, rotateVoiceSession, startVoiceSession } from '../services/voice/voice-session.js'
import { runVoiceToolCall, voiceSessionCatalog } from '../services/voice/voice-tools.js'
import { voiceToolDeclarations, voiceToolNames } from '../services/voice/voice-tool-catalog.js'
import { requireVoiceThreadReadAccess } from '../services/voice/voice-record-access.js'
import { resolveVoiceAgentTarget } from '../services/voice/voice-agent-target.js'
import { VoiceSessionError } from '../services/voice/voice-session-caps.js'

import { registerVoiceCallRecordRoute } from './voice-call-record.js'
import { registerVoiceConversationRoutes } from './voice-conversation.js'
import { registerVoiceEnrolmentRoutes } from './voice-enrolment.js'
import {
  formatParticipantSeedTurns,
  loadGeminiRotationConfig,
  loadOpenAiRotationConfig,
} from './voice-openai-config.js'
import { registerVoiceStreamRoute } from './voice-stream.js'
import { sendVoiceError } from './voice-route-errors.js'
import { RATE_LIMIT_BUCKETS } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { refuseAgentsNotAllowedForMember } from '../lib/member-agent-allowance.js'
import { organizationPersonNames } from '../services/organization-person-names.js'

import type { RouteDeps } from './types.js'

/**
 * Calling the Personal Assistant with live voice.
 *
 * The API is the credential broker and nothing more during the call itself:
 * it mints Google's one-use ephemeral credential through Ledger, and audio
 * then flows straight between the client and Google. `LEDGER_PROXY_TOKEN`
 * never leaves this process.
 *
 * Authorization matrix. `session` is ordinary cookie/bearer auth; `device` is
 * the voice-scoped credential the native layer holds during a call, which the
 * global auth hook accepts on exactly the rows marked for it and refuses with
 * `403 VOICE_CREDENTIAL_OUT_OF_SCOPE` everywhere else in the API — never on
 * the generic message or thread routes:
 *
 * | Method | Path                                 | Who                 | Auth            |
 * |--------|--------------------------------------|---------------------|-----------------|
 * | GET    | /api/v1/messaging/voice/capability                | any active member   | session         |*
 * | POST   | /api/v1/messaging/voice/installations             | any active member   | session         |*
 * | DELETE | /api/v1/messaging/voice/installations/:id         | its owner           | session         |*
 * | POST   | /api/v1/messaging/voice/device-token              | any active member   | session         |*
 * | POST   | /api/v1/messaging/voice/device-token/refresh      | the device itself   | device          |*
 * | POST   | /api/v1/messaging/voice/transcriptions            | any active member   | session         |
 * | POST   | /api/v1/messaging/voice/sessions                  | any active member   | session, device |
 * | POST   | /api/v1/messaging/voice/sessions/:id/rotate       | the call's own user | session, device |
 * | POST   | /api/v1/messaging/voice/sessions/:id/usage        | the call's own user | session, device |
 * | POST   | /api/v1/messaging/voice/sessions/:id/tool-call    | the call's own user | session, device |
 * | POST   | /api/v1/messaging/voice/sessions/:id/pa-send      | the call's own user | session, device |†
 * | GET    | /api/v1/messaging/voice/sessions/:id/replies      | the call's own user | session, device |†
 * | POST   | /api/v1/messaging/voice/sessions/:id/transcript   | the call's own user | session, device |‡
 * | POST   | /api/v1/messaging/voice/sessions/:id/end          | the call's own user | session, device |
 *
 * The rows marked * are enrolment rather than calling — whether this
 * deployment can call, which device is calling, and what that device holds —
 * and live in `voice-enrolment.ts`. They are listed here because this is the
 * subsystem's front door and the matrix is only useful whole. Minting is
 * `session` on purpose: a credential that could mint its successor would
 * outlive the sign-out that should have ended it, so renewal is the refresh
 * row, which carries the original sign-in forward.
 *
 * The row marked ‡ is the durable record a call leaves behind, in
 * `voice-call-record.ts`. The rows marked † are the conversation bridge and
 * live in
 * `voice-conversation.ts`; they are the voice-scoped equivalents of the
 * generic message routes, which this credential is refused on: the thread is
 * the call's own and is never named by the caller, which is what keeps the
 * scope from widening into "write to any thread this person can see".
 *
 * Spec: docs/plans/2026-09-02-gemini-voice-calling/overview.md
 */
export const registerVoiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    authSecret,
    ledgerIdentity,
    loadPersonalAssistantState,
    requireActorContext,
    requireUserActor,
    config,
    rateLimiter,
  } = deps

  /**
   * The routes a native call reaches while the phone is locked.
   *
   * Marking them here is the scope itself: the voice-scoped device credential
   * is accepted on exactly these, and rejected everywhere else in the API —
   * there is no generic route-scoping machinery to lean on, so widening the
   * scope has to be a visible edit at a route. Enrolment is deliberately not
   * on this list: provisioning is the WebView's job, on an ordinary session.
   */
  const duringACall = { config: { voiceCredential: true } } as const

  registerVoiceEnrolmentRoutes(app, deps)
  registerVoiceConversationRoutes(app, deps, duringACall)
  registerVoiceCallRecordRoute(app, deps, duringACall)
  registerVoiceStreamRoute(app, deps, duringACall)

  // Dictation is intentionally outside `duringACall`: an ordinary user session
  // chooses where its transcript goes by inserting it in the current composer;
  // a device credential may never turn into generic message-writing authority.
  app.post('/api/v1/messaging/voice/transcriptions', { bodyLimit: 2_500_000 }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    if (!(await guardAuthRequest(
      rateLimiter,
      { bucket: RATE_LIMIT_BUCKETS.voiceTranscriptionIp, rule: config.api.rateLimit.voiceTranscriptionIp },
      request,
      reply,
      {
        account: {
          bucket: RATE_LIMIT_BUCKETS.voiceTranscriptionAccount,
          rule: config.api.rateLimit.voiceTranscriptionAccount,
        },
        accountIdentity: actorContext.actor.actorId,
        auditContext: actorContext,
      },
    ))) return reply
    const body = parseInput(VoiceDictationRequestSchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      const transcript = await transcribeVoiceDictation({
        actorContext,
        ledgerIdentity,
        audioBase64: body.audioBase64,
        idempotencyKey: body.idempotencyKey,
        locale: body.locale,
      })
      return reply.send(createApiResponse(VoiceDictationResponseSchema.parse({ transcript })))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  app.post('/api/v1/messaging/voice/sessions', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const body = parseInput(StartVoiceSessionRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      const target = body.agentId && body.threadId
        ? await resolveVoiceAgentTarget(prisma, {
          actorContext, agentId: body.agentId, threadId: body.threadId,
        })
        : await (async () => {
          const assistant = await loadPersonalAssistantState(actorContext)
          if (!assistant?.agent || !assistant.channel || !assistant.thread) {
            throw new VoiceSessionError('VOICE_ASSISTANT_UNAVAILABLE',
              'Your Personal Assistant is not set up yet.', 404)
          }
          return {
            agent: { ...assistant.agent, agentKind: 'personal_assistant' as const,
              visibility: 'private' as const, systemManaged: true },
            channel: { ...assistant.channel, type: 'dm' as const, visibility: 'private' },
            thread: assistant.thread,
          }
        })()
      if (await refuseAgentsNotAllowedForMember(prisma, reply, actorContext, [target.agent.id])) {
        return reply
      }
      const installation = await requireOwnedInstallation(prisma, {
        installationId: body.installationId,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })

      const admittedCallId = randomUUID()
      await requireVoiceOccurrence(prisma, actorContext, { id: admittedCallId, agentId: target.agent.id,
        channelId: target.channel.id, threadId: target.thread.id, installationId: installation.id }, true)
      const [core, seedTurns, people] = await Promise.all([
        voiceAgentCore(target.agent, () => readAgentCoreForPerson(
          deps, createKnowledgeAccess(deps), actorContext, target.agent.id,
        )),
        loadVoiceSeedTurns(prisma, {
          viewer: { actor: actorContext, personDisplays: deps.personDisplays },
          organizationId: actorContext.tenant.organizationId,
          threadId: target.thread.id,
          viewerUserId: actorContext.actor.actorId,
        }),
        organizationPersonNames(prisma, { organizationId: actorContext.tenant.organizationId,
          teamId: actorContext.tenant.teamId!, uoaIdentity: actorContext.actionContext.uoaIdentity },
        deps.personDisplays)([actorContext.actor.actorId]),
      ])
      const fullSeedTurns = formatParticipantSeedTurns(people.get(actorContext.actor.actorId), seedTurns)
      let provider = resolveCallProvider({
        requestedProvider: body.provider,
        supportsFish: body.supportsFish,
        agentVoiceName: target.agent.voiceName,
      })
      const fishVoice = findFishLiveVoice(target.agent.voiceName)
      if (provider === 'fish' && !fishVoice && !body.provider && !process.env['NESSIE_VOICE_PROVIDER']?.trim()
          && !await fishCallingConfigured({ actorContext, ledgerIdentity }, request.headers.origin)) {
        provider = 'openai'
      }
      const openAi = provider === 'openai'
      const systemInstruction = openAi
        ? buildGptLiveInstructions({
          agentName: target.agent.name,
          agentKind: target.agent.agentKind,
          agentVisibility: target.agent.visibility,
          agentSystemManaged: target.agent.systemManaged,
          conversationType: target.channel.type,
          conversationVisibility: target.channel.visibility,
          ...core,
        })
        : buildVoiceSystemInstruction({
          agentName: target.agent.name,
          agentKind: target.agent.agentKind,
          agentVisibility: target.agent.visibility,
          agentSystemManaged: target.agent.systemManaged,
          conversationType: target.channel.type,
          conversationVisibility: target.channel.visibility,
          ...core,
          toolNames: voiceToolNames(),
        })
      const geminiVoiceName = resolveVoiceName(target.agent.voiceName)
      const geminiModel = resolveGeminiVoiceModel()

      const identity = actorContext.actionContext.uoaIdentity
      await requireVoiceThreadReadAccess(prisma, actorContext, { channelId: target.channel.id,
        threadId: target.thread.id, organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
        uoaSubject: identity?.subject ?? null, uoaOrganizationId: identity?.organizationId ?? null,
        uoaTeamId: identity?.teamId ?? null })
      const started = await startVoiceSession(prisma, {
        admittedCallId,
        actorContext,
        agentId: target.agent.id,
        authSecret,
        channelId: target.channel.id,
        installation,
        ledgerIdentity,
        threadId: target.thread.id,
        provider,
        origin: request.headers.origin,
        sdp: body.sdp,
        ...(openAi
          ? {
            openai: {
              voice: resolveOpenAiVoiceName(target.agent.voiceName),
              instructions: systemInstruction,
              inputItems: toGptLiveInput(fullSeedTurns),
            },
          }
          : {
            gemini: {
              model: geminiModel,
              voiceName: geminiVoiceName,
              systemInstruction,
              functionDeclarations: voiceToolDeclarations(),
              sessionDurationSeconds: 900,
            },
          }),
      })

      const catalog = await voiceSessionCatalog(prisma, started.session.id, started.session.model)
      return reply.header('Cache-Control', 'no-store').code(201).send(
        createApiResponse(
          VoiceSessionCredentialSchema.parse({
            voiceSessionId: started.session.id,
            ledgerSessionId: started.session.ledgerSessionId,
            provider: started.provider,
            transport: started.transport,
            accessToken: started.accessToken,
            websocketUrl: started.websocketUrl,
            ...(started.sdpAnswer ? { sdpAnswer: started.sdpAnswer } : {}),
            streamPath: started.streamPath,
            model: started.session.model,
            expiresAt: started.session.credentialExpiresAt.toISOString(),
            newSessionExpiresAt: started.newSessionExpiresAt,
            voiceName: openAi
              ? resolveOpenAiVoiceName(target.agent.voiceName)
              : started.provider === 'fish' ? fishVoice?.name ?? 'Fish default' : geminiVoiceName,
            systemInstruction,
            seedTurns: fullSeedTurns,
            functionDeclarations: catalog.functionDeclarations,
            catalogRevision: catalog.revision,
            catalogSequence: catalog.sequence,
            limits: {
              maxDurationMs: started.session.maxDurationMs,
              maxToolCalls: started.session.maxToolCalls,
            },
            channelId: target.channel.id,
            threadId: target.thread.id,
            agentId: target.agent.id,
            agentName: target.agent.name,
          }),
        ),
      )
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  app.post('/api/v1/messaging/voice/sessions/:sessionId/rotate', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')
    const body = parseInput(RotateVoiceSessionRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      const session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })
      const rotated = await rotateVoiceSession(prisma, {
        actorContext,
        authSecret,
        ledgerIdentity,
        session,
        sdp: body.sdp,
        buildOpenAi: (billingContext) => loadOpenAiRotationConfig(deps, { billingContext, session }),
        buildGemini: (billingContext) => loadGeminiRotationConfig(deps, { billingContext, session }),
        rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
      })
      const catalog = await voiceSessionCatalog(prisma, rotated.session.id, rotated.session.model)
      return reply.header('Cache-Control', 'no-store').send(createApiResponse(
        VoiceSessionRotationSchema.parse({
          voiceSessionId: rotated.session.id,
          ledgerSessionId: rotated.session.ledgerSessionId,
          provider: rotated.provider,
          transport: rotated.transport,
          accessToken: rotated.accessToken,
          websocketUrl: rotated.websocketUrl,
          ...(rotated.sdpAnswer ? { sdpAnswer: rotated.sdpAnswer } : {}),
          streamPath: rotated.streamPath,
          model: rotated.session.model,
          expiresAt: rotated.session.credentialExpiresAt.toISOString(),
          newSessionExpiresAt: rotated.newSessionExpiresAt,
          catalogRevision: catalog.revision,
          catalogSequence: catalog.sequence,
          functionDeclarations: catalog.functionDeclarations,
        }),
      ))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  app.post('/api/v1/messaging/voice/sessions/:sessionId/webrtc', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')

    const body = parseInput(ConnectVoiceWebrtcRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      const session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })
      if (!isOpenAiVoiceModel(session.model)) {
        return sendApiError(reply, 409, 'VOICE_WEBRTC_UNSUPPORTED', 'This call does not use OpenAI WebRTC.')
      }
      const rotated = await rotateVoiceSession(prisma, {
        actorContext,
        authSecret,
        ledgerIdentity,
        session,
        sdp: body.sdp,
        buildOpenAi: (billingContext) => loadOpenAiRotationConfig(deps, { billingContext, session }),
        rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
      })
      return createApiResponse(ConnectVoiceWebrtcResponseSchema.parse({ sdp: rotated.sdpAnswer }))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  app.post('/api/v1/messaging/voice/sessions/:sessionId/usage', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')

    const body = parseInput(ReportVoiceUsageRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      // A usage report is accepted after the call ends: the client's outbox
      // replays what it could not deliver, and refusing those reports would
      // discard exactly the spend nobody else can account for.
      const session = await requireRecordableSession(prisma, {
        sessionId,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })
      if (session.model === 'live-3') {
        return sendApiError(reply, 409, 'VOICE_USAGE_UNSUPPORTED', 'Fish calls do not report model tokens.')
      }
      const reportLedgerSessionId = resolveVoiceUsageGeneration(session, body.ledgerSessionId)

      const relayed = await relayVoiceUsage({
        actorContext: await voiceSessionBillingContext(prisma, actorContext, session),
        ledgerIdentity,
        ledgerSessionId: reportLedgerSessionId,
        sequence: body.sequence,
        model: body.model,
        usage: body.usage,
        complete: body.complete === true,
      })

      await prisma.voiceSession.updateMany({
        // Monotonic: a replayed older report must not walk the watermark back.
        where: { id: session.id, lastUsageSequence: { lt: relayed.acceptedSequence } },
        data: { lastUsageSequence: relayed.acceptedSequence },
      })
      if (relayed.complete) {
        await prisma.voiceSession.update({
          where: { id: session.id },
          data: { usageComplete: true },
        })
      }

      return createApiResponse(relayed)
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  /**
   * Runs one tool the model asked for.
   *
   * Everything executes here, with the caller's own authority — the model
   * chooses, but never holds a credential and never reaches anything the
   * person could not reach by typing. Gemini's own call id is the idempotency
   * key, because it retries a call it did not see answered and the work must
   * not run twice.
   */
  app.post('/api/v1/messaging/voice/sessions/:sessionId/tool-call', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')

    const body = parseInput(VoiceToolCallRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      const session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })

      await requireVoiceThreadReadAccess(prisma, actorContext, session)
      const { result, replayed, catalog } = await runVoiceToolCall(prisma, {
        session,
        name: body.name,
        args: body.args,
        providerCallId: body.providerCallId,
        context: { actorContext, ledgerIdentity, prisma, session,
          rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver } },
      })

      return createApiResponse(VoiceToolCallResponseSchema.parse({ result, replayed, catalog }))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })
}
