import { randomUUID } from 'node:crypto'

import type { PrismaClient, VoiceInstallation, VoiceSession } from '@prisma/client'
import type { LedgerIdentityService } from '@nessie/runtime'
import { GROK_CALL_MODEL, type AuthorizedActionContext } from '@nessie/schemas'

import { discoverTelephoneModels } from './telephony/ledger-telephone-models.js'
import { resolveVoiceLimits } from './voice-context.js'
import { assertDailyMintBudget, VoiceSessionError } from './voice-session.js'

/** Ledger's protocol 2 response allowance for one session. */
export const SERVER_VOICE_MAX_RESPONSES = 32

/**
 * Records a call whose audio will run through Nessie's server-owned Ledger
 * session with an xAI Grok voice.
 *
 * Nothing paid opens here: Ledger admits and holds the session only when the
 * call's media socket attaches. This checks, through Ledger's own discovery
 * with the caller's signed identity, that the team may use the model, the
 * voice and the device audio format, so a refusal is explained before the
 * microphone streams. The UOA tuple is captured once, as for a Gemini call,
 * and the protocol 2 session id is this row's own id.
 */
export const startServerVoiceSession = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
  installation: VoiceInstallation
  agentId: string
  channelId: string
  threadId: string
  providerVoice: string
  env?: NodeJS.ProcessEnv
  discover?: typeof discoverTelephoneModels
}): Promise<VoiceSession> => {
  const env = input.env ?? process.env
  const organizationId = input.actorContext.tenant.organizationId
  const userId = input.actorContext.actor.actorId
  await assertDailyMintBudget(prisma, { env, organizationId, userId })

  const discovery = await (input.discover ?? discoverTelephoneModels)({
    actorContext: input.actorContext, ledgerIdentity: input.ledgerIdentity, env,
  }).catch(() => {
    throw new VoiceSessionError('VOICE_PROVIDER_UNAVAILABLE', 'Grok voice is unavailable right now.', 503)
  })
  const entry = discovery.models.find(model => model.provider === 'xai' && model.model === GROK_CALL_MODEL)
  if (entry?.provider !== 'xai' || !entry.formats.includes('audio/pcm')
    || !entry.voices.some(voice => voice.voice === input.providerVoice)) {
    throw new VoiceSessionError('VOICE_PROVIDER_UNAVAILABLE',
      'This agent’s Grok voice is not available to your team. Choose another voice on its Settings tab.', 409)
  }

  const limits = resolveVoiceLimits(env)
  const maxDurationMs = Math.min(limits.maxDurationMs, entry.limits.maxDurationSeconds * 1000)
  const id = randomUUID()
  const uoa = input.actorContext.actionContext.uoaIdentity
  const session = await prisma.voiceSession.create({
    data: {
      id,
      organizationId,
      userId,
      installationId: input.installation.id,
      channelId: input.channelId,
      threadId: input.threadId,
      agentId: input.agentId,
      uoaSubject: uoa?.subject ?? null,
      uoaOrganizationId: uoa?.organizationId ?? null,
      uoaTeamId: uoa?.teamId ?? null,
      uoaTokenVersion: uoa?.tokenVersion ?? null,
      uoaAssuranceCredentialId: uoa?.assuranceCredentialId ?? null,
      ledgerSessionId: id,
      ledgerSessionIds: [id],
      provider: 'xai',
      model: GROK_CALL_MODEL,
      voice: input.providerVoice,
      credentialExpiresAt: new Date(Date.now() + maxDurationMs),
      maxDurationMs,
      maxToolCalls: limits.maxToolCalls,
    },
  })
  await prisma.voiceInstallation.update({ where: { id: input.installation.id },
    data: { lastSeenAt: new Date() } })
  return session
}

/**
 * Claims a server-owned call's media socket, once.
 *
 * One socket is one paid Ledger session, so a second tab, a reconnect or a
 * replayed upgrade is refused rather than opening another. A call whose socket
 * never attaches simply ends unused; nothing was reserved for it.
 */
export const claimServerVoiceMedia = async (prisma: PrismaClient, input: {
  organizationId: string; sessionId: string; userId: string
}): Promise<VoiceSession | null> => {
  const claimed = await prisma.voiceSession.updateMany({
    where: { id: input.sessionId, organizationId: input.organizationId, userId: input.userId,
      provider: 'xai', status: 'active', mediaAttachedAt: null },
    data: { mediaAttachedAt: new Date() },
  })
  return claimed.count === 1 ? prisma.voiceSession.findUnique({ where: { id: input.sessionId } }) : null
}
