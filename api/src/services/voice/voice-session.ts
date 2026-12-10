import type { LedgerVoiceCallInput } from './ledger-client.js'
import { requireVoiceOccurrence } from './voice-occurrence.js'
import { requireVoiceThreadReadAccess } from './voice-record-access.js'
import { randomUUID } from 'node:crypto'

import type { PrismaClient, VoiceInstallation, VoiceSession } from '@prisma/client'
import type { LedgerIdentityService } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  GEMINI_DEFAULT_MODEL,
  UoaSessionIdentitySchema,
  type AuthorizedActionContext,
  type OpenAiVoiceName,
  type VoiceInstallationPlatform,
  type VoiceProvider,
  type VoiceSessionTransport,
} from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'

import { LedgerVoiceError, ledgerDeviceId, mintVoiceCredential } from './ledger-gemini-live.js'
import {
  createOpenAiLiveSession,
  hangupOpenAiLiveSession,
  isOpenAiVoiceModel,
  resolveOpenAiMaxDurationSeconds,
  resolveOpenAiVoiceModel,
  type GptLiveInputItem,
} from './ledger-openai-live.js'
import { resolveVoiceLimits } from './voice-context.js'
import {
  DEFAULT_MAX_INSTALLATIONS_PER_USER,
  VoiceSessionError,
  assertActiveConcurrencyCap,
  positiveInt,
} from './voice-session-caps.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'

/**
 * Voice-call lifecycle: registering an installation, starting a call, and
 * rotating its credential.
 *
 * Concurrency and installation caps protect shared resources (see
 * `voice-session-caps.ts`). No count of past calls or reconnects refuses one.
 */

export { VoiceSessionError } from './voice-session-caps.js'

export type RegisterInstallationInput = {
  organizationId: string
  userId: string
  platform: VoiceInstallationPlatform
  label?: string | undefined
  env?: NodeJS.ProcessEnv
}

/**
 * Registers a browser or app, refusing past the per-user cap.
 *
 * The caller never proposes an identifier — the row id *is* the identity, and
 * the value Ledger sees is derived from it. Reaching the cap is a refusal
 * rather than an eviction: silently revoking someone's other device to make
 * room would break a call in progress on it.
 */
export const registerVoiceInstallation = async (
  prisma: PrismaClient,
  input: RegisterInstallationInput,
): Promise<VoiceInstallation> => {
  const max = positiveInt(
    (input.env ?? process.env)['NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER'],
    DEFAULT_MAX_INSTALLATIONS_PER_USER,
  )
  const active = await prisma.voiceInstallation.count({
    where: { userId: input.userId, organizationId: input.organizationId, revokedAt: null },
  })
  if (active >= max) {
    throw new VoiceSessionError(
      'VOICE_INSTALLATION_LIMIT',
      `You already have ${active} devices set up for voice calls. Remove one before adding another.`,
      409,
    )
  }
  return prisma.voiceInstallation.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId,
      platform: input.platform,
      ...(input.label ? { label: input.label } : {}),
    },
  })
}

/** Resolves an installation the caller owns, or explains why it cannot. */
export const requireOwnedInstallation = async (
  prisma: PrismaClient,
  input: { installationId: string; organizationId: string; userId: string },
): Promise<VoiceInstallation> => {
  const installation = await prisma.voiceInstallation.findFirst({
    where: {
      id: input.installationId,
      organizationId: input.organizationId,
      userId: input.userId,
    },
  })
  // Indistinguishable from "belongs to somebody else": an installation id is a
  // global UUID, and confirming one exists would leak that.
  if (!installation) {
    throw new VoiceSessionError('VOICE_INSTALLATION_NOT_FOUND', 'Device not found.', 404)
  }
  if (installation.revokedAt) {
    throw new VoiceSessionError(
      'VOICE_INSTALLATION_REVOKED',
      'This device was removed from voice calling.',
      403,
    )
  }
  return installation
}

export type OpenAiSessionConfig = {
  voice: OpenAiVoiceName
  instructions: string
  inputItems: GptLiveInputItem[]
}

export type GeminiSessionConfig = {
  model?: string
  voiceName?: string
  systemInstruction?: string
  functionDeclarations?: Array<Record<string, unknown>>
  sessionDurationSeconds?: number
}

export type VoiceCredentialResult = {
  session: VoiceSession
  provider: VoiceProvider
  transport: VoiceSessionTransport
  accessToken: string
  websocketUrl: string
  sdpAnswer?: string
  streamPath: string
  newSessionExpiresAt: string
}

export type StartVoiceSessionInput = {
  admittedCallId?: string
  fetchImpl?: LedgerVoiceCallInput['fetchImpl']
  actorContext: AuthorizedActionContext
  agentId: string
  authSecret: string
  channelId: string
  installation: VoiceInstallation
  ledgerIdentity: LedgerIdentityService | null
  threadId: string
  provider?: VoiceProvider
  sdp?: string | undefined
  openai?: OpenAiSessionConfig | undefined
  gemini?: GeminiSessionConfig | undefined
  env?: NodeJS.ProcessEnv
}

const parseCredentialExpiry = (raw: string): Date => {
  const expiresAt = new Date(raw)
  if (Number.isNaN(expiresAt.getTime())) {
    throw new LedgerVoiceError(
      'VOICE_LEDGER_RESPONSE_INVALID',
      'Ledger returned an unparseable credential expiry.',
    )
  }
  return expiresAt
}

const createVoiceSessionRow = async (
  prisma: PrismaClient,
  input: StartVoiceSessionInput & {
    id?: string
    ledgerSessionId: string
    model: string
    expiresAt: Date
    maxDurationMs: number
    maxToolCalls: number
  },
): Promise<VoiceSession> => {
  const uoa = input.actorContext.actionContext.uoaIdentity
  const session = await prisma.voiceSession.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      organizationId: input.actorContext.tenant.organizationId,
      userId: input.actorContext.actor.actorId,
      installationId: input.installation.id,
      channelId: input.channelId,
      threadId: input.threadId,
      agentId: input.agentId,
      uoaSubject: uoa?.subject ?? null,
      uoaOrganizationId: uoa?.organizationId ?? null,
      uoaTeamId: uoa?.teamId ?? null,
      uoaTokenVersion: uoa?.tokenVersion ?? null,
      uoaAssuranceCredentialId: uoa?.assuranceCredentialId ?? null,
      ledgerSessionId: input.ledgerSessionId,
      ledgerSessionIds: [input.ledgerSessionId],
      model: input.model,
      credentialExpiresAt: input.expiresAt,
      maxDurationMs: input.maxDurationMs,
      maxToolCalls: input.maxToolCalls,
    },
  })
  await prisma.voiceInstallation.update({
    where: { id: input.installation.id },
    data: { lastSeenAt: new Date() },
  })
  return session
}

/**
 * Starts a direct-audio voice session within the simultaneous-call caps.
 */
export const startVoiceSession = async (
  prisma: PrismaClient,
  input: StartVoiceSessionInput,
): Promise<VoiceCredentialResult> => {
  const env = input.env ?? process.env
  const organizationId = input.actorContext.tenant.organizationId
  const teamId = input.actorContext.actionContext.uoaIdentity?.teamId ?? input.actorContext.tenant.teamId
  const userId = input.actorContext.actor.actorId

  await assertActiveConcurrencyCap(prisma, { env, organizationId, teamId, userId })

  const limits = resolveVoiceLimits(env)
  const provider: VoiceProvider = input.provider ?? (input.openai ? 'openai' : 'gemini')

  const callId = input.admittedCallId ?? randomUUID()
  await requireVoiceOccurrence(prisma, input.actorContext, { id: callId, agentId: input.agentId,
    channelId: input.channelId, threadId: input.threadId, installationId: input.installation.id }, !input.admittedCallId)
  if (provider === 'openai') {
    if (!input.openai) {
      throw new VoiceSessionError('VOICE_OPENAI_CONFIG_MISSING', 'OpenAI voice call configuration is missing.', 500)
    }
    if (!input.sdp || input.sdp.trim().length === 0) {
      throw new VoiceSessionError('VOICE_SDP_REQUIRED', 'A WebRTC offer is required to start this voice call.', 400)
    }
    const created = await createOpenAiLiveSession({
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      actorContext: input.actorContext,
      ledgerIdentity: input.ledgerIdentity,
      env,
      callId,
      deviceId: ledgerDeviceId(input.installation.id, input.authSecret),
      model: resolveOpenAiVoiceModel(env),
      voice: input.openai.voice,
      instructions: input.openai.instructions,
      inputItems: input.openai.inputItems,
      sdp: input.sdp,
      maxDurationSeconds: resolveOpenAiMaxDurationSeconds(limits.maxDurationMs),
    })
    const session = await createVoiceSessionRow(prisma, {
      ...input,
      id: callId,
      ledgerSessionId: created.sessionId,
      model: created.model,
      expiresAt: parseCredentialExpiry(created.expiresAt),
      ...limits,
    })
    return {
      session,
      provider: 'openai',
      transport: 'openai-webrtc',
      accessToken: '',
      websocketUrl: '',
      sdpAnswer: created.sdpAnswer,
      streamPath: `/api/voice/sessions/${session.id}/stream`,
      newSessionExpiresAt: created.newSessionExpiresAt,
    }
  }

  const geminiModel = input.gemini?.model
    ?? (env['NESSIE_VOICE_GEMINI_MODEL']?.trim() || GEMINI_DEFAULT_MODEL)
  const credential = await mintVoiceCredential({
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    actorContext: input.actorContext,
    deviceId: ledgerDeviceId(input.installation.id, input.authSecret),
    ledgerIdentity: input.ledgerIdentity,
    env,
    model: geminiModel,
    sessionDurationSeconds: input.gemini?.sessionDurationSeconds ?? 900,
    ...(input.gemini?.voiceName ? { voiceName: input.gemini.voiceName } : {}),
    ...(input.gemini?.systemInstruction ? { systemInstruction: input.gemini.systemInstruction } : {}),
    ...(input.gemini?.functionDeclarations ? { functionDeclarations: input.gemini.functionDeclarations } : {}),
  })
  const session = await createVoiceSessionRow(prisma, {
    ...input,
    id: callId,
    ledgerSessionId: credential.sessionId,
    model: credential.model,
    expiresAt: parseCredentialExpiry(credential.expiresAt),
    ...limits,
  })
  return {
    session,
    provider: 'gemini',
    transport: 'gemini-websocket',
    accessToken: credential.accessToken,
    websocketUrl: credential.websocketUrl,
    streamPath: `/api/voice/sessions/${session.id}/stream`,
    newSessionExpiresAt: credential.newSessionExpiresAt,
  }
}

/**
 * Loads a call the caller owns and may still act on.
 *
 * An ended call is refused rather than reopened: its transcript slot may
 * already be spent, and its Ledger session is closed.
 */
export const requireActiveSession = async (
  prisma: PrismaClient,
  input: { organizationId: string; sessionId: string; userId: string },
): Promise<VoiceSession> => {
  const session = await prisma.voiceSession.findFirst({
    where: {
      id: input.sessionId,
      organizationId: input.organizationId,
      userId: input.userId,
    },
  })
  if (!session) {
    throw new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 'Call not found.', 404)
  }
  if (session.status !== 'active') {
    throw new VoiceSessionError('VOICE_SESSION_ENDED', 'This call has ended.', 409)
  }
  return session
}

/** Sign later Ledger calls with the call's original UOA team after a team switch. */
export const voiceSessionBillingContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  session: VoiceSession,
  minting = false,
  deps: UoaRosterDeps & { authorize?: typeof authorizeUoaRequest } = {},
): Promise<AuthorizedActionContext> => {
  const current = actorContext.actionContext.uoaIdentity
  if (!session.uoaSubject || !session.uoaOrganizationId || !session.uoaTeamId) {
    return actorContext
  }
  if (!current || current.tokenVersion === null
    || current.subject !== session.uoaSubject
    || current.organizationId !== session.uoaOrganizationId) {
    throw new VoiceSessionError('VOICE_SESSION_IDENTITY_CHANGED', 'Call identity changed.', 403)
  }
  const channel = await prisma.channel.findUnique({
    where: { id: session.channelId }, select: { teamId: true, projectId: true },
  })
  if (!channel || !channel.projectId) throw new VoiceSessionError('VOICE_SESSION_TEAM_REVOKED', 'Call team is unavailable.', 403)
  if (minting) {
    const authority = await readDelegatedCredentialAuthority(prisma, {
      userId: session.userId, organizationId: actorContext.tenant.organizationId,
      teamId: channel.teamId, identity: originalVoiceIdentity(session),
    }, deps.authorize ?? ((org, identity) => authorizeUoaRequest(org, identity, deps)))
    if (authority.status !== 'allowed') throw new VoiceSessionError(
      authority.status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'VOICE_SESSION_TEAM_REVOKED',
      'Call team is unavailable.', authority.status === 'unavailable' ? 503 : 403,
    )
  }
  return AuthorizedActionContextSchema.parse({
    ...actorContext,
    tenant: { ...actorContext.tenant, teamId: channel.teamId, projectId: channel.projectId },
    actionContext: {
      ...actorContext.actionContext,
      teamId: channel.teamId,
      uoaIdentity: originalVoiceIdentity(session),
    },
  })
}

const originalVoiceIdentity = (session: VoiceSession) => UoaSessionIdentitySchema.parse({
  subject: session.uoaSubject,
  organizationId: session.uoaOrganizationId,
  teamId: session.uoaTeamId,
  tokenVersion: session.uoaTokenVersion,
  ...(session.uoaAssuranceCredentialId ? { assuranceCredentialId: session.uoaAssuranceCredentialId } : {}),
})

/**
 * Loads the caller’s session for a transcript submission. The route checks its thread before revealing a prior record.
 *
 * Deliberately accepts an *ended* call, not only a live one. A client that
 * died mid-call submits its transcript on a later launch, and a call can also
 * be ended by a lost connection or by a second tab — refusing those would
 * throw away exactly the records hardest to reproduce. The single-record
 * guarantee comes from the set-once transcript slot, not from the status.
 */
export const requireRecordableSession = async (
  prisma: PrismaClient,
  input: { organizationId: string; sessionId: string; userId: string },
): Promise<VoiceSession> => {
  const session = await prisma.voiceSession.findFirst({
    where: {
      id: input.sessionId,
      organizationId: input.organizationId,
      userId: input.userId,
    },
  })
  if (!session) {
    throw new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 'Call not found.', 404)
  }
  return session
}

/** A late report belongs to the generation that issued its credential, even after rotation. */
export const resolveVoiceUsageGeneration = (
  session: Pick<VoiceSession, 'ledgerSessionId' | 'ledgerSessionIds'>,
  requestedId: string | undefined,
): string => {
  const generations = session.ledgerSessionIds.length ? session.ledgerSessionIds : [session.ledgerSessionId]
  const id = requestedId ?? (generations.length === 1 ? generations[0] : undefined)
  if (!id) throw new VoiceSessionError('VOICE_USAGE_GENERATION_REQUIRED',
    'This report needs its original call credential to be reconciled.', 409)
  if (!generations.includes(id)) throw new VoiceSessionError('VOICE_LEDGER_SESSION_NOT_FOUND',
    'Call credential not found.', 404)
  return id
}

export type RotateVoiceSessionInput = {
  fetchImpl?: LedgerVoiceCallInput['fetchImpl']
  actorContext: AuthorizedActionContext
  authSecret: string
  ledgerIdentity: LedgerIdentityService | null
  session: VoiceSession
  sdp?: string | undefined
  openai?: OpenAiSessionConfig | undefined
  gemini?: GeminiSessionConfig | undefined
  buildOpenAi?: ((billingContext: AuthorizedActionContext) => Promise<OpenAiSessionConfig>) | undefined
  buildGemini?: ((billingContext: AuthorizedActionContext) => Promise<GeminiSessionConfig>) | undefined
  env?: NodeJS.ProcessEnv
  rosterDeps?: UoaRosterDeps
}

/**
 * Replaces the provider credential or WebRTC session for a call already in progress.
 */
export const rotateVoiceSession = async (
  prisma: PrismaClient,
  input: RotateVoiceSessionInput,
): Promise<VoiceCredentialResult> => {
  const env = input.env ?? process.env
  await requireVoiceOccurrence(prisma, input.actorContext, input.session)
  await requireVoiceThreadReadAccess(prisma, input.actorContext, input.session)
  const billingContext = await voiceSessionBillingContext(
    prisma, input.actorContext, input.session, true, input.rosterDeps,
  )
  const limits = resolveVoiceLimits(env)
  const isOpenAi = isOpenAiVoiceModel(input.session.model)

  let nextSessionId: string
  let nextModel: string
  let accessToken = ''
  let websocketUrl = ''
  let sdpAnswer: string | undefined
  let newSessionExpiresAt: string
  let expiresAt: Date

  if (isOpenAi) {
    if (!input.sdp || input.sdp.trim().length === 0) {
      throw new VoiceSessionError('VOICE_SDP_REQUIRED', 'A WebRTC offer is required to reconnect.', 400)
    }
    const openai = input.openai ?? (input.buildOpenAi ? await input.buildOpenAi(billingContext) : undefined)
    if (!openai) {
      throw new VoiceSessionError('VOICE_OPENAI_CONFIG_MISSING', 'OpenAI voice call configuration is missing.', 500)
    }
    const created = await createOpenAiLiveSession({
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      actorContext: billingContext,
      ledgerIdentity: input.ledgerIdentity,
      env,
      callId: input.session.id,
      deviceId: ledgerDeviceId(input.session.installationId, input.authSecret),
      model: input.session.model,
      voice: openai.voice,
      instructions: openai.instructions,
      inputItems: openai.inputItems,
      sdp: input.sdp,
      maxDurationSeconds: resolveOpenAiMaxDurationSeconds(limits.maxDurationMs),
    })
    nextSessionId = created.sessionId
    nextModel = created.model
    sdpAnswer = created.sdpAnswer
    newSessionExpiresAt = created.newSessionExpiresAt
    expiresAt = parseCredentialExpiry(created.expiresAt)
  } else {
    const gemini = input.gemini ?? (input.buildGemini ? await input.buildGemini(billingContext) : undefined)
    const minted = await mintVoiceCredential({
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      actorContext: billingContext,
      deviceId: ledgerDeviceId(input.session.installationId, input.authSecret),
      ledgerIdentity: input.ledgerIdentity,
      env,
      model: gemini?.model ?? input.session.model,
      sessionDurationSeconds: gemini?.sessionDurationSeconds ?? 900,
      ...(gemini?.voiceName ? { voiceName: gemini.voiceName } : {}),
      ...(gemini?.systemInstruction ? { systemInstruction: gemini.systemInstruction } : {}),
      ...(gemini?.functionDeclarations ? { functionDeclarations: gemini.functionDeclarations } : {}),
    })
    nextSessionId = minted.sessionId
    nextModel = minted.model
    accessToken = minted.accessToken
    websocketUrl = minted.websocketUrl
    newSessionExpiresAt = minted.newSessionExpiresAt
    expiresAt = parseCredentialExpiry(minted.expiresAt)
  }

  const updated = await prisma.voiceSession.updateMany({
    where: { id: input.session.id, status: 'active' },
    data: {
      ledgerSessionId: nextSessionId,
      ledgerSessionIds: { push: nextSessionId },
      model: nextModel,
      credentialExpiresAt: expiresAt,
      rotationCount: { increment: 1 },
    },
  })
  if (updated.count !== 1) {
    throw new VoiceSessionError('VOICE_SESSION_ENDED', 'This call has ended.', 409)
  }

  if (isOpenAi) {
    await hangupOpenAiLiveSession({
      actorContext: billingContext,
      ledgerIdentity: input.ledgerIdentity,
      ledgerSessionId: input.session.ledgerSessionId,
      env,
    }).catch(() => undefined)
  }

  const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: input.session.id } })
  return {
    session,
    provider: isOpenAi ? 'openai' : 'gemini',
    transport: isOpenAi ? 'openai-webrtc' : 'gemini-websocket',
    accessToken,
    websocketUrl,
    ...(sdpAnswer ? { sdpAnswer } : {}),
    streamPath: `/api/voice/sessions/${session.id}/stream`,
    newSessionExpiresAt,
  }
}

/**
 * Best-effort server hangup for an active OpenAI GPT-Live session.
 */
export const closeOpenAiVoiceLedgerSession = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    ledgerIdentity: LedgerIdentityService | null
    session: VoiceSession
    env?: NodeJS.ProcessEnv
  },
): Promise<void> => {
  if (!isOpenAiVoiceModel(input.session.model)) return
  const billingContext = await voiceSessionBillingContext(
    prisma, input.actorContext, input.session, false,
  ).catch(() => input.actorContext)
  await hangupOpenAiLiveSession({
    actorContext: billingContext,
    ledgerIdentity: input.ledgerIdentity,
    ledgerSessionId: input.session.ledgerSessionId,
    env: input.env,
  }).catch(() => undefined)
}

/**
 * Marks a call finished.
 *
 * `usageComplete` stays false unless the client's final usage report actually
 * landed — spend nobody can attribute is a fact worth keeping, not one to
 * paper over by assuming completion at hang-up.
 */
export const endVoiceSession = async (
  prisma: PrismaClient,
  sessionId: string,
  outcome: 'ended' | 'failed' = 'ended',
): Promise<void> => {
  await prisma.voiceSession.updateMany({
    where: { id: sessionId, status: 'active' },
    data: { status: outcome, endedAt: new Date() },
  })
}
